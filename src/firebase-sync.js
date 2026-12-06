import { initializeApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'firebase/analytics';
import {
  getFirestore,
  doc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  collection,
  query,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  isAnalyticsSupported()
    .then((supported) => {
      if (supported) {
        getAnalytics(app);
      }
    })
    .catch(() => {});
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: false,
      isAnonymous: false,
      tenantId: null,
      providerInfo: [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

function getOrCreateTabDeviceId() {
  const key = 'bio_tab_device_id_v1';
  let id = sessionStorage.getItem(key);
  if (!id || !/^[a-zA-Z0-9_\-]+$/.test(id) || id.length > 64) {
    const rand = Math.random().toString(36).slice(2, 10);
    id = `dev_${Date.now().toString(36)}_${rand}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

function getStoredDeviceNumber() {
  const raw = Number(sessionStorage.getItem('bio_tab_device_num_v1'));
  return Number.isInteger(raw) && raw >= 1 && raw <= 999 ? raw : 1;
}

function setStoredDeviceNumber(num) {
  const n = Math.max(1, Math.min(999, Math.round(Number(num) || 1)));
  sessionStorage.setItem('bio_tab_device_num_v1', String(n));
  return n;
}

function normalizeSettingsShape(s) {
  return {
    autoForward: Boolean(s?.autoForward ?? true),
    timerMode: s?.timerMode === 'standard' ? 'standard' : 'answers',
    standardDurationMin: Math.max(
      0.5,
      Math.min(30, Number(s?.standardDurationMin) || 3)
    ),
    answersOffsetMin: Math.max(
      -5,
      Math.min(15, Number(s?.answersOffsetMin) || 0)
    ),
    startTime: String(s?.startTime || '09:00').slice(0, 10),
    endTime: String(s?.endTime || '11:00').slice(0, 10),
    endLockEnabled: Boolean(s?.endLockEnabled ?? true),
    presenterLock: Boolean(s?.presenterLock ?? false),
    theme: s?.theme === 'dark' ? 'dark' : 'light',
    answersUnlocked: Boolean(s?.answersUnlocked ?? false),
    timerRunning: Boolean(s?.timerRunning ?? true),
  };
}

let unsubSelf = null;
let unsubDevices = null;
let selfDocInitialized = false;
let syncConnected = false;
let closeCleanupFired = false;
let currentDevicesMap = new Map();
let lastProcessedSeqs = {
  question: 0,
  lock: 0,
  speech: 0,
  settings: 0,
};
let activeSyncCallbacks = null;

const myDeviceId = getOrCreateTabDeviceId();

function getKnownDeviceIds() {
  const ids = new Set();
  for (const id of currentDevicesMap.keys()) {
    if (id && /^[a-zA-Z0-9_\-]+$/.test(id) && id.length <= 64) {
      ids.add(id);
    }
  }
  if (myDeviceId && /^[a-zA-Z0-9_\-]+$/.test(myDeviceId) && myDeviceId.length <= 64) {
    ids.add(myDeviceId);
  }
  return Array.from(ids);
}

function sendKeepaliveBatchDeletes(deviceIds) {
  if (!Array.isArray(deviceIds) || deviceIds.length === 0) return;
  if (typeof fetch !== 'function') return;

  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey;
  if (!projectId || !apiKey) return;

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit?key=${encodeURIComponent(
    apiKey
  )}`;
  const docPrefix = `projects/${projectId}/databases/${databaseId}/documents/devices/`;

  const chunkSize = 150;
  for (let i = 0; i < deviceIds.length; i += chunkSize) {
    const chunk = deviceIds.slice(i, i + chunkSize);
    const writes = chunk.map((id) => ({
      delete: `${docPrefix}${id}`,
    }));
    try {
      fetch(commitUrl, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ writes }),
      }).catch(() => {});
    } catch {
      // ignore unload keepalive errors
    }
  }
}

function computeSuggestedDeviceNumber(existingDevices, fallbackNum) {
  const used = new Set();
  for (const d of existingDevices) {
    if (d.deviceId !== myDeviceId && Number.isInteger(d.deviceNumber)) {
      used.add(d.deviceNumber);
    }
  }
  if (!used.has(fallbackNum)) return fallbackNum;
  let candidate = 1;
  while (used.has(candidate) && candidate < 999) {
    candidate += 1;
  }
  return candidate;
}

const BioFirebaseSync = {
  myDeviceId,
  projectId: firebaseConfig.projectId,

  isReady() {
    return Boolean(syncConnected && selfDocInitialized);
  },

  isConnected() {
    return Boolean(syncConnected);
  },

  getDeviceNumber() {
    return getStoredDeviceNumber();
  },

  setLocalDeviceNumber(num) {
    return setStoredDeviceNumber(num);
  },

  getDevicesList() {
    return Array.from(currentDevicesMap.values()).sort(
      (a, b) => (a.deviceNumber || 999) - (b.deviceNumber || 999)
    );
  },

  stopSync() {
    if (unsubSelf) {
      unsubSelf();
      unsubSelf = null;
    }
    if (unsubDevices) {
      unsubDevices();
      unsubDevices = null;
    }
    selfDocInitialized = false;
    syncConnected = false;
    currentDevicesMap.clear();
  },

  async markOffline() {
    if (!selfDocInitialized) return;
    try {
      await updateDoc(doc(db, 'devices', myDeviceId), {
        status: 'offline',
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore offline unload errors
    }
  },

  async startSync(callbacks) {
    if (callbacks) {
      activeSyncCallbacks = callbacks;
    }
    const {
      getSnapshot,
      onRemoteCommand,
      onDevicesList,
      onSelfNumberChanged,
      onSyncStatus,
    } = activeSyncCallbacks || {};
    if (!getSnapshot) return;

    closeCleanupFired = false;
    this.stopSync();
    onSyncStatus?.('connecting');

    const snapState = getSnapshot();
    const initialSettings = normalizeSettingsShape(snapState.settingsSnapshot);
    const devicesQuery = query(collection(db, 'devices'), limit(100));
    let initialDevicesResolved = false;

    await new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };

      unsubDevices = onSnapshot(
        devicesQuery,
        (snapshot) => {
          const nextMap = new Map();
          snapshot.forEach((docSnap) => {
            nextMap.set(docSnap.id, docSnap.data());
          });
          currentDevicesMap = nextMap;
          syncConnected = true;
          if (!initialDevicesResolved) {
            initialDevicesResolved = true;
            done();
          }
          onSyncStatus?.('synced');
          onDevicesList?.(BioFirebaseSync.getDevicesList());
        },
        (error) => {
          syncConnected = false;
          onSyncStatus?.('offline');
          done();
          try {
            handleFirestoreError(error, OperationType.LIST, 'devices');
          } catch {
            // logged
          }
        }
      );

      window.setTimeout(done, 1800);
    });

    if (closeCleanupFired) return;

    const existingSelf = currentDevicesMap.get(myDeviceId);
    let deviceNum = getStoredDeviceNumber();

    if (existingSelf && Number.isInteger(existingSelf.deviceNumber)) {
      deviceNum = setStoredDeviceNumber(existingSelf.deviceNumber);
      lastProcessedSeqs = {
        question: Number(existingSelf.remoteQuestionSeq) || 0,
        lock: Number(existingSelf.remoteLockOverrideSeq) || 0,
        speech: Number(existingSelf.remoteSpeechSeq) || 0,
        settings: Number(existingSelf.remoteSettingsSeq) || 0,
      };
    } else {
      deviceNum = setStoredDeviceNumber(
        computeSuggestedDeviceNumber(Array.from(currentDevicesMap.values()), deviceNum)
      );
      lastProcessedSeqs = { question: 0, lock: 0, speech: 0, settings: 0 };
    }

    onSelfNumberChanged?.(deviceNum);

    const selfRef = doc(db, 'devices', myDeviceId);

    if (!existingSelf) {
      const createPayload = {
        deviceId: myDeviceId,
        ownerId: myDeviceId,
        deviceNumber: deviceNum,
        deviceName: `Device ${deviceNum}`,
        status: 'online',
        currentQuestionIndex: Math.max(
          0,
          Math.min(100, Math.round(snapState.currentQuestionIndex || 0))
        ),
        currentQuestionNumber: Math.max(
          1,
          Math.min(101, Math.round(snapState.currentQuestionNumber || 1))
        ),
        currentView: ['question', 'gate', 'answers'].includes(snapState.currentView)
          ? snapState.currentView
          : 'question',
        questionSection: String(snapState.questionSection || 'Math Test').slice(0, 120),
        timerRemainingSec: Math.max(
          0,
          Math.min(3600, Math.round(snapState.timerRemainingSec || 0))
        ),
        timerRunning: Boolean(snapState.timerRunning),
        boardLocked: Boolean(snapState.boardLocked),
        answersUnlocked: Boolean(snapState.answersUnlocked),
        theme: snapState.theme === 'dark' ? 'dark' : 'light',
        zoom: Math.max(0.5, Math.min(3.0, Number(snapState.zoom) || 1)),
        settingsSnapshot: initialSettings,
        remoteCommandId: '',
        remoteQuestionIndex: -1,
        remoteQuestionSeq: 0,
        remoteLocked: false,
        remoteLockOverrideSeq: 0,
        remoteSpeechText: '',
        remoteSpeechSeq: 0,
        remoteSettings: initialSettings,
        remoteSettingsSeq: 0,
        lastAckCommandId: '',
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(selfRef, createPayload);
        selfDocInitialized = true;
        syncConnected = true;
        onSyncStatus?.('synced');
      } catch (error) {
        syncConnected = false;
        onSyncStatus?.('offline');
        handleFirestoreError(error, OperationType.CREATE, `devices/${myDeviceId}`);
      }
    } else {
      selfDocInitialized = true;
      await BioFirebaseSync.publishState(snapState);
    }

    if (closeCleanupFired) return;

    unsubSelf = onSnapshot(
      selfRef,
      (docSnap) => {
        if (!docSnap.exists()) return;
        const data = docSnap.data();

        if (
          Number.isInteger(data.deviceNumber) &&
          data.deviceNumber !== getStoredDeviceNumber()
        ) {
          setStoredDeviceNumber(data.deviceNumber);
          onSelfNumberChanged?.(data.deviceNumber);
        }

        const qSeq = Number(data.remoteQuestionSeq) || 0;
        if (qSeq > lastProcessedSeqs.question) {
          lastProcessedSeqs.question = qSeq;
          if (data.remoteQuestionIndex >= 0 && data.remoteQuestionIndex <= 100) {
            onRemoteCommand?.({
              type: 'setQuestion',
              questionIndex: data.remoteQuestionIndex,
              commandId: data.remoteCommandId || '',
            });
          }
        }

        const lockSeq = Number(data.remoteLockOverrideSeq) || 0;
        if (lockSeq > lastProcessedSeqs.lock) {
          lastProcessedSeqs.lock = lockSeq;
          onRemoteCommand?.({
            type: 'setLock',
            locked: Boolean(data.remoteLocked),
            commandId: data.remoteCommandId || '',
          });
        }

        const speechSeq = Number(data.remoteSpeechSeq) || 0;
        if (speechSeq > lastProcessedSeqs.speech) {
          lastProcessedSeqs.speech = speechSeq;
          if (data.remoteSpeechText) {
            onRemoteCommand?.({
              type: 'speak',
              text: data.remoteSpeechText,
              commandId: data.remoteCommandId || '',
            });
          }
        }

        const setSeq = Number(data.remoteSettingsSeq) || 0;
        if (setSeq > lastProcessedSeqs.settings) {
          lastProcessedSeqs.settings = setSeq;
          if (data.remoteSettings) {
            onRemoteCommand?.({
              type: 'setSettings',
              settings: data.remoteSettings,
              commandId: data.remoteCommandId || '',
            });
          }
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, `devices/${myDeviceId}`);
        } catch {
          // logged
        }
      }
    );
  },

  async publishState(snapState) {
    if (!selfDocInitialized || closeCleanupFired) return;
    const deviceNum = getStoredDeviceNumber();
    const payload = {
      deviceNumber: deviceNum,
      deviceName: `Device ${deviceNum}`,
      status: snapState.status === 'offline' ? 'offline' : 'online',
      currentQuestionIndex: Math.max(
        0,
        Math.min(100, Math.round(snapState.currentQuestionIndex || 0))
      ),
      currentQuestionNumber: Math.max(
        1,
        Math.min(101, Math.round(snapState.currentQuestionNumber || 1))
      ),
      currentView: ['question', 'gate', 'answers'].includes(snapState.currentView)
        ? snapState.currentView
        : 'question',
      questionSection: String(snapState.questionSection || 'Math Test').slice(0, 120),
      timerRemainingSec: Math.max(
        0,
        Math.min(3600, Math.round(snapState.timerRemainingSec || 0))
      ),
      timerRunning: Boolean(snapState.timerRunning),
      boardLocked: Boolean(snapState.boardLocked),
      answersUnlocked: Boolean(snapState.answersUnlocked),
      theme: snapState.theme === 'dark' ? 'dark' : 'light',
      zoom: Math.max(0.5, Math.min(3.0, Number(snapState.zoom) || 1)),
      settingsSnapshot: normalizeSettingsShape(snapState.settingsSnapshot),
      lastAckCommandId: String(snapState.lastAckCommandId || '').slice(0, 64),
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await updateDoc(doc(db, 'devices', myDeviceId), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${myDeviceId}`);
    }
  },

  async sendRemoteQuestion(targetDeviceId, questionIndex) {
    const target = currentDevicesMap.get(targetDeviceId);
    if (!target) return;
    const cmdId = `cmd_${Date.now().toString(36)}`;
    try {
      await updateDoc(doc(db, 'devices', targetDeviceId), {
        remoteCommandId: cmdId,
        remoteQuestionIndex: Math.max(0, Math.min(100, Math.round(questionIndex))),
        remoteQuestionSeq: (Number(target.remoteQuestionSeq) || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${targetDeviceId}`);
    }
  },

  async sendRemoteLock(targetDeviceId, locked) {
    const target = currentDevicesMap.get(targetDeviceId);
    if (!target) return;
    const cmdId = `cmd_${Date.now().toString(36)}`;
    try {
      await updateDoc(doc(db, 'devices', targetDeviceId), {
        remoteCommandId: cmdId,
        remoteLocked: Boolean(locked),
        remoteLockOverrideSeq: (Number(target.remoteLockOverrideSeq) || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${targetDeviceId}`);
    }
  },

  async sendRemoteSpeech(targetDeviceId, text) {
    const target = currentDevicesMap.get(targetDeviceId);
    if (!target) return;
    const cmdId = `cmd_${Date.now().toString(36)}`;
    const cleanText = String(text || '').trim().slice(0, 300);
    if (!cleanText) return;
    try {
      await updateDoc(doc(db, 'devices', targetDeviceId), {
        remoteCommandId: cmdId,
        remoteSpeechText: cleanText,
        remoteSpeechSeq: (Number(target.remoteSpeechSeq) || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${targetDeviceId}`);
    }
  },

  async sendRemoteSettings(targetDeviceId, newSettings) {
    const target = currentDevicesMap.get(targetDeviceId);
    if (!target) return;
    const cmdId = `cmd_${Date.now().toString(36)}`;
    try {
      await updateDoc(doc(db, 'devices', targetDeviceId), {
        remoteCommandId: cmdId,
        remoteSettings: normalizeSettingsShape(newSettings),
        remoteSettingsSeq: (Number(target.remoteSettingsSeq) || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${targetDeviceId}`);
    }
  },

  async assignDeviceNumber(targetDeviceId, deviceNumber) {
    const num = Math.max(1, Math.min(999, Math.round(Number(deviceNumber) || 1)));
    try {
      await updateDoc(doc(db, 'devices', targetDeviceId), {
        deviceNumber: num,
        deviceName: `Device ${num}`,
        updatedAt: serverTimestamp(),
      });
      if (targetDeviceId === myDeviceId) {
        setStoredDeviceNumber(num);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `devices/${targetDeviceId}`);
    }
  },

  async removeDevice(targetDeviceId) {
    try {
      await deleteDoc(doc(db, 'devices', targetDeviceId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `devices/${targetDeviceId}`);
    }
  },

  async clearAllDevices(options = {}) {
    const restart = options.restart !== false;
    let totalDeleted = 0;
    let loops = 0;

    while (loops < 50) {
      loops += 1;
      let docsSnap;
      try {
        docsSnap = await getDocs(query(collection(db, 'devices'), limit(100)));
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'devices');
        return totalDeleted;
      }
      if (docsSnap.empty) break;

      const batch = writeBatch(db);
      docsSnap.docs.forEach((d) => {
        batch.delete(doc(db, 'devices', d.id));
      });
      try {
        await batch.commit();
        totalDeleted += docsSnap.size;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'devices');
        return totalDeleted;
      }

      if (docsSnap.size < 100) break;
    }

    selfDocInitialized = false;
    syncConnected = false;
    currentDevicesMap.clear();
    if (restart && !closeCleanupFired && activeSyncCallbacks) {
      await this.startSync(activeSyncCallbacks);
    }
    return totalDeleted;
  },

  resetCloseState() {
    closeCleanupFired = false;
  },

  clearDatabaseOnClose() {
    if (closeCleanupFired) return;
    closeCleanupFired = true;

    const knownIds = getKnownDeviceIds();
    this.stopSync();
    sendKeepaliveBatchDeletes(knownIds);
    this.clearAllDevices({ restart: false }).catch(() => {});
  },
};

window.BioFirebaseSync = BioFirebaseSync;

(function () {
  'use strict';

  const VALID_PASSWORDS = ['Myfriendsare10', 'ceoveride'];
  const CACHE_NAME = 'math-smartboard-v5';
  const RING_RADIUS = 24;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const THEME_ORDER = ['light', 'dark', 'high-contrast'];
  const STRICT_WHEEL_PHRASES = [
    { label: 'Silence. Be quiet.', speech: 'Silence. Be quiet now.' },
    { label: 'Stop discussion.', speech: 'Stop discussion. Eyes on your sheet.' },
    { label: 'Start the test.', speech: 'Pens up. Start the test now.' },
    { label: 'Wait a minute.', speech: 'Hold on. Wait a minute.' },
    { label: 'Ma’am! Attention.', speech: 'Maam. Attention here.' },
    { label: 'Call Vishal.', speech: 'Call Vishal. Right now.' },
    { label: 'Call Sir.', speech: 'Call Sir. Immediately.' },
    { label: 'Sir, come here.', speech: 'Sir. Please come here now.' },
    { label: 'Hurry up.', speech: 'Hurry up. Finish fast.' },
    { label: 'Stop writing.', speech: 'Pens down. Stop writing now.' },
    { label: 'Cross correction.', speech: 'Start cross correction. Swap papers.' },
    { label: 'Submit the paper.', speech: 'Time is up. Submit the paper.' },
  ];

  const LS_KEYS = {
    QUESTIONS_RAW: 'math_raw_questions_v1',
    ANSWERS_RAW: 'math_raw_answers_v1',
    CACHE_META: 'math_cache_meta_v1',
    SETTINGS: 'math_smartboard_settings_v1',
    STATE: 'math_smartboard_state_v1',
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toHHMM(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function formatTime12(date) {
    let h = date.getHours();
    const m = pad2(date.getMinutes());
    const s = pad2(date.getSeconds());
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${pad2(h)}:${m}:${s} ${ampm}`;
  }

  function formatHHMM12(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return '--:--';
    const [hStr, mStr] = hhmm.split(':');
    let h = Number(hStr);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${pad2(h)}:${mStr} ${ampm}`;
  }

  function formatMMSS(totalSeconds) {
    const sec = Math.max(0, Math.round(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${pad2(m)}:${pad2(s)}`;
  }

  function addMinutesToHHMM(baseDate, minutesToAdd) {
    const d = new Date(baseDate.getTime() + minutesToAdd * 60000);
    return toHHMM(d);
  }

  function parseHHMMToMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return null;
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  const nowInit = new Date();
  const defaultSettings = {
    zoom: 1.0, // Stage zoom: 1.00 to 2.25
    ansZoom: 1.0, // Answers view zoom: 0.80 to 2.40
    previewZoom: 1.0, // Preview modal zoom: 0.75 to 2.50
    theme: 'light',
    soundEffectsEnabled: true,
    autoForward: true,
    timerMode: 'answers', // 'answers' | 'standard'
    standardDurationMin: 3.0, // 0.5 min steps
    answersOffsetMin: 0.0, // 0.5 min steps adjustment on answers.txt
    startTime: toHHMM(nowInit),
    endTime: addMinutesToHHMM(nowInit, 70),
    endLockEnabled: true,
    presenterLock: false,
    keepAdminUnlocked: false,
  };

  const defaultSessionState = {
    currentIndex: 0,
    previewIndex: 0,
    questionRemainingSec: null,
    timerRunning: true,
    view: 'question', // 'question' | 'gate' | 'answers'
    answerViewMode: 'cards', // 'cards' | 'grid'
    answersUnlocked: false,
    boardLocked: false,
    bypassedEndTime: null,
  };

  const ADMIN_ORB_PASSWORD = 'Myfriendsare10';

  let settings = loadJson(LS_KEYS.SETTINGS, defaultSettings);
  let state = loadJson(LS_KEYS.STATE, defaultSessionState);
  let adminSessionUnlocked = Boolean(settings.keepAdminUnlocked);
  let adminOrbUnlocked =
    sessionStorage.getItem('bio_admin_orb_unlocked') === '1' ||
    Boolean(
      settings.keepAdminUnlocked && localStorage.getItem('bio_admin_orb_persisted') === '1'
    );
  let pendingAdminAction = null;
  let activeAdminTab = 'speak';
  let watchedDeviceId = null;
  let localBroadcastChannel = null;
  let remoteDevicesList = [];
  let localTabDevicesMap = new Map();
  let lastAckCommandId = '';
  let lastPublishAt = 0;
  let syncConnectionStatus = 'connecting';
  let clearDbConfirmTimer = null;
  let isClosingWebsite = false;
  let applyingRemoteCommand = false;
  let adminAutoMode = localStorage.getItem('math_admin_auto_v1') !== '0';
  let adminMinimized = false;
  const seenRemoteDeviceIds = new Set();
  const autoSyncStateMap = new Map();
  let draftSettings = null;
  let activeSettingsTab = 'appearance';
  let audioCtx = null;
  let audioUnlocked = false;
  let lastCountdownSoundKey = '';
  let selectedDrumIndex = 0;

  let dataset = {
    questions: [],
    strategies: [],
    categorySummary: [],
    totalRecommendedSeconds: 0,
  };

  const renderedImageCache = new Map();
  let fontsLoaded = false;

  const el = {
    hudSheetBadge: document.getElementById('hud-sheet-badge'),
    hudSectionBadge: document.getElementById('hud-section-badge'),
    hudStartTime: document.getElementById('hud-start-time'),
    hudEndTime: document.getElementById('hud-end-time'),
    hudLiveTime: document.getElementById('hud-live-time'),
    btnPresenterToggle: document.getElementById('btn-presenter-toggle'),
    presenterBtnLabel: document.getElementById('presenter-btn-label'),
    btnOpenSettings: document.getElementById('btn-open-settings'),
    btnThemeToggle: document.getElementById('btn-theme-toggle'),
    themeToggleLabel: document.getElementById('theme-toggle-label'),
    btnFullscreen: document.getElementById('btn-fullscreen'),
    fullscreenLabel: document.getElementById('fullscreen-label'),

    stageQuestion: document.getElementById('stage-question'),
    imageViewport: document.getElementById('image-viewport'),
    questionSlideImg: document.getElementById('question-slide-img'),
    imageLoading: document.getElementById('image-loading'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    btnZoomReset: document.getElementById('btn-zoom-reset'),
    btnZoomIn: document.getElementById('btn-zoom-in'),

    btnPrev: document.getElementById('btn-prev'),
    btnNext: document.getElementById('btn-next'),
    ringWidget: document.getElementById('ring-widget'),
    ringContainer: document.getElementById('ring-container'),
    ringProgress: document.getElementById('ring-progress'),
    ringMmss: document.getElementById('ring-mmss'),
    autoSlideStatus: document.getElementById('auto-slide-status'),
    qTargetLabel: document.getElementById('q-target-label'),
    btnStartTest: document.getElementById('btn-start-test'),
    startTestLabel: document.getElementById('start-test-label'),
    btnTimerToggle: document.getElementById('btn-timer-toggle'),
    timerToggleLabel: document.getElementById('timer-toggle-label'),
    btnOpenJump: document.getElementById('btn-open-jump'),
    progressStrip: document.getElementById('progress-strip'),

    stageGate: document.getElementById('stage-gate'),
    gateForm: document.getElementById('gate-form'),
    gatePasswordInput: document.getElementById('gate-password-input'),
    btnGateToggleVis: document.getElementById('btn-gate-toggle-vis'),
    gateKeepUnlocked: document.getElementById('gate-keep-unlocked'),
    gateError: document.getElementById('gate-error'),
    btnGateBack: document.getElementById('btn-gate-back'),

    stageAnswers: document.getElementById('stage-answers'),
    answersSummaryMeta: document.getElementById('answers-summary-meta'),
    btnAnsModeCards: document.getElementById('btn-ans-mode-cards'),
    btnAnsModeGrid: document.getElementById('btn-ans-mode-grid'),
    btnAnsZoomOut: document.getElementById('btn-ans-zoom-out'),
    btnAnsZoomReset: document.getElementById('btn-ans-zoom-reset'),
    btnAnsZoomIn: document.getElementById('btn-ans-zoom-in'),
    btnAnsBackBoard: document.getElementById('btn-ans-back-board'),
    btnAnsRelock: document.getElementById('btn-ans-relock'),
    ansCardsView: document.getElementById('ans-cards-view'),
    ansFullView: document.getElementById('ans-full-view'),
    strategyStrip: document.getElementById('strategy-strip'),
    categorySummaryStrip: document.getElementById('category-summary-strip'),
    ansNumberGrid: document.getElementById('ans-number-grid'),

    lockOverlay: document.getElementById('lock-overlay'),
    lockForm: document.getElementById('lock-form'),
    lockPasswordInput: document.getElementById('lock-password-input'),
    btnLockToggleVis: document.getElementById('btn-lock-toggle-vis'),
    lockKeepUnlocked: document.getElementById('lock-keep-unlocked'),
    lockError: document.getElementById('lock-error'),

    authModal: document.getElementById('auth-modal'),
    authTitle: document.getElementById('auth-title'),
    authDesc: document.getElementById('auth-desc'),
    authForm: document.getElementById('auth-form'),
    authPasswordInput: document.getElementById('auth-password-input'),
    btnAuthToggleVis: document.getElementById('btn-auth-toggle-vis'),
    authKeepUnlocked: document.getElementById('auth-keep-unlocked'),
    authError: document.getElementById('auth-error'),
    btnAuthCancel: document.getElementById('btn-auth-cancel'),

    jumpModal: document.getElementById('jump-modal'),
    jumpModalGrid: document.getElementById('jump-modal-grid'),
    btnJumpOpenAnswers: document.getElementById('btn-jump-open-answers'),
    btnCloseJump: document.getElementById('btn-close-jump'),

    answerPreviewModal: document.getElementById('answer-preview-modal'),
    previewKicker: document.getElementById('preview-kicker'),
    previewModalTitle: document.getElementById('preview-modal-title'),
    btnPrevZoomOut: document.getElementById('btn-prev-zoom-out'),
    btnPrevZoomReset: document.getElementById('btn-prev-zoom-reset'),
    btnPrevZoomIn: document.getElementById('btn-prev-zoom-in'),
    btnPreviewClose: document.getElementById('btn-preview-close'),
    previewViewport: document.getElementById('preview-viewport'),
    previewSlideImg: document.getElementById('preview-slide-img'),
    btnPreviewPrev: document.getElementById('btn-preview-prev'),
    previewCounter: document.getElementById('preview-counter'),
    btnPreviewNext: document.getElementById('btn-preview-next'),

    settingsModal: document.getElementById('settings-modal'),
    settingsCard: document.getElementById('settings-card'),
    btnRestartSheet1: document.getElementById('btn-restart-sheet1'),
    btnLockNow: document.getElementById('btn-lock-now'),
    btnCloseSettings: document.getElementById('btn-close-settings'),
    setSoundEffects: document.getElementById('set-sound-effects'),
    btnTestSound: document.getElementById('btn-test-sound'),
    settingsDirtyStatus: document.getElementById('settings-dirty-status'),
    btnSettingsDiscard: document.getElementById('btn-settings-discard'),
    btnSettingsSave: document.getElementById('btn-settings-save'),
    setAutoForward: document.getElementById('set-auto-forward'),
    setModeAnswers: document.getElementById('set-mode-answers'),
    setModeStandard: document.getElementById('set-mode-standard'),
    standardDurationWrap: document.getElementById('standard-duration-wrap'),
    answersScaleWrap: document.getElementById('answers-scale-wrap'),
    btnDurMinus: document.getElementById('btn-dur-minus'),
    standardDurReadout: document.getElementById('standard-dur-readout'),
    btnDurPlus: document.getElementById('btn-dur-plus'),
    btnOffsetMinus: document.getElementById('btn-offset-minus'),
    answersOffsetReadout: document.getElementById('answers-offset-readout'),
    btnOffsetPlus: document.getElementById('btn-offset-plus'),
    btnOffsetReset: document.getElementById('btn-offset-reset'),
    btnResetQTimer: document.getElementById('btn-reset-q-timer'),
    setEndLockEnabled: document.getElementById('set-end-lock-enabled'),
    setStartTime: document.getElementById('set-start-time'),
    setEndTime: document.getElementById('set-end-time'),
    btnSetStartNow: document.getElementById('btn-set-start-now'),
    setPresenterLock: document.getElementById('set-presenter-lock'),
    setKeepAdminUnlocked: document.getElementById('set-keep-admin-unlocked'),
    cacheStatusText: document.getElementById('cache-status-text'),
    btnResyncFiles: document.getElementById('btn-resync-files'),
    btnPrerenderAll: document.getElementById('btn-prerender-all'),
    btnOpenAnswersAdmin: document.getElementById('btn-open-answers-admin'),

    btnSyncAccount: document.getElementById('btn-sync-account'),
    syncBtnLabel: document.getElementById('sync-btn-label'),
    speechToast: document.getElementById('speech-toast'),
    speechToastText: document.getElementById('speech-toast-text'),
    syncPopover: document.getElementById('sync-popover'),
    syncPopStatus: document.getElementById('sync-pop-status'),
    btnSyncPopClose: document.getElementById('btn-sync-pop-close'),
    syncPopForm: document.getElementById('sync-pop-form'),
    syncPopDevnum: document.getElementById('sync-pop-devnum'),
    btnSyncReconnect: document.getElementById('btn-sync-reconnect'),

    adminFloatOrb: document.getElementById('admin-float-orb'),
    adminOrbBadge: document.getElementById('admin-orb-badge'),
    speechWheelPopover: document.getElementById('speech-wheel-popover'),
    wheelDragHandle: document.getElementById('wheel-drag-handle'),
    btnWheelToDial: document.getElementById('btn-wheel-to-dial'),
    btnWheelClose: document.getElementById('btn-wheel-close'),
    wheelSpeechTarget: document.getElementById('wheel-speech-target'),
    btnDrumPrev: document.getElementById('btn-drum-prev'),
    speechDrumList: document.getElementById('speech-drum-list'),
    btnDrumNext: document.getElementById('btn-drum-next'),
    btnDrumSpeak: document.getElementById('btn-drum-speak'),
    btnDrumStop: document.getElementById('btn-drum-stop'),
    wheelSpeechForm: document.getElementById('wheel-speech-form'),
    wheelSpeechInput: document.getElementById('wheel-speech-input'),
    fabSpeedDial: document.getElementById('fab-speed-dial'),
    adminFloatBox: document.getElementById('admin-float-box'),
    adminBoxDragHandle: document.getElementById('admin-box-drag-handle'),
    adminBoxSubtitle: document.getElementById('admin-box-subtitle'),
    btnAdminAuto: document.getElementById('btn-admin-auto'),
    btnAdminMinimize: document.getElementById('btn-admin-minimize'),
    btnAdminToggleWatch: document.getElementById('btn-admin-toggle-watch'),
    btnAdminCloseBox: document.getElementById('btn-admin-close-box'),
    btnAdminClearDb: document.getElementById('btn-admin-clear-db'),

    tabBtnSpeak: document.getElementById('tab-btn-speak'),
    tabBtnDevices: document.getElementById('tab-btn-devices'),
    tabBtnSettings: document.getElementById('tab-btn-settings'),
    adminTabSpeak: document.getElementById('admin-tab-speak'),
    adminTabDevices: document.getElementById('admin-tab-devices'),
    adminTabSettings: document.getElementById('admin-tab-settings'),

    speechTargetSelect: document.getElementById('speech-target-select'),
    adminSpeechForm: document.getElementById('admin-speech-form'),
    adminSpeechInput: document.getElementById('admin-speech-input'),
    btnStopSpeech: document.getElementById('btn-stop-speech'),

    deviceTargetSelect: document.getElementById('device-target-select'),
    adminSetQNum: document.getElementById('admin-set-q-num'),
    btnAdminSetQ: document.getElementById('btn-admin-set-q'),
    btnAdminSetD1: document.getElementById('btn-admin-set-d1'),
    btnAdminSetD2: document.getElementById('btn-admin-set-d2'),
    btnAdminLockTarget: document.getElementById('btn-admin-lock-target'),
    btnAdminUnlockTarget: document.getElementById('btn-admin-unlock-target'),
    btnAdminLockOthers: document.getElementById('btn-admin-lock-others'),
    btnAdminUnlockOthers: document.getElementById('btn-admin-unlock-others'),
    adminDevicesList: document.getElementById('admin-devices-list'),

    settingsTargetSelect: document.getElementById('settings-target-select'),
    btnLoadRemoteSettings: document.getElementById('btn-load-remote-settings'),
    remAutoForward: document.getElementById('rem-auto-forward'),
    remPresenterLock: document.getElementById('rem-presenter-lock'),
    remTimerRunning: document.getElementById('rem-timer-running'),
    remAnswersUnlocked: document.getElementById('rem-answers-unlocked'),
    remEndLock: document.getElementById('rem-end-lock'),
    remTimerMode: document.getElementById('rem-timer-mode'),
    remTheme: document.getElementById('rem-theme'),
    remStdMin: document.getElementById('rem-std-min'),
    remOffsetMin: document.getElementById('rem-offset-min'),
    remStartTime: document.getElementById('rem-start-time'),
    remEndTime: document.getElementById('rem-end-time'),
    btnApplyRemoteSettings: document.getElementById('btn-apply-remote-settings'),
    btnApplyRemoteAll: document.getElementById('btn-apply-remote-all'),

    smartwatchFloat: document.getElementById('smartwatch-float'),
    watchDragHandle: document.getElementById('watch-drag-handle'),
    watchLiveDot: document.getElementById('watch-live-dot'),
    watchDeviceLabel: document.getElementById('watch-device-label'),
    watchDevicePills: document.getElementById('watch-device-pills'),
    btnCloseWatch: document.getElementById('btn-close-watch'),
    watchQBadge: document.getElementById('watch-q-badge'),
    watchTimerBadge: document.getElementById('watch-timer-badge'),
    watchStateBadge: document.getElementById('watch-state-badge'),
    watchSlideImg: document.getElementById('watch-slide-img'),
    watchOverlayState: document.getElementById('watch-overlay-state'),
    watchSectionLabel: document.getElementById('watch-section-label'),
    btnWatchPrev: document.getElementById('btn-watch-prev'),
    btnWatchNext: document.getElementById('btn-watch-next'),
    btnWatchLock: document.getElementById('btn-watch-lock'),
    btnWatchSyncMe: document.getElementById('btn-watch-sync-me'),
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return { ...fallback };
      return { ...fallback, ...JSON.parse(raw) };
    } catch {
      return { ...fallback };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(LS_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // ignore quota errors
    }
  }

  function saveState() {
    try {
      localStorage.setItem(LS_KEYS.STATE, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }

  function isValidPassword(input) {
    return VALID_PASSWORDS.includes(String(input || '').trim());
  }

  function isPresenterUnlocked() {
    return Boolean(adminSessionUnlocked || settings.keepAdminUnlocked);
  }

  function parseAnswersText(raw) {
    const answerMap = new Map();
    const regex = /(\d+)\s*=>\s*([a-d])\((\d+)\)/g;
    let match = regex.exec(raw);
    while (match !== null) {
      answerMap.set(Number(match[1]), {
        option: match[2],
        seconds: Number(match[3]),
      });
      match = regex.exec(raw);
    }

    const strategies = [];
    const categorySummary = [];
    const lines = raw.split(/\r?\n/);
    let inStrategySection = false;
    let currentStrategy = null;

    for (const line of lines) {
      if (/^CATEGORY\s*&\s*SKILL\s+SUMMARY:/i.test(line.trim())) {
        inStrategySection = false;
        currentStrategy = null;
        continue;
      }
      if (/^TOPPER\s+EXAM\s+STRATEGY:/i.test(line.trim())) {
        inStrategySection = true;
        currentStrategy = null;
        continue;
      }

      if (!inStrategySection) {
        const cMatch = line.match(/^\s*-\s+(Category\s+\d+\([^)]+\):\s+.+)$/);
        if (cMatch) {
          categorySummary.push(cMatch[1].trim());
        }
        continue;
      }

      const numberedMatch = line.match(/^\s*(\d+)\.\s+(.+)$/);
      if (numberedMatch) {
        const rawRest = numberedMatch[2].trim();
        const bracketTrap = rawRest.match(/^\[(.+)\]$/);
        if (bracketTrap) {
          currentStrategy = {
            number: Number(numberedMatch[1]),
            title: bracketTrap[1].trim(),
            detail: '',
            bullets: [],
          };
        } else {
          const colonMatch = rawRest.match(/^([^:]+):\s+(.+)$/);
          currentStrategy = {
            number: Number(numberedMatch[1]),
            title: colonMatch ? colonMatch[1].trim() : rawRest,
            detail: colonMatch ? colonMatch[2].trim() : '',
            bullets: [],
          };
        }
        strategies.push(currentStrategy);
        continue;
      }

      const bulletMatch = line.match(/^\s*-\s+(.+)$/);
      if (bulletMatch && currentStrategy) {
        currentStrategy.bullets.push(bulletMatch[1].trim());
      }
    }
    return { answerMap, strategies, categorySummary };
  }

  function cleanEscapedText(str) {
    return String(str || '').replaceAll('\\"', '"');
  }

  function parseQuestionsText(raw, answerMap) {
    const lines = raw.split(/\r?\n/);
    const questions = [];
    let current = null;

    const qHeaderRegex = /^Q(\d+)\.\s+\[(.+?)\s+\[(\d+)\/(\d+)\]\]\s+(.+)$/;
    const optionRegex = /^\s{2,}([a-d])\)\s+(.+)$/;
    const metaRegex = /^\s*-->\s+Category\s+(\d+)\(([^)]+)\)\s+\|\s+How to answer:\s+(.+)$/;

    function flush() {
      if (!current) return;
      const fullPrompt = cleanEscapedText(current.promptLines.join('\n').trim());
      let assertionText = '';
      let reasonText = '';
      const arMatch = fullPrompt.match(
        /^Assertion \(A\):\s*([\s\S]+?)\nReason \(R\):\s*([\s\S]+)$/
      );
      if (arMatch) {
        assertionText = arMatch[1].trim();
        reasonText = arMatch[2].trim();
      }
      const ans = answerMap.get(current.id) || { option: 'a', seconds: 85 };
      questions.push({
        id: current.id,
        section: current.section,
        sectionIndex: current.sectionIndex,
        sectionTotal: current.sectionTotal,
        prompt: fullPrompt,
        assertionText,
        reasonText,
        options: {
          a: cleanEscapedText(current.options.a || ''),
          b: cleanEscapedText(current.options.b || ''),
          c: cleanEscapedText(current.options.c || ''),
          d: cleanEscapedText(current.options.d || ''),
        },
        categoryLevel: current.categoryLevel,
        categoryLabel: current.categoryLabel,
        skills: current.skills,
        correctOption: ans.option,
        recommendedSeconds: ans.seconds,
      });
      current = null;
    }

    for (const line of lines) {
      const qMatch = line.match(qHeaderRegex);
      if (qMatch) {
        flush();
        current = {
          id: Number(qMatch[1]),
          section: qMatch[2].trim(),
          sectionIndex: Number(qMatch[3]),
          sectionTotal: Number(qMatch[4]),
          promptLines: [qMatch[5].trim()],
          options: {},
          categoryLevel: 2,
          categoryLabel: 'medium',
          skills: [],
        };
        continue;
      }
      if (!current) continue;

      const optMatch = line.match(optionRegex);
      if (optMatch) {
        current.options[optMatch[1]] = optMatch[2].trim();
        continue;
      }

      const metaMatch = line.match(metaRegex);
      if (metaMatch) {
        current.categoryLevel = Number(metaMatch[1]);
        current.categoryLabel = metaMatch[2].trim();
        current.skills = metaMatch[3]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        flush();
        continue;
      }

      if (line.trim().length > 0 && Object.keys(current.options).length === 0) {
        current.promptLines.push(line.trim());
      }
    }
    flush();
    return questions;
  }

  function hydrateDataset(qRaw, aRaw) {
    const { answerMap, strategies, categorySummary } = parseAnswersText(aRaw);
    const questions = parseQuestionsText(qRaw, answerMap);
    const totalRecommendedSeconds = questions.reduce(
      (sum, q) => sum + q.recommendedSeconds,
      0
    );
    dataset = { questions, strategies, categorySummary, totalRecommendedSeconds };
    if (questions.length > 0) {
      if (state.currentIndex >= questions.length || state.currentIndex < 0) {
        state.currentIndex = 0;
        state.questionRemainingSec = null;
      }
      if (state.previewIndex >= questions.length || state.previewIndex < 0) {
        state.previewIndex = 0;
      }
    }
  }

  // =========================================================================
  // LOCAL 16:9 SMART BOARD CANVAS-TO-IMAGE RENDERER (1 Question = 1 PNG)
  // =========================================================================
  function getThemePalette(theme) {
    if (theme === 'high-contrast') {
      return {
        bg: '#000000',
        border: '#ffffff',
        subtleBg: '#121216',
        subtleBorder: '#ffffff',
        textPrimary: '#ffffff',
        textSecondary: '#fef08a',
        textMuted: '#e2e8f0',
        accent: '#00ff66',
        accentSoft: 'rgba(0, 255, 102, 0.2)',
        badgeText: '#000000',
      };
    }
    if (theme === 'dark') {
      return {
        bg: '#1c1f26',
        border: '#2e3340',
        subtleBg: '#252932',
        subtleBorder: '#3a404f',
        textPrimary: '#f5f5f7',
        textSecondary: '#d1d1d6',
        textMuted: '#98989d',
        accent: '#30d158',
        accentSoft: 'rgba(48, 209, 88, 0.16)',
        badgeText: '#ffffff',
      };
    }
    return {
      bg: '#ffffff',
      border: '#e5e7eb',
      subtleBg: '#f5f7fa',
      subtleBorder: '#d1d5db',
      textPrimary: '#1d1d1f',
      textSecondary: '#424245',
      textMuted: '#6e6e73',
      accent: '#248a3d',
      accentSoft: 'rgba(52, 199, 89, 0.13)',
      badgeText: '#ffffff',
    };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth) {
    const paragraphs = String(text || '').split('\n');
    const lines = [];
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        lines.push('');
        continue;
      }
      let current = words[0];
      for (let i = 1; i < words.length; i++) {
        const test = `${current} ${words[i]}`;
        if (ctx.measureText(test).width <= maxWidth) {
          current = test;
        } else {
          lines.push(current);
          current = words[i];
        }
      }
      lines.push(current);
    }
    return lines;
  }

  function measureSlideLayout(mctx, q, isAnswerSlide, scaleFactor) {
    const W = 1680;
    const PAD_X = 56;
    const PAD_TOP = 38;
    const PAD_BOTTOM = 34;
    const CONTENT_W = W - PAD_X * 2;
    const COL_GAP = 18;
    const COL_W = (CONTENT_W - COL_GAP) / 2;

    const fontDisplay = '"Outfit", "Plus Jakarta Sans", system-ui, sans-serif';
    const fontBody = '"Plus Jakarta Sans", system-ui, sans-serif';

    const headerH = 42;
    let cursorY = PAD_TOP + headerH + 22;

    const promptSize = Math.round(32 * scaleFactor);
    const promptLH = Math.round(44 * scaleFactor);
    const arSize = Math.round(26 * scaleFactor);
    const arLH = Math.round(36 * scaleFactor);
    const optSize = Math.round(23 * scaleFactor);
    const optLH = Math.round(32 * scaleFactor);
    const optPadY = Math.round(18 * scaleFactor);

    let promptLines = [];
    let assertionLines = [];
    let reasonLines = [];
    let aBoxH = 0;
    let rBoxH = 0;

    if (q.assertionText && q.reasonText) {
      mctx.font = `600 ${arSize}px ${fontDisplay}`;
      assertionLines = wrapLines(mctx, q.assertionText, CONTENT_W - 44);
      reasonLines = wrapLines(mctx, q.reasonText, CONTENT_W - 44);
      aBoxH = 42 + assertionLines.length * arLH + 16;
      rBoxH = 42 + reasonLines.length * arLH + 16;
      cursorY += aBoxH + 12 + rBoxH + 24;
    } else {
      mctx.font = `600 ${promptSize}px ${fontDisplay}`;
      promptLines = wrapLines(mctx, q.prompt, CONTENT_W);
      cursorY += promptLines.length * promptLH + 26;
    }

    const OPT_TEXT_X_OFFSET = 70;
    const OPT_RIGHT_PAD = 22;
    const OPT_MAX_TEXT_W = COL_W - OPT_TEXT_X_OFFSET - OPT_RIGHT_PAD;

    mctx.font = `500 ${optSize}px ${fontBody}`;
    const optCards = ['a', 'b', 'c', 'd'].map((key) => {
      const lines = wrapLines(mctx, q.options[key], OPT_MAX_TEXT_W);
      const extraTagH = isAnswerSlide && q.correctOption === key ? 24 : 0;
      const textBlockH = Math.max(38, lines.length * optLH + extraTagH);
      return {
        key,
        lines,
        rawBoxH: optPadY * 2 + textBlockH,
      };
    });

    const row1H = Math.max(optCards[0].rawBoxH, optCards[1].rawBoxH);
    const row2H = Math.max(optCards[2].rawBoxH, optCards[3].rawBoxH);
    const ROW_GAP = 16;

    cursorY += row1H + ROW_GAP + row2H;

    const footerGap = 22;
    const footerH = 22;
    const totalH = cursorY + footerGap + footerH + PAD_BOTTOM;

    return {
      W,
      H: totalH,
      PAD_X,
      PAD_TOP,
      CONTENT_W,
      COL_GAP,
      COL_W,
      headerH,
      promptSize,
      promptLH,
      arSize,
      arLH,
      optSize,
      optLH,
      optPadY,
      OPT_TEXT_X_OFFSET,
      promptLines,
      assertionLines,
      reasonLines,
      aBoxH,
      rBoxH,
      optCards,
      row1H,
      row2H,
      ROW_GAP,
    };
  }

  function renderQuestionToImageUrl(q, isAnswerSlide, theme) {
    const cacheKey = `${q.id}_${theme}_${isAnswerSlide ? 'ans' : 'q'}`;
    if (renderedImageCache.has(cacheKey)) {
      return renderedImageCache.get(cacheKey);
    }

    const palette = getThemePalette(theme);
    const DPR = 2;
    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');

    let layout = measureSlideLayout(mctx, q, isAnswerSlide, 1.0);
    if (layout.H > 880) {
      layout = measureSlideLayout(mctx, q, isAnswerSlide, 0.9);
    }
    if (layout.H > 910) {
      layout = measureSlideLayout(mctx, q, isAnswerSlide, 0.82);
    }

    const targetMinH = 740;
    const H = Math.max(layout.H, targetMinH);
    const extraVerticalSpace = H - layout.H;

    const canvas = document.createElement('canvas');
    canvas.width = layout.W * DPR;
    canvas.height = H * DPR;
    const ctx = canvas.getContext('2d');
    ctx.scale(DPR, DPR);
    ctx.textBaseline = 'top';

    const fontDisplay = '"Outfit", "Plus Jakarta Sans", system-ui, sans-serif';
    const fontBody = '"Plus Jakarta Sans", system-ui, sans-serif';
    const fontMono = '"IBM Plex Mono", ui-monospace, monospace';

    ctx.fillStyle = palette.bg;
    drawRoundedRect(ctx, 1, 1, layout.W - 2, H - 2, 22);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.border;
    ctx.stroke();

    // Header Row
    const catWord = q.categoryLabel.charAt(0).toUpperCase() + q.categoryLabel.slice(1);
    ctx.font = `700 22px ${fontMono}`;
    ctx.fillStyle = palette.textPrimary;
    const qTag = `SHEET ${pad2(q.id)} · Q${q.id}`;
    ctx.fillText(qTag, layout.PAD_X, layout.PAD_TOP + 3);
    const qTagW = ctx.measureText(qTag).width;

    ctx.font = `500 18px ${fontBody}`;
    ctx.fillStyle = palette.textMuted;
    const metaText = `  ·  ${q.section} [${q.sectionIndex}/${q.sectionTotal}]  ·  Category ${q.categoryLevel} (${catWord})  ·  ${formatMMSS(q.recommendedSeconds)}`;
    ctx.fillText(metaText, layout.PAD_X + qTagW + 4, layout.PAD_TOP + 6);

    if (isAnswerSlide) {
      const badgeLabel = `CORRECT: OPTION ${q.correctOption.toUpperCase()}`;
      ctx.font = `700 16px ${fontMono}`;
      const bw = ctx.measureText(badgeLabel).width + 28;
      const bx = layout.W - layout.PAD_X - bw;
      const by = layout.PAD_TOP - 1;
      ctx.fillStyle = palette.accentSoft;
      drawRoundedRect(ctx, bx, by, bw, 34, 8);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = palette.accent;
      ctx.stroke();
      ctx.fillStyle = palette.accent;
      ctx.fillText(badgeLabel, bx + 14, by + 8);
    }

    const divY = layout.PAD_TOP + layout.headerH;
    ctx.beginPath();
    ctx.moveTo(layout.PAD_X, divY);
    ctx.lineTo(layout.W - layout.PAD_X, divY);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = palette.border;
    ctx.stroke();

    let y = divY + 22 + Math.round(extraVerticalSpace * 0.28);

    if (q.assertionText && q.reasonText) {
      const drawARBox = (label, lines, boxH) => {
        ctx.fillStyle = palette.subtleBg;
        drawRoundedRect(ctx, layout.PAD_X, y, layout.CONTENT_W, boxH, 14);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = palette.border;
        ctx.stroke();

        ctx.font = `700 15px ${fontBody}`;
        ctx.fillStyle = palette.textMuted;
        ctx.fillText(label, layout.PAD_X + 22, y + 14);

        ctx.font = `600 ${layout.arSize}px ${fontDisplay}`;
        ctx.fillStyle = palette.textPrimary;
        let ly = y + 40;
        for (const line of lines) {
          ctx.fillText(line, layout.PAD_X + 22, ly);
          ly += layout.arLH;
        }
        y += boxH;
      };

      drawARBox('Assertion (A)', layout.assertionLines, layout.aBoxH);
      y += 12;
      drawARBox('Reason (R)', layout.reasonLines, layout.rBoxH);
      y += 24 + Math.round(extraVerticalSpace * 0.25);
    } else {
      ctx.font = `600 ${layout.promptSize}px ${fontDisplay}`;
      ctx.fillStyle = palette.textPrimary;
      for (const line of layout.promptLines) {
        ctx.fillText(line, layout.PAD_X, y);
        y += layout.promptLH;
      }
      y += 26 + Math.round(extraVerticalSpace * 0.28);
    }

    // 2x2 Option Grid
    const rowHeights = [layout.row1H, layout.row2H];
    for (let i = 0; i < 4; i++) {
      const opt = layout.optCards[i];
      const rowIdx = Math.floor(i / 2);
      const colIdx = i % 2;
      const ox = layout.PAD_X + colIdx * (layout.COL_W + layout.COL_GAP);
      const oy = y + rowIdx * (layout.row1H + layout.ROW_GAP);
      const boxH = rowHeights[rowIdx];

      const isCorrect = isAnswerSlide && q.correctOption === opt.key;
      ctx.fillStyle = isCorrect ? palette.accentSoft : palette.bg;
      drawRoundedRect(ctx, ox, oy, layout.COL_W, boxH, 14);
      ctx.fill();
      ctx.lineWidth = isCorrect ? 2.5 : 1.5;
      ctx.strokeStyle = isCorrect ? palette.accent : palette.border;
      ctx.stroke();

      const letterSize = 38;
      const lx = ox + 16;
      const ly = oy + layout.optPadY - 1;
      ctx.fillStyle = isCorrect ? palette.accent : palette.subtleBg;
      drawRoundedRect(ctx, lx, ly, letterSize, letterSize, 9);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = isCorrect ? palette.accent : palette.subtleBorder;
      ctx.stroke();

      ctx.font = `700 19px ${fontMono}`;
      ctx.fillStyle = isCorrect ? palette.badgeText : palette.textPrimary;
      const letterChar = opt.key.toUpperCase();
      const charW = ctx.measureText(letterChar).width;
      ctx.fillText(letterChar, lx + (letterSize - charW) / 2, ly + 8);

      ctx.font = isCorrect
        ? `600 ${layout.optSize}px ${fontBody}`
        : `500 ${layout.optSize}px ${fontBody}`;
      ctx.fillStyle = palette.textPrimary;
      let ty = oy + layout.optPadY + 1;
      for (const line of opt.lines) {
        ctx.fillText(line, ox + layout.OPT_TEXT_X_OFFSET, ty);
        ty += layout.optLH;
      }

      if (isCorrect) {
        ctx.font = `700 15px ${fontBody}`;
        ctx.fillStyle = palette.accent;
        ctx.fillText('Correct Answer', ox + layout.OPT_TEXT_X_OFFSET, ty + 4);
      }
    }

    // Card Footer
    const fy = H - 34 - 20;
    ctx.font = `500 16px ${fontBody}`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(`Skills: ${q.skills.join(' · ')}`, layout.PAD_X, fy);

    const slideLabel = `Sheet ${pad2(q.id)} of ${dataset.questions.length}`;
    ctx.font = `600 16px ${fontMono}`;
    const slW = ctx.measureText(slideLabel).width;
    ctx.fillText(slideLabel, layout.W - layout.PAD_X - slW, fy);

    const dataUrl = canvas.toDataURL('image/png');
    renderedImageCache.set(cacheKey, dataUrl);
    return dataUrl;
  }

  function prewarmNeighbors(centerIndex, isAnswerSlide) {
    const indices = [centerIndex + 1, centerIndex + 2, centerIndex - 1];
    indices.forEach((idx, step) => {
      if (idx >= 0 && idx < dataset.questions.length) {
        window.setTimeout(() => {
          const q = dataset.questions[idx];
          if (q) renderQuestionToImageUrl(q, isAnswerSlide, settings.theme);
        }, 40 * (step + 1));
      }
    });
  }

  async function syncAndCacheFiles(forceNetwork) {
    const cachedQ = localStorage.getItem(LS_KEYS.QUESTIONS_RAW);
    const cachedA = localStorage.getItem(LS_KEYS.ANSWERS_RAW);

    if (!forceNetwork && cachedQ && cachedA) {
      hydrateDataset(cachedQ, cachedA);
      renderAll();
    }

    try {
      const [qRes, aRes] = await Promise.all([
        fetch('./questions.txt', { cache: forceNetwork ? 'reload' : 'no-cache' }),
        fetch('./answers.txt', { cache: forceNetwork ? 'reload' : 'no-cache' }),
      ]);

      if (qRes.ok && aRes.ok) {
        const [qText, aText] = await Promise.all([qRes.text(), aRes.text()]);
        localStorage.setItem(LS_KEYS.QUESTIONS_RAW, qText);
        localStorage.setItem(LS_KEYS.ANSWERS_RAW, aText);
        localStorage.setItem(
          LS_KEYS.CACHE_META,
          JSON.stringify({
            syncedAt: new Date().toISOString(),
            questionsBytes: qText.length,
            answersBytes: aText.length,
          })
        );

        if ('caches' in window) {
          try {
            const cache = await caches.open(CACHE_NAME);
            await cache.addAll([
              './',
              './index.html',
              './styles.css',
              './firebase-sync.js',
              './app.js',
              './questions.txt',
              './answers.txt',
            ]);
          } catch {
            // ignore Cache API restrictions
          }
        }

        const questionsChanged = cachedQ !== qText;
        const answersChanged = cachedA !== aText;
        if (questionsChanged || answersChanged) {
          renderedImageCache.clear();
        }
        hydrateDataset(qText, aText);
        if ((questionsChanged || (cachedA && answersChanged)) && dataset.questions.length > 0) {
          if (questionsChanged) {
            state.currentIndex = 0;
            state.previewIndex = 0;
            state.answersUnlocked = false;
            state.view = 'question';
          }
          state.questionRemainingSec = getAllocatedSecondsForQuestion(
            dataset.questions[state.currentIndex]
          );
          state.bypassedEndTime = null;
          saveState();
          const totalMins = Math.round(dataset.totalRecommendedSeconds / 60);
          const startMins = parseHHMMToMinutes(settings.startTime);
          if (startMins !== null && totalMins > 0) {
            const endMins = (startMins + totalMins) % (24 * 60);
            settings.endTime = `${pad2(Math.floor(endMins / 60))}:${pad2(endMins % 60)}`;
            saveSettings();
          }
        }
        renderAll();
        updateCacheStatusText();
        return true;
      }
    } catch {
      if (cachedQ && cachedA && dataset.questions.length === 0) {
        hydrateDataset(cachedQ, cachedA);
        renderAll();
      }
    }
    updateCacheStatusText();
    return false;
  }

  function updateCacheStatusText() {
    try {
      const metaRaw = localStorage.getItem(LS_KEYS.CACHE_META);
      if (metaRaw) {
        const meta = JSON.parse(metaRaw);
        const dt = new Date(meta.syncedAt);
        el.cacheStatusText.textContent = `Cached ${dataset.questions.length} sheets in localStorage & Cache API · ${renderedImageCache.size} sheet images rendered locally (synced ${formatTime12(dt)}).`;
        return;
      }
    } catch {
      // ignore
    }
    el.cacheStatusText.textContent = `${dataset.questions.length} sheets loaded · ${renderedImageCache.size} images cached.`;
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function getAllocatedSecondsForQuestion(q) {
    if (!q) return 180;
    if (settings.timerMode === 'standard') {
      return Math.max(30, Math.round((Number(settings.standardDurationMin) || 3) * 60));
    }
    const offsetSec = Math.round((Number(settings.answersOffsetMin) || 0) * 60);
    return Math.max(15, q.recommendedSeconds + offsetSec);
  }

  function ensureCurrentTimerInitialized() {
    const q = dataset.questions[state.currentIndex];
    if (!q) return;
    if (state.questionRemainingSec === null || state.questionRemainingSec === undefined) {
      state.questionRemainingSec = getAllocatedSecondsForQuestion(q);
    }
  }

  function normalizeThemeChoice(val) {
    return THEME_ORDER.includes(val) ? val : 'light';
  }

  function applyTheme(themeOverride) {
    const activeTheme = normalizeThemeChoice(themeOverride || settings.theme);
    document.body.setAttribute('data-theme', activeTheme);
    const labels = {
      light: 'Light',
      dark: 'Dark',
      'high-contrast': 'Contrast',
    };
    el.themeToggleLabel.textContent = labels[activeTheme] || 'Light';
  }

  function ensureAudioContext() {
    if (audioCtx) return audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
    return audioCtx;
  }

  function unlockAudio() {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const buffer = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      audioUnlocked = true;
      updateStartTestButtonUI();
      return true;
    } catch {
      return false;
    }
  }

  function updateStartTestButtonUI() {
    if (!el.btnStartTest || !el.startTestLabel) return;
    el.btnStartTest.classList.toggle('is-audio-ready', audioUnlocked);
    el.startTestLabel.textContent = audioUnlocked ? '✓ Audio Ready' : '▶ Start Test';
  }

  function playCountdownTick(secondsLeft) {
    if (!settings.soundEffectsEnabled) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(secondsLeft <= 1 ? 880 : 720, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } catch {
      // ignore audio restrictions
    }
  }

  function playQuestionEndChime() {
    if (!settings.soundEffectsEnabled) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      [659.25, 880].forEach((freq, idx) => {
        const start = now + idx * 0.085;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.12, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.26);
      });
    } catch {
      // ignore audio restrictions
    }
  }

  function applyZoomToViewport(viewportEl, zoomVal) {
    if (!viewportEl) return;
    if (zoomVal > 1.01) {
      viewportEl.classList.remove('is-fit');
      viewportEl.classList.add('is-zoomed');
    } else {
      viewportEl.classList.remove('is-zoomed');
      viewportEl.classList.add('is-fit');
      viewportEl.scrollTop = 0;
      viewportEl.scrollLeft = 0;
    }
  }

  // Stage Floating Zoom (100% to 225%)
  function applyStageZoom() {
    const clamped = Math.max(1.0, Math.min(2.25, Number(settings.zoom) || 1.0));
    settings.zoom = Number(clamped.toFixed(2));
    document.documentElement.style.setProperty('--zoom', String(settings.zoom));
    const pct = Math.round(settings.zoom * 100);
    el.btnZoomReset.textContent = pct === 100 ? 'Fit · 100%' : `${pct}%`;
    applyZoomToViewport(el.imageViewport, settings.zoom);
  }

  function adjustStageZoom(delta) {
    settings.zoom = Math.max(
      1.0,
      Math.min(2.25, Number((settings.zoom + delta).toFixed(2)))
    );
    saveSettings();
    applyStageZoom();
  }

  // Answers View Zoom (80% to 240%)
  function applyAnsZoom() {
    const clamped = Math.max(0.8, Math.min(2.4, Number(settings.ansZoom) || 1.0));
    settings.ansZoom = Number(clamped.toFixed(2));
    document.documentElement.style.setProperty('--ans-zoom', String(settings.ansZoom));
    el.btnAnsZoomReset.textContent = `${Math.round(settings.ansZoom * 100)}%`;
  }

  function adjustAnsZoom(delta) {
    settings.ansZoom = Math.max(
      0.8,
      Math.min(2.4, Number((settings.ansZoom + delta).toFixed(2)))
    );
    saveSettings();
    applyAnsZoom();
  }

  // Preview Modal Zoom (75% to 250%)
  function applyPreviewZoom() {
    const clamped = Math.max(0.75, Math.min(2.5, Number(settings.previewZoom) || 1.0));
    settings.previewZoom = Number(clamped.toFixed(2));
    document.documentElement.style.setProperty('--preview-zoom', String(settings.previewZoom));
    el.btnPrevZoomReset.textContent = `${Math.round(settings.previewZoom * 100)}%`;
    applyZoomToViewport(el.previewViewport, settings.previewZoom);
  }

  function adjustPreviewZoom(delta) {
    settings.previewZoom = Math.max(
      0.75,
      Math.min(2.5, Number((settings.previewZoom + delta).toFixed(2)))
    );
    saveSettings();
    applyPreviewZoom();
  }

  function renderHud() {
    const total = dataset.questions.length || 50;
    const q = dataset.questions[state.currentIndex];
    el.hudSheetBadge.textContent = `Sheet ${pad2(state.currentIndex + 1)}/${total}`;
    el.hudSectionBadge.textContent = q
      ? `${q.section} [${q.sectionIndex}/${q.sectionTotal}]`
      : 'Math Test';
    el.hudStartTime.textContent = formatHHMM12(settings.startTime);
    el.hudEndTime.textContent = formatHHMM12(settings.endTime);
    el.hudLiveTime.textContent = formatTime12(new Date());

    const unlocked = isPresenterUnlocked();
    el.presenterBtnLabel.textContent = unlocked ? 'Presenter: ON' : 'Presenter: Locked';
    el.btnPresenterToggle.classList.toggle('hud-btn-active', unlocked);

    el.timerToggleLabel.textContent = state.timerRunning ? 'Pause' : 'Resume';
    el.fullscreenLabel.textContent = document.fullscreenElement ? 'Exit Full' : 'Full';

    renderSyncStatusHud();
    renderAdminOrbVisibility();
  }

  function renderRing() {
    const q = dataset.questions[state.currentIndex];
    if (!q) return;
    ensureCurrentTimerInitialized();

    const total = getAllocatedSecondsForQuestion(q);
    const rem = Math.max(0, state.questionRemainingSec);
    const ratio = total > 0 ? rem / total : 0;

    el.ringProgress.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    el.ringProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
    el.ringMmss.textContent = formatMMSS(rem);

    // Amber under 30s, urgent crimson under 10s, pulsing alert at <= 2s
    el.ringContainer.classList.remove('is-amber', 'is-urgent', 'is-final-countdown');
    el.ringWidget?.classList.remove('is-final-countdown');
    if (rem <= 2 && state.timerRunning) {
      el.ringContainer.classList.add('is-urgent', 'is-final-countdown');
      el.ringWidget?.classList.add('is-final-countdown');
    } else if (rem <= 10) {
      el.ringContainer.classList.add('is-urgent');
    } else if (rem < 30) {
      el.ringContainer.classList.add('is-amber');
    }

    if (!state.timerRunning) {
      el.autoSlideStatus.textContent = 'Paused';
    } else if (settings.autoForward) {
      el.autoSlideStatus.textContent = 'Auto ON';
    } else {
      el.autoSlideStatus.textContent = 'Auto OFF';
    }
    el.qTargetLabel.textContent = `Target ${formatMMSS(total)}`;
  }

  function renderProgressStrip() {
    const total = dataset.questions.length || 50;
    const unlocked = isPresenterUnlocked();
    if (el.progressStrip.childElementCount !== total) {
      el.progressStrip.innerHTML = '';
      for (let i = 0; i < total; i++) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'mini-ring';
        dot.title = `Sheet ${pad2(i + 1)}`;
        dot.setAttribute('aria-label', `Sheet ${i + 1}`);
        dot.addEventListener('click', () => {
          requestAdminAction(
            () => goToQuestion(i),
            'Jump to Sheet',
            `Enter a presenter password to jump directly to Sheet ${pad2(i + 1)}.`
          );
        });
        el.progressStrip.appendChild(dot);
      }
    }

    const children = el.progressStrip.children;
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      node.classList.toggle('is-completed', i < state.currentIndex);
      node.classList.toggle('is-active', i === state.currentIndex);
      node.classList.toggle('is-clickable', unlocked);
    }
  }

  function renderQuestionSlide() {
    const q = dataset.questions[state.currentIndex];
    if (!q) return;

    const imgUrl = renderQuestionToImageUrl(q, false, settings.theme);
    el.questionSlideImg.classList.remove('is-entering');
    void el.questionSlideImg.offsetWidth;
    el.questionSlideImg.src = imgUrl;
    el.questionSlideImg.classList.add('is-entering');
    el.questionSlideImg.alt = `Math Test Sheet ${q.id} with options A, B, C, D`;
    el.imageLoading.classList.add('hidden');
    el.imageViewport.scrollTop = 0;
    el.imageViewport.scrollLeft = 0;

    el.btnPrev.disabled = state.currentIndex === 0;
    const isLast = state.currentIndex === dataset.questions.length - 1;
    if (isLast) {
      el.btnNext.textContent = state.answersUnlocked
        ? 'Answers →'
        : 'Answers (Locked)';
    } else {
      el.btnNext.textContent = 'Next →';
    }

    renderRing();
    renderProgressStrip();
    prewarmNeighbors(state.currentIndex, false);
  }

  function renderAnswersView() {
    if (!state.answersUnlocked || dataset.questions.length === 0) return;

    const totalMins = (dataset.totalRecommendedSeconds / 60).toFixed(1);
    el.answersSummaryMeta.textContent = `${dataset.questions.length} Sheets · ${dataset.totalRecommendedSeconds.toLocaleString()}s (${totalMins} min) Recommended Time`;

    el.btnAnsModeCards.classList.toggle('active', state.answerViewMode === 'cards');
    el.btnAnsModeGrid.classList.toggle('active', state.answerViewMode === 'grid');

    if (state.answerViewMode === 'cards') {
      el.ansCardsView.classList.remove('hidden');
      el.ansFullView.classList.add('hidden');
      renderBySheetCards();
    } else {
      el.ansCardsView.classList.add('hidden');
      el.ansFullView.classList.remove('hidden');
      renderFullAnswersGrid();
    }
  }

  function renderBySheetCards() {
    el.ansCardsView.innerHTML = dataset.questions
      .map((q, idx) => {
        const optsHtml = ['a', 'b', 'c', 'd']
          .map((key) => {
            const isCorrect = q.correctOption === key;
            return `<div class="ans-card-opt ${isCorrect ? 'is-correct' : ''}"><strong>${key.toUpperCase()})</strong> ${escapeHtml(q.options[key])}</div>`;
          })
          .join('');
        return `
          <article class="ans-sheet-card">
            <div class="ans-card-head">
              <span class="ans-card-sheet-label tabular-nums">Sheet ${pad2(q.id)} · Ans ${q.correctOption.toUpperCase()}</span>
              <span class="ans-card-meta tabular-nums">${escapeHtml(q.section)} · ${formatMMSS(q.recommendedSeconds)}</span>
            </div>
            <p class="ans-card-q">${escapeHtml(q.prompt)}</p>
            <div class="ans-card-opts">${optsHtml}</div>
            <button type="button" class="view-sheet-btn" data-preview-idx="${idx}">
              View Sheet
            </button>
          </article>
        `;
      })
      .join('');

    el.ansCardsView.querySelectorAll('.view-sheet-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-preview-idx'));
        openAnswerPreviewModal(idx);
      });
    });
  }

  function renderFullAnswersGrid() {
    el.strategyStrip.innerHTML = dataset.strategies
      .map((s) => {
        const bulletsHtml =
          Array.isArray(s.bullets) && s.bullets.length > 0
            ? `<ul class="strategy-bullets">${s.bullets
                .map((b) => `<li>${escapeHtml(b)}</li>`)
                .join('')}</ul>`
            : '';
        const detailHtml = s.detail ? `<p>${escapeHtml(s.detail)}</p>` : '';
        return `
      <div class="strategy-card">
        <h4>${s.number}. ${escapeHtml(s.title)}</h4>
        ${detailHtml}
        ${bulletsHtml}
      </div>
    `;
      })
      .join('');

    el.categorySummaryStrip.innerHTML = dataset.categorySummary
      .map((item) => `<span class="cat-item">${escapeHtml(item)}</span>`)
      .join('<span aria-hidden="true">·</span>');

    el.ansNumberGrid.innerHTML = dataset.questions
      .map(
        (q, idx) => `
      <button type="button" class="ans-tile-btn" data-preview-idx="${idx}" title="Open Sheet ${pad2(q.id)} Preview">
        <div>
          <div class="ans-tile-q">${pad2(q.id)}</div>
          <div class="ans-tile-sec">${q.recommendedSeconds}s</div>
        </div>
        <span class="ans-tile-ans">${q.correctOption.toUpperCase()}</span>
      </button>
    `
      )
      .join('');

    el.ansNumberGrid.querySelectorAll('.ans-tile-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-preview-idx'));
        openAnswerPreviewModal(idx);
      });
    });
  }

  function openAnswerPreviewModal(index) {
    if (dataset.questions.length === 0) return;
    state.previewIndex = Math.max(0, Math.min(dataset.questions.length - 1, index));
    saveState();
    renderPreviewModal();
    el.answerPreviewModal.classList.remove('hidden');
  }

  function renderPreviewModal() {
    const q = dataset.questions[state.previewIndex];
    if (!q) return;

    const imgUrl = renderQuestionToImageUrl(q, true, settings.theme);
    el.previewSlideImg.src = imgUrl;
    el.previewKicker.textContent = `Sheet ${pad2(q.id)} / ${dataset.questions.length} · ${q.section}`;
    el.previewModalTitle.textContent = `Answer: Option ${q.correctOption.toUpperCase()} (${formatMMSS(q.recommendedSeconds)})`;
    el.previewCounter.textContent = `Sheet ${pad2(q.id)} / ${dataset.questions.length}`;
    el.btnPreviewPrev.disabled = state.previewIndex === 0;
    el.btnPreviewNext.disabled = state.previewIndex === dataset.questions.length - 1;
    el.previewViewport.scrollTop = 0;
    el.previewViewport.scrollLeft = 0;
    applyPreviewZoom();
    prewarmNeighbors(state.previewIndex, true);
  }

  function openJumpModal() {
    el.jumpModalGrid.innerHTML = '';
    dataset.questions.forEach((q, idx) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'jump-tile' + (idx === state.currentIndex ? ' is-current' : '');
      tile.innerHTML = `<span class="jump-tile-num">${pad2(q.id)}</span><span class="jump-tile-sec">${formatMMSS(getAllocatedSecondsForQuestion(q))}</span>`;
      tile.addEventListener('click', () => {
        el.jumpModal.classList.add('hidden');
        goToQuestion(idx);
      });
      el.jumpModalGrid.appendChild(tile);
    });
    el.jumpModal.classList.remove('hidden');
  }

  function renderStageVisibility() {
    el.stageQuestion.classList.add('hidden');
    el.stageGate.classList.add('hidden');
    el.stageAnswers.classList.add('hidden');

    if (state.view === 'answers' && state.answersUnlocked) {
      el.stageAnswers.classList.remove('hidden');
      renderAnswersView();
    } else if (state.view === 'gate') {
      el.stageGate.classList.remove('hidden');
    } else {
      el.stageQuestion.classList.remove('hidden');
      renderQuestionSlide();
    }

    el.lockOverlay.classList.toggle('hidden', !state.boardLocked);
  }

  function switchSettingsTab(tabName) {
    activeSettingsTab = tabName;
    document.querySelectorAll('.settings-nav-btn').forEach((btn) => {
      const active = btn.getAttribute('data-settings-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['appearance', 'timer', 'schedule', 'offline'].forEach((pane) => {
      const paneEl = document.getElementById(`settings-pane-${pane}`);
      paneEl?.classList.toggle('hidden', pane !== tabName);
    });
  }

  function updateSettingsDirtyBar(statusOverride = null) {
    if (!el.settingsDirtyStatus || !el.btnSettingsDiscard) return;
    const current = draftSettings || settings;
    const dirty = JSON.stringify(current) !== JSON.stringify(settings);
    el.btnSettingsDiscard.disabled = !dirty;
    el.settingsDirtyStatus.classList.remove('is-dirty', 'is-saved');
    if (statusOverride) {
      el.settingsDirtyStatus.textContent = statusOverride;
      el.settingsDirtyStatus.classList.add('is-saved');
    } else if (dirty) {
      el.settingsDirtyStatus.textContent = 'Unsaved changes pending';
      el.settingsDirtyStatus.classList.add('is-dirty');
    } else {
      el.settingsDirtyStatus.textContent = 'All changes saved';
    }
  }

  function renderSettingsControls() {
    const viewModel = draftSettings || settings;

    document.querySelectorAll('.theme-card').forEach((card) => {
      const active = card.getAttribute('data-theme-choice') === normalizeThemeChoice(viewModel.theme);
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (el.setSoundEffects) {
      el.setSoundEffects.checked = viewModel.soundEffectsEnabled !== false;
    }

    el.setAutoForward.checked = Boolean(viewModel.autoForward);
    el.setModeAnswers.classList.toggle('active', viewModel.timerMode === 'answers');
    el.setModeStandard.classList.toggle('active', viewModel.timerMode === 'standard');
    el.standardDurationWrap.classList.toggle('hidden', viewModel.timerMode !== 'standard');
    el.answersScaleWrap.classList.toggle('hidden', viewModel.timerMode !== 'answers');

    const stdMin = Number(viewModel.standardDurationMin) || 3.0;
    el.standardDurReadout.textContent = `${stdMin.toFixed(1)} min (${Math.round(stdMin * 60)}s)`;

    const offMin = Number(viewModel.answersOffsetMin) || 0.0;
    const sign = offMin > 0 ? '+' : '';
    el.answersOffsetReadout.textContent =
      offMin === 0
        ? '+0.0 min (Exact answers.txt)'
        : `${sign}${offMin.toFixed(1)} min (${sign}${Math.round(offMin * 60)}s)`;

    el.setEndLockEnabled.checked = Boolean(viewModel.endLockEnabled);
    el.setStartTime.value = viewModel.startTime;
    el.setEndTime.value = viewModel.endTime;
    el.setPresenterLock.checked = Boolean(viewModel.presenterLock);
    el.setKeepAdminUnlocked.checked = Boolean(viewModel.keepAdminUnlocked);

    updateCacheStatusText();
    updateSettingsDirtyBar();
  }

  function renderAll() {
    applyTheme();
    applyStageZoom();
    applyAnsZoom();
    applyPreviewZoom();
    updateStartTestButtonUI();
    renderHud();
    renderStageVisibility();
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function goToQuestion(index) {
    if (dataset.questions.length === 0) return;
    const clamped = Math.max(0, Math.min(dataset.questions.length - 1, index));
    state.currentIndex = clamped;
    const q = dataset.questions[clamped];
    state.questionRemainingSec = getAllocatedSecondsForQuestion(q);
    state.view = 'question';
    lastCountdownSoundKey = '';
    saveState();
    renderAll();
    if (!applyingRemoteCommand) {
      runAutonomousSyncPass(true);
    }
  }

  function requestAdminAction(actionFn, title, desc) {
    if (isPresenterUnlocked()) {
      actionFn();
      return;
    }
    pendingAdminAction = actionFn;
    el.authTitle.textContent = title || 'Enter Presenter Password';
    el.authDesc.textContent =
      desc ||
      'Controls, settings, timer pause/resume, and the 50-sheet Jump Grid are protected.';
    el.authKeepUnlocked.checked = Boolean(settings.keepAdminUnlocked);
    el.authError.classList.add('hidden');
    el.authPasswordInput.value = '';
    el.authModal.classList.remove('hidden');
    window.setTimeout(() => el.authPasswordInput.focus(), 50);
  }

  function handlePrevSlide() {
    if (state.boardLocked) return;
    const doPrev = () => {
      if (state.currentIndex > 0) {
        goToQuestion(state.currentIndex - 1);
      }
    };
    if (settings.presenterLock) {
      requestAdminAction(
        doPrev,
        'Presenter Navigation Locked',
        'Forward and backward controls are locked to presenters only.'
      );
    } else {
      doPrev();
    }
  }

  function handleNextSlide() {
    if (state.boardLocked) return;
    const doNext = () => {
      if (state.currentIndex < dataset.questions.length - 1) {
        goToQuestion(state.currentIndex + 1);
      } else {
        openAnswerGate();
      }
    };
    if (settings.presenterLock) {
      requestAdminAction(
        doNext,
        'Presenter Navigation Locked',
        'Forward and backward controls are locked to presenters only.'
      );
    } else {
      doNext();
    }
  }

  function openAnswerGate() {
    if (state.answersUnlocked) {
      state.view = 'answers';
      saveState();
      renderStageVisibility();
      return;
    }
    state.view = 'gate';
    el.gateKeepUnlocked.checked = Boolean(settings.keepAdminUnlocked);
    el.gateError.classList.add('hidden');
    el.gatePasswordInput.value = '';
    saveState();
    renderStageVisibility();
    window.setTimeout(() => el.gatePasswordInput.focus(), 60);
  }

  function openSettings() {
    draftSettings = { ...settings };
    switchSettingsTab(activeSettingsTab || 'appearance');
    renderSettingsControls();
    el.settingsModal.classList.remove('hidden');
    clampResizableToViewport(el.settingsCard, 220, 220);
  }

  function applyDraftSettings() {
    if (!draftSettings) return;
    const prevMode = settings.timerMode;
    const prevStd = settings.standardDurationMin;
    const prevOff = settings.answersOffsetMin;
    const prevEnd = settings.endTime;

    settings = { ...settings, ...draftSettings };
    settings.theme = normalizeThemeChoice(settings.theme);
    adminSessionUnlocked = Boolean(settings.keepAdminUnlocked || adminSessionUnlocked);
    saveSettings();

    if (prevEnd !== settings.endTime) {
      state.bypassedEndTime = null;
    }
    if (
      prevMode !== settings.timerMode ||
      prevStd !== settings.standardDurationMin ||
      prevOff !== settings.answersOffsetMin
    ) {
      state.questionRemainingSec = getAllocatedSecondsForQuestion(
        dataset.questions[state.currentIndex]
      );
    }
    saveState();
    draftSettings = { ...settings };
    renderAll();
    renderSettingsControls();
    updateSettingsDirtyBar('Saved & applied');
  }

  function discardDraftSettings() {
    draftSettings = { ...settings };
    applyTheme(settings.theme);
    renderSettingsControls();
  }

  function closeSettings() {
    draftSettings = null;
    applyTheme(settings.theme);
    el.settingsModal.classList.add('hidden');
    renderHud();
    renderRing();
    renderProgressStrip();
  }

  function tickEverySecond() {
    const now = new Date();
    el.hudLiveTime.textContent = formatTime12(now);

    if (settings.endLockEnabled && !state.boardLocked) {
      const startMins = parseHHMMToMinutes(settings.startTime);
      const endMins = parseHHMMToMinutes(settings.endTime);
      const nowMins = now.getHours() * 60 + now.getMinutes();
      const crossesMidnight =
        startMins !== null && endMins !== null && endMins < startMins;
      const hasReachedEnd =
        endMins !== null &&
        (crossesMidnight
          ? nowMins < startMins && nowMins >= endMins
          : nowMins >= endMins);
      if (hasReachedEnd && state.bypassedEndTime !== settings.endTime) {
        state.boardLocked = true;
        saveState();
        renderStageVisibility();
        window.setTimeout(() => el.lockPasswordInput.focus(), 60);
      }
    }

    if (
      state.view === 'question' &&
      !state.boardLocked &&
      state.timerRunning &&
      dataset.questions.length > 0 &&
      el.settingsModal.classList.contains('hidden')
    ) {
      ensureCurrentTimerInitialized();
      if (state.questionRemainingSec > 0) {
        state.questionRemainingSec -= 1;
        const rem = Math.round(state.questionRemainingSec);
        const beepKey = `${state.currentIndex}_${rem}`;
        if ((rem === 2 || rem === 1) && lastCountdownSoundKey !== beepKey) {
          lastCountdownSoundKey = beepKey;
          playCountdownTick(rem);
        } else if (rem === 0 && lastCountdownSoundKey !== beepKey) {
          lastCountdownSoundKey = beepKey;
          playQuestionEndChime();
        }
        saveState();
        renderRing();
      } else if (settings.autoForward) {
        if (state.currentIndex < dataset.questions.length - 1) {
          goToQuestion(state.currentIndex + 1);
        } else {
          openAnswerGate();
        }
      }
    }

    if (now.getSeconds() % 6 === 0 || Date.now() - lastPublishAt > 6000) {
      publishLiveDeviceState();
    }
    if (!el.smartwatchFloat.classList.contains('hidden')) {
      renderWatchViewer();
    }
  }

  function bindPasswordToggle(btn, input) {
    btn.addEventListener('click', () => {
      const isPass = input.type === 'password';
      input.type = isPass ? 'text' : 'password';
      btn.textContent = isPass ? 'Hide' : 'Show';
    });
  }

  function bindDragToPan(viewportEl, getZoomFn) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let scrollX = 0;
    let scrollY = 0;

    viewportEl.addEventListener('pointerdown', (e) => {
      if (getZoomFn() <= 1.01) return;
      if (e.pointerType === 'touch') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      scrollX = viewportEl.scrollLeft;
      scrollY = viewportEl.scrollTop;
      viewportEl.classList.add('is-panning');
      viewportEl.setPointerCapture?.(e.pointerId);
    });

    viewportEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      viewportEl.scrollLeft = scrollX - dx;
      viewportEl.scrollTop = scrollY - dy;
    });

    const stop = () => {
      if (!dragging) return;
      dragging = false;
      viewportEl.classList.remove('is-panning');
    };
    viewportEl.addEventListener('pointerup', stop);
    viewportEl.addEventListener('pointercancel', stop);
  }

  function bindEvents() {
    // Floating Stage Zoom (100% to 225%)
    el.btnZoomOut.addEventListener('click', () => adjustStageZoom(-0.25));
    el.btnZoomIn.addEventListener('click', () => adjustStageZoom(0.25));
    el.btnZoomReset.addEventListener('click', () => {
      settings.zoom = 1.0;
      saveSettings();
      applyStageZoom();
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          if (!el.answerPreviewModal.classList.contains('hidden')) {
            adjustPreviewZoom(e.deltaY < 0 ? 0.15 : -0.15);
          } else if (state.view === 'answers') {
            adjustAnsZoom(e.deltaY < 0 ? 0.15 : -0.15);
          } else {
            adjustStageZoom(e.deltaY < 0 ? 0.15 : -0.15);
          }
        }
      },
      { passive: false }
    );

    bindDragToPan(el.imageViewport, () => settings.zoom);
    bindDragToPan(el.previewViewport, () => settings.previewZoom);

    // Header Controls
    el.btnPresenterToggle.addEventListener('click', () => {
      if (isPresenterUnlocked()) {
        adminSessionUnlocked = false;
        adminOrbUnlocked = false;
        sessionStorage.removeItem('bio_admin_orb_unlocked');
        localStorage.removeItem('bio_admin_orb_persisted');
        settings.keepAdminUnlocked = false;
        saveSettings();
        hideAdminFloatingPanels();
        renderHud();
        renderProgressStrip();
      } else {
        requestAdminAction(
          () => {
            renderHud();
            renderProgressStrip();
          },
          'Unlock Presenter Mode',
          'Enter a presenter password to unlock Settings, Jump Grid, and Pause/Resume.'
        );
      }
    });

    el.btnSyncAccount.addEventListener('click', () => {
      const fb = window.BioFirebaseSync;
      const opening = el.syncPopover.classList.contains('hidden');
      if (opening) {
        if (el.syncPopStatus) {
          const statusText = fb?.isReady()
            ? `Cloud Sync: Live (${fb.projectId})`
            : syncConnectionStatus === 'connecting'
              ? 'Cloud Sync: Connecting...'
              : 'Local Tab Sync Only';
          el.syncPopStatus.textContent = statusText;
        }
        el.syncPopDevnum.value = String(fb ? fb.getDeviceNumber() : getMyDeviceNumber());
      }
      el.syncPopover.classList.toggle('hidden', !opening);
    });

    el.btnOpenSettings.addEventListener('click', () => {
      requestAdminAction(
        openSettings,
        'Open Presenter Settings',
        'Settings, timing steps, schedule lock, and presenter restrictions are password-protected.'
      );
    });

    el.btnThemeToggle.addEventListener('click', () => {
      const idx = THEME_ORDER.indexOf(normalizeThemeChoice(settings.theme));
      settings.theme = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
      saveSettings();
      applyTheme();
      renderStageVisibility();
      if (!el.answerPreviewModal.classList.contains('hidden')) {
        renderPreviewModal();
      }
    });

    el.btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    document.addEventListener('fullscreenchange', renderHud);

    // Bottom Dock Controls + Start Test Audio Unlock
    document.addEventListener(
      'pointerdown',
      () => {
        if (!audioUnlocked) unlockAudio();
      },
      { once: true, passive: true }
    );

    el.btnStartTest?.addEventListener('click', () => {
      unlockAudio();
      if (!state.boardLocked && dataset.questions.length > 0) {
        state.timerRunning = true;
        saveState();
        renderHud();
        renderRing();
      }
      playCountdownTick(2);
    });

    el.btnPrev.addEventListener('click', handlePrevSlide);
    el.btnNext.addEventListener('click', handleNextSlide);

    el.btnTimerToggle.addEventListener('click', () => {
      requestAdminAction(
        () => {
          unlockAudio();
          state.timerRunning = !state.timerRunning;
          saveState();
          renderHud();
          renderRing();
        },
        'Timer Pause / Resume',
        'Enter a presenter password to pause or resume the countdown timer.'
      );
    });

    el.btnOpenJump.addEventListener('click', () => {
      requestAdminAction(
        openJumpModal,
        'Open 50-Sheet Jump Grid',
        'Enter a presenter password to jump to any sheet or open the Answer Key.'
      );
    });

    el.btnCloseJump.addEventListener('click', () => {
      el.jumpModal.classList.add('hidden');
    });
    el.btnJumpOpenAnswers.addEventListener('click', () => {
      el.jumpModal.classList.add('hidden');
      state.answersUnlocked = true;
      state.view = 'answers';
      saveState();
      renderStageVisibility();
    });

    // Touch Swipe on Smart Board Image Viewport
    let touchStartX = null;
    let touchStartY = null;
    el.imageViewport.addEventListener(
      'touchstart',
      (e) => {
        if (e.changedTouches.length !== 1) return;
        touchStartX = e.changedTouches[0].clientX;
        touchStartY = e.changedTouches[0].clientY;
      },
      { passive: true }
    );
    el.imageViewport.addEventListener(
      'touchend',
      (e) => {
        if (touchStartX === null || touchStartY === null) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        touchStartX = null;
        touchStartY = null;
        if (
          settings.zoom <= 1.01 &&
          Math.abs(dx) > 75 &&
          Math.abs(dx) > Math.abs(dy) * 1.4
        ) {
          if (dx < 0) handleNextSlide();
          else handlePrevSlide();
        }
      },
      { passive: true }
    );

    // Keyboard Navigation
    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (state.boardLocked) return;

      if (!el.answerPreviewModal.classList.contains('hidden')) {
        if (e.key === 'ArrowRight' && state.previewIndex < dataset.questions.length - 1) {
          state.previewIndex += 1;
          saveState();
          renderPreviewModal();
        } else if (e.key === 'ArrowLeft' && state.previewIndex > 0) {
          state.previewIndex -= 1;
          saveState();
          renderPreviewModal();
        } else if (e.key === 'Escape') {
          el.answerPreviewModal.classList.add('hidden');
        }
        return;
      }

      if (e.key === 'ArrowRight' && state.view === 'question') {
        handleNextSlide();
      } else if (e.key === 'ArrowLeft' && state.view === 'question') {
        handlePrevSlide();
      } else if (e.key === '+' || e.key === '=') {
        if (state.view === 'answers') adjustAnsZoom(0.2);
        else adjustStageZoom(0.25);
      } else if (e.key === '-') {
        if (state.view === 'answers') adjustAnsZoom(-0.2);
        else adjustStageZoom(-0.25);
      } else if (e.key === 'Escape') {
        el.authModal.classList.add('hidden');
        if (!el.settingsModal.classList.contains('hidden')) closeSettings();
        el.jumpModal.classList.add('hidden');
        el.speechWheelPopover?.classList.add('hidden');
        el.fabSpeedDial?.classList.add('hidden');
      }
    });

    // Gate Form
    bindPasswordToggle(el.btnGateToggleVis, el.gatePasswordInput);
    el.btnGateBack.addEventListener('click', () => {
      state.view = 'question';
      saveState();
      renderStageVisibility();
    });
    el.gateForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = el.gatePasswordInput.value;
      if (isValidPassword(entered)) {
        activatePasswordUnlock(entered, el.gateKeepUnlocked.checked);
        state.answersUnlocked = true;
        state.view = 'answers';
        el.gateError.classList.add('hidden');
        saveState();
        renderHud();
        renderStageVisibility();
      } else {
        el.gateError.textContent = 'Incorrect password. Try again.';
        el.gateError.classList.remove('hidden');
      }
    });

    // Answers View Controls
    el.btnAnsModeCards.addEventListener('click', () => {
      state.answerViewMode = 'cards';
      saveState();
      renderAnswersView();
    });
    el.btnAnsModeGrid.addEventListener('click', () => {
      state.answerViewMode = 'grid';
      saveState();
      renderAnswersView();
    });
    el.btnAnsZoomOut.addEventListener('click', () => adjustAnsZoom(-0.2));
    el.btnAnsZoomIn.addEventListener('click', () => adjustAnsZoom(0.2));
    el.btnAnsZoomReset.addEventListener('click', () => {
      settings.ansZoom = 1.0;
      saveSettings();
      applyAnsZoom();
    });
    el.btnAnsBackBoard.addEventListener('click', () => {
      state.view = 'question';
      saveState();
      renderStageVisibility();
    });
    el.btnAnsRelock.addEventListener('click', () => {
      state.answersUnlocked = false;
      state.view = 'gate';
      saveState();
      renderStageVisibility();
    });

    // Answer Sheet Preview Modal (75% - 250%)
    el.btnPrevZoomOut.addEventListener('click', () => adjustPreviewZoom(-0.25));
    el.btnPrevZoomIn.addEventListener('click', () => adjustPreviewZoom(0.25));
    el.btnPrevZoomReset.addEventListener('click', () => {
      settings.previewZoom = 1.0;
      saveSettings();
      applyPreviewZoom();
    });
    el.btnPreviewClose.addEventListener('click', () => {
      el.answerPreviewModal.classList.add('hidden');
    });
    el.btnPreviewPrev.addEventListener('click', () => {
      if (state.previewIndex > 0) {
        state.previewIndex -= 1;
        saveState();
        renderPreviewModal();
      }
    });
    el.btnPreviewNext.addEventListener('click', () => {
      if (state.previewIndex < dataset.questions.length - 1) {
        state.previewIndex += 1;
        saveState();
        renderPreviewModal();
      }
    });

    // Lock Overlay Form
    bindPasswordToggle(el.btnLockToggleVis, el.lockPasswordInput);
    el.lockForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = el.lockPasswordInput.value;
      if (isValidPassword(entered)) {
        state.boardLocked = false;
        state.bypassedEndTime = settings.endTime;
        activatePasswordUnlock(entered, el.lockKeepUnlocked.checked);
        el.lockError.classList.add('hidden');
        el.lockPasswordInput.value = '';
        saveState();
        renderHud();
        renderProgressStrip();
        renderStageVisibility();
      } else {
        el.lockError.textContent = 'Incorrect password.';
        el.lockError.classList.remove('hidden');
      }
    });

    // Presenter Auth Modal Form
    bindPasswordToggle(el.btnAuthToggleVis, el.authPasswordInput);
    el.btnAuthCancel.addEventListener('click', () => {
      pendingAdminAction = null;
      el.authModal.classList.add('hidden');
    });
    el.authForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = el.authPasswordInput.value;
      if (isValidPassword(entered)) {
        activatePasswordUnlock(entered, el.authKeepUnlocked.checked);
        el.authError.classList.add('hidden');
        el.authModal.classList.add('hidden');
        renderHud();
        renderProgressStrip();
        const action = pendingAdminAction;
        pendingAdminAction = null;
        if (action) action();
      } else {
        el.authError.textContent = 'Incorrect password.';
        el.authError.classList.remove('hidden');
      }
    });

    // Settings Vertical Section Tabs & Sticky Save Bar Controls
    document.querySelectorAll('.settings-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchSettingsTab(btn.getAttribute('data-settings-tab') || 'appearance');
      });
    });

    document.querySelectorAll('.theme-card').forEach((card) => {
      card.addEventListener('click', () => {
        const choice = normalizeThemeChoice(card.getAttribute('data-theme-choice'));
        if (!draftSettings) draftSettings = { ...settings };
        draftSettings.theme = choice;
        applyTheme(choice);
        renderSettingsControls();
      });
    });

    el.setSoundEffects?.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.soundEffectsEnabled = e.target.checked;
      renderSettingsControls();
    });

    el.btnTestSound?.addEventListener('click', () => {
      unlockAudio();
      const prevSoundPref = settings.soundEffectsEnabled;
      settings.soundEffectsEnabled = true;
      playCountdownTick(2);
      window.setTimeout(() => playCountdownTick(1), 500);
      window.setTimeout(() => {
        playQuestionEndChime();
        settings.soundEffectsEnabled = prevSoundPref;
      }, 1000);
    });

    el.btnSettingsSave?.addEventListener('click', applyDraftSettings);
    el.btnSettingsDiscard?.addEventListener('click', discardDraftSettings);

    el.btnCloseSettings.addEventListener('click', closeSettings);
    el.btnRestartSheet1.addEventListener('click', () => {
      state.answersUnlocked = false;
      state.boardLocked = false;
      goToQuestion(0);
      closeSettings();
    });
    el.btnLockNow.addEventListener('click', () => {
      state.boardLocked = true;
      adminSessionUnlocked = false;
      adminOrbUnlocked = false;
      sessionStorage.removeItem('bio_admin_orb_unlocked');
      localStorage.removeItem('bio_admin_orb_persisted');
      settings.keepAdminUnlocked = false;
      saveSettings();
      hideAdminFloatingPanels();
      draftSettings = null;
      el.settingsModal.classList.add('hidden');
      saveState();
      renderHud();
      renderStageVisibility();
    });

    el.setAutoForward.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.autoForward = e.target.checked;
      renderSettingsControls();
    });

    el.setModeAnswers.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.timerMode = 'answers';
      renderSettingsControls();
    });

    el.setModeStandard.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.timerMode = 'standard';
      renderSettingsControls();
    });

    // 0.5 min Stepper for Standard Duration
    el.btnDurMinus.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.standardDurationMin = Math.max(
        0.5,
        Number(((Number(draftSettings.standardDurationMin) || 3) - 0.5).toFixed(1))
      );
      renderSettingsControls();
    });
    el.btnDurPlus.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.standardDurationMin = Math.min(
        15.0,
        Number(((Number(draftSettings.standardDurationMin) || 3) + 0.5).toFixed(1))
      );
      renderSettingsControls();
    });

    // 0.5 min Stepper for answers.txt Offset
    el.btnOffsetMinus.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.answersOffsetMin = Math.max(
        -1.5,
        Number(((Number(draftSettings.answersOffsetMin) || 0) - 0.5).toFixed(1))
      );
      renderSettingsControls();
    });
    el.btnOffsetPlus.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.answersOffsetMin = Math.min(
        5.0,
        Number(((Number(draftSettings.answersOffsetMin) || 0) + 0.5).toFixed(1))
      );
      renderSettingsControls();
    });
    el.btnOffsetReset.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.answersOffsetMin = 0.0;
      renderSettingsControls();
    });

    el.btnResetQTimer.addEventListener('click', () => {
      state.questionRemainingSec = getAllocatedSecondsForQuestion(
        dataset.questions[state.currentIndex]
      );
      lastCountdownSoundKey = '';
      saveState();
      renderRing();
    });

    el.setEndLockEnabled.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.endLockEnabled = e.target.checked;
      renderSettingsControls();
    });

    el.setStartTime.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.startTime = e.target.value;
      renderSettingsControls();
    });

    el.setEndTime.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.endTime = e.target.value;
      renderSettingsControls();
    });

    el.btnSetStartNow.addEventListener('click', () => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.startTime = toHHMM(new Date());
      renderSettingsControls();
    });

    document.querySelectorAll('.end-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mins = Number(btn.getAttribute('data-mins'));
        if (!draftSettings) draftSettings = { ...settings };
        draftSettings.endTime = addMinutesToHHMM(new Date(), mins);
        renderSettingsControls();
      });
    });

    el.setPresenterLock.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.presenterLock = e.target.checked;
      renderSettingsControls();
    });

    el.setKeepAdminUnlocked.addEventListener('change', (e) => {
      if (!draftSettings) draftSettings = { ...settings };
      draftSettings.keepAdminUnlocked = e.target.checked;
      renderSettingsControls();
    });

    el.btnResyncFiles.addEventListener('click', async () => {
      el.cacheStatusText.textContent = 'Re-fetching questions.txt and answers.txt...';
      renderedImageCache.clear();
      await syncAndCacheFiles(true);
    });

    el.btnPrerenderAll.addEventListener('click', () => {
      if (dataset.questions.length === 0) return;
      el.btnPrerenderAll.disabled = true;
      let idx = 0;
      function batch() {
        const end = Math.min(idx + 5, dataset.questions.length);
        for (; idx < end; idx++) {
          renderQuestionToImageUrl(dataset.questions[idx], false, settings.theme);
        }
        updateCacheStatusText();
        if (idx < dataset.questions.length) {
          window.setTimeout(batch, 16);
        } else {
          el.btnPrerenderAll.disabled = false;
        }
      }
      batch();
    });

    el.btnOpenAnswersAdmin.addEventListener('click', () => {
      state.answersUnlocked = true;
      state.view = 'answers';
      saveState();
      closeSettings();
      renderStageVisibility();
    });

    bindAdminFloatingControls();
  }

  // =========================================================================
  // ADMIN FLOATING ORB, MOVABLE CONTROL BOX, SPEECH, FIREBASE & SMARTWATCH
  // =========================================================================
  function activatePasswordUnlock(rawPassword, keepUnlocked) {
    adminSessionUnlocked = true;
    const isOrbPwd = String(rawPassword || '').trim() === ADMIN_ORB_PASSWORD;
    if (isOrbPwd) {
      adminOrbUnlocked = true;
      sessionStorage.setItem('bio_admin_orb_unlocked', '1');
    }
    if (keepUnlocked) {
      settings.keepAdminUnlocked = true;
      saveSettings();
      if (isOrbPwd) {
        localStorage.setItem('bio_admin_orb_persisted', '1');
      }
    }
    renderAdminOrbVisibility();
  }

  function hideAdminFloatingPanels() {
    el.adminFloatOrb?.classList.add('hidden');
    el.speechWheelPopover?.classList.add('hidden');
    el.fabSpeedDial?.classList.add('hidden');
    el.adminFloatBox?.classList.add('hidden');
    el.smartwatchFloat?.classList.add('hidden');
    updateBoardSafeClearance();
  }

  function renderAdminOrbVisibility() {
    if (!el.adminFloatOrb) return;
    const show = Boolean(adminOrbUnlocked && !state.boardLocked);
    el.adminFloatOrb.classList.toggle('hidden', !show);
    if (!show) {
      el.speechWheelPopover?.classList.add('hidden');
      el.fabSpeedDial?.classList.add('hidden');
      el.adminFloatBox?.classList.add('hidden');
      el.smartwatchFloat?.classList.add('hidden');
      updateBoardSafeClearance();
    }
    const devices = getCombinedDevicesList();
    const activeCount = devices.filter((d) => isDeviceActive(d)).length || 1;
    if (el.adminOrbBadge) {
      el.adminOrbBadge.textContent = String(activeCount);
    }
  }

  async function applyLocalDeviceNumber(nextNum) {
    const n = Math.max(1, Math.min(999, Math.round(Number(nextNum) || 1)));
    setMyDeviceNumberLocal(n);
    const fb = window.BioFirebaseSync;
    if (fb?.isReady()) {
      await fb.assignDeviceNumber(fb.myDeviceId, n).catch(() => {});
    }
    publishLiveDeviceState(true);
    renderSyncStatusHud();
    renderAdminDevicesUI();
  }

  function getMyDeviceId() {
    if (window.BioFirebaseSync?.myDeviceId) return window.BioFirebaseSync.myDeviceId;
    let id = sessionStorage.getItem('bio_tab_device_id_v1');
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem('bio_tab_device_id_v1', id);
    }
    return id;
  }

  function getMyDeviceNumber() {
    if (window.BioFirebaseSync) return window.BioFirebaseSync.getDeviceNumber();
    const n = Number(sessionStorage.getItem('bio_tab_device_num_v1'));
    return Number.isInteger(n) && n >= 1 ? n : 1;
  }

  function setMyDeviceNumberLocal(num) {
    const n = Math.max(1, Math.min(999, Math.round(Number(num) || 1)));
    sessionStorage.setItem('bio_tab_device_num_v1', String(n));
    window.BioFirebaseSync?.setLocalDeviceNumber(n);
    return n;
  }

  function getCurrentDeviceSnapshot() {
    const q = dataset.questions[state.currentIndex];
    const myNum = getMyDeviceNumber();
    return {
      deviceId: getMyDeviceId(),
      deviceNumber: myNum,
      deviceName: `Device ${myNum}`,
      status: 'online',
      currentQuestionIndex: state.currentIndex,
      currentQuestionNumber: state.currentIndex + 1,
      currentView: state.view,
      questionSection: q ? `${q.section} [${q.sectionIndex}/${q.sectionTotal}]` : 'Math Test',
      timerRemainingSec: Math.max(0, Math.round(state.questionRemainingSec || 0)),
      timerRunning: Boolean(state.timerRunning),
      boardLocked: Boolean(state.boardLocked),
      answersUnlocked: Boolean(state.answersUnlocked),
      theme: settings.theme,
      zoom: Number(settings.zoom) || 1,
      lastAckCommandId: lastAckCommandId,
      localUpdatedAtMs: Date.now(),
      settingsSnapshot: {
        autoForward: Boolean(settings.autoForward),
        timerMode: settings.timerMode,
        standardDurationMin: Number(settings.standardDurationMin) || 3,
        answersOffsetMin: Number(settings.answersOffsetMin) || 0,
        startTime: settings.startTime,
        endTime: settings.endTime,
        endLockEnabled: Boolean(settings.endLockEnabled),
        presenterLock: Boolean(settings.presenterLock),
        theme: settings.theme,
        answersUnlocked: Boolean(state.answersUnlocked),
        timerRunning: Boolean(state.timerRunning),
      },
    };
  }

  function isDeviceActive(dev) {
    if (!dev || dev.status === 'offline') return false;
    if (dev.deviceId === getMyDeviceId()) return true;
    const ms =
      typeof dev.lastSeenAt?.toMillis === 'function'
        ? dev.lastSeenAt.toMillis()
        : dev.localUpdatedAtMs || Date.now();
    return Date.now() - ms < 60000;
  }

  function getCombinedDevicesList() {
    const map = new Map();
    const selfSnap = getCurrentDeviceSnapshot();
    map.set(selfSnap.deviceId, selfSnap);

    for (const [id, d] of localTabDevicesMap.entries()) {
      if (Date.now() - (d.localUpdatedAtMs || 0) < 45000) {
        map.set(id, d);
      }
    }

    for (const d of remoteDevicesList) {
      if (d.deviceId === selfSnap.deviceId) {
        map.set(d.deviceId, { ...d, ...selfSnap });
      } else {
        map.set(d.deviceId, d);
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => (a.deviceNumber || 999) - (b.deviceNumber || 999)
    );
  }

  let toastTimer = null;
  function showSpeechToast(text) {
    if (!el.speechToast || !el.speechToastText) return;
    el.speechToastText.textContent = `Voice: "${text}"`;
    el.speechToast.classList.remove('hidden');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.speechToast.classList.add('hidden');
    }, 4200);
  }

  function formatStrictTeacherText(raw) {
    const cleaned = String(raw || '')
      .replaceAll(/\bpls\b/gi, 'please')
      .replaceAll(/\s+/g, ' ')
      .trim();
    if (!cleaned) return '';
    const parts = cleaned
      .split(/[,;!?—–]+|\s+(?:and|then)\s+/i)
      .map((s) => s.trim().replace(/\.+$/, ''))
      .filter(Boolean)
      .map((s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`);
    return parts.join(' ');
  }

  function selectStrictMaleVoice(voices) {
    if (!Array.isArray(voices) || voices.length === 0) return null;
    const femalePattern =
      /female|woman|zira|samantha|victoria|karen|moira|tessa|veena|raveena|heera|lekha|priya|aditi|neerja|hazel|susan|libby|sonia|mia|jenny|aria|natasha|fiona|kate|serena|alice|alva|ellen|kanya|sara|siri\s*female/i;
    const malePattern =
      /male|man\b|rishi|prabhat|madhur|david|mark|daniel|alex|fred|george|ryan|arthur|oliver|thomas|james|guy|christopher|eric|andrew|steffan|roger|liam|aaron|albert|ralph|jorge/i;

    const englishNonFemale = voices.filter(
      (v) => /^en/i.test(v.lang) && !femalePattern.test(v.name)
    );
    return (
      englishNonFemale.find((v) => /en-IN/i.test(v.lang) && malePattern.test(v.name)) ||
      englishNonFemale.find((v) => malePattern.test(v.name)) ||
      voices.find((v) => malePattern.test(v.name) && /^en/i.test(v.lang)) ||
      englishNonFemale.find((v) => /en-IN/i.test(v.lang)) ||
      englishNonFemale[0] ||
      voices.find((v) => /en-IN/i.test(v.lang)) ||
      voices.find((v) => /^en/i.test(v.lang)) ||
      null
    );
  }

  function speakTextLocally(text) {
    const strictText = formatStrictTeacherText(text);
    if (!strictText) return;
    showSpeechToast(strictText);
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(strictText);
      utter.rate = 1.09; // Brisk, impatient delivery (1.05 - 1.12)
      utter.pitch = 0.85; // Strict, harsh lower male register (0.82 - 0.88)
      utter.volume = 1.0;
      const voices = window.speechSynthesis.getVoices?.() || [];
      const preferred = selectStrictMaleVoice(voices);
      if (preferred) utter.voice = preferred;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis autoplay restriction
    }
  }

  function applyIncomingRemoteCommand(cmd) {
    if (!cmd) return;
    applyingRemoteCommand = true;
    try {
      if (cmd.commandId) {
        lastAckCommandId = cmd.commandId;
      }

      if (cmd.type === 'speak' && cmd.text) {
        speakTextLocally(cmd.text);
        return;
      }

      if (cmd.type === 'setQuestion' && typeof cmd.questionIndex === 'number') {
        goToQuestion(cmd.questionIndex);
        publishLiveDeviceState(true);
        return;
      }

      if (cmd.type === 'setLock') {
        state.boardLocked = Boolean(cmd.locked);
        if (!state.boardLocked) {
          state.bypassedEndTime = settings.endTime;
        }
        saveState();
        renderHud();
        renderStageVisibility();
        publishLiveDeviceState(true);
        return;
      }

    if (cmd.type === 'setSettings' && cmd.settings) {
      const s = cmd.settings;
      const prevMode = settings.timerMode;
      const prevStd = settings.standardDurationMin;
      const prevOff = settings.answersOffsetMin;

      settings.autoForward = Boolean(s.autoForward);
      settings.timerMode = s.timerMode === 'standard' ? 'standard' : 'answers';
      settings.standardDurationMin = Number(s.standardDurationMin) || 3;
      settings.answersOffsetMin = Number(s.answersOffsetMin) || 0;
      if (s.startTime) settings.startTime = s.startTime;
      if (s.endTime) {
        settings.endTime = s.endTime;
        state.bypassedEndTime = null;
      }
      settings.endLockEnabled = Boolean(s.endLockEnabled);
      settings.presenterLock = Boolean(s.presenterLock);
      settings.theme = normalizeThemeChoice(s.theme);
      saveSettings();

      state.answersUnlocked = Boolean(s.answersUnlocked);
      state.timerRunning = Boolean(s.timerRunning);
      if (
        prevMode !== settings.timerMode ||
        prevStd !== settings.standardDurationMin ||
        prevOff !== settings.answersOffsetMin
      ) {
        state.questionRemainingSec = getAllocatedSecondsForQuestion(
          dataset.questions[state.currentIndex]
        );
      }
      saveState();
      renderAll();
      publishLiveDeviceState(true);
    }
    } finally {
      applyingRemoteCommand = false;
    }
  }

  function broadcastLocalMessage(msg) {
    try {
      localBroadcastChannel?.postMessage({
        ...msg,
        senderId: getMyDeviceId(),
      });
    } catch {
      // ignore
    }
  }

  function publishLiveDeviceState(force = false) {
    if (isClosingWebsite) return;
    const snap = getCurrentDeviceSnapshot();
    const now = Date.now();
    if (!force && now - lastPublishAt < 800) return;
    lastPublishAt = now;

    broadcastLocalMessage({ type: 'presence', device: snap });

    const fb = window.BioFirebaseSync;
    if (fb && fb.isReady()) {
      fb.publishState(snap).catch(() => {});
    }
  }

  function resolveTargetDevices(targetValue) {
    const myId = getMyDeviceId();
    const all = getCombinedDevicesList();
    if (targetValue === 'all') return all;
    if (targetValue === 'current') return all.filter((d) => d.deviceId === myId);
    if (targetValue === 'others' || targetValue === 'all_others') {
      return all.filter((d) => d.deviceId !== myId);
    }
    if (targetValue.startsWith('num:')) {
      const num = Number(targetValue.slice(4));
      return all.filter((d) => d.deviceNumber === num);
    }
    if (targetValue.startsWith('id:')) {
      const id = targetValue.slice(3);
      return all.filter((d) => d.deviceId === id);
    }
    return [];
  }

  async function dispatchSpeechCommand(text, targetValue) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const targets = resolveTargetDevices(targetValue);
    const myId = getMyDeviceId();
    const cmdId = `sp_${Date.now().toString(36)}`;

    for (const dev of targets) {
      if (dev.deviceId === myId) {
        speakTextLocally(clean);
      } else {
        broadcastLocalMessage({
          type: 'command',
          targetId: dev.deviceId,
          command: { type: 'speak', text: clean, commandId: cmdId },
        });
        if (window.BioFirebaseSync?.isReady()) {
          window.BioFirebaseSync.sendRemoteSpeech(dev.deviceId, clean).catch(() => {});
        }
      }
    }
  }

  async function dispatchQuestionToTargets(targetValue, qNumber) {
    const total = dataset.questions.length || 50;
    const qIdx = Math.max(0, Math.min(total - 1, Math.round(Number(qNumber) || 1) - 1));
    const targets = resolveTargetDevices(targetValue);
    const myId = getMyDeviceId();
    const cmdId = `q_${Date.now().toString(36)}`;

    for (const dev of targets) {
      if (dev.deviceId === myId) {
        goToQuestion(qIdx);
      } else {
        broadcastLocalMessage({
          type: 'command',
          targetId: dev.deviceId,
          command: { type: 'setQuestion', questionIndex: qIdx, commandId: cmdId },
        });
        if (window.BioFirebaseSync?.isReady()) {
          window.BioFirebaseSync.sendRemoteQuestion(dev.deviceId, qIdx).catch(() => {});
        }
      }
    }
  }

  async function dispatchLockToTargets(targetValue, locked) {
    const targets = resolveTargetDevices(targetValue);
    const myId = getMyDeviceId();
    const cmdId = `lk_${Date.now().toString(36)}`;

    for (const dev of targets) {
      if (dev.deviceId === myId) {
        applyIncomingRemoteCommand({ type: 'setLock', locked, commandId: cmdId });
      } else {
        broadcastLocalMessage({
          type: 'command',
          targetId: dev.deviceId,
          command: { type: 'setLock', locked: Boolean(locked), commandId: cmdId },
        });
        if (window.BioFirebaseSync?.isReady()) {
          window.BioFirebaseSync.sendRemoteLock(dev.deviceId, locked).catch(() => {});
        }
      }
    }
  }

  function readRemoteSettingsForm() {
    return {
      autoForward: Boolean(el.remAutoForward.checked),
      timerMode: el.remTimerMode.value === 'standard' ? 'standard' : 'answers',
      standardDurationMin: Math.max(0.5, Math.min(15, Number(el.remStdMin.value) || 3)),
      answersOffsetMin: Math.max(-1.5, Math.min(5, Number(el.remOffsetMin.value) || 0)),
      startTime: el.remStartTime.value || settings.startTime,
      endTime: el.remEndTime.value || settings.endTime,
      endLockEnabled: Boolean(el.remEndLock.checked),
      presenterLock: Boolean(el.remPresenterLock.checked),
      theme: normalizeThemeChoice(el.remTheme.value),
      answersUnlocked: Boolean(el.remAnswersUnlocked.checked),
      timerRunning: Boolean(el.remTimerRunning.checked),
    };
  }

  function populateRemoteSettingsForm(s) {
    if (!s) return;
    el.remAutoForward.checked = Boolean(s.autoForward);
    el.remPresenterLock.checked = Boolean(s.presenterLock);
    el.remTimerRunning.checked = Boolean(s.timerRunning);
    el.remAnswersUnlocked.checked = Boolean(s.answersUnlocked);
    el.remEndLock.checked = Boolean(s.endLockEnabled);
    el.remTimerMode.value = s.timerMode === 'standard' ? 'standard' : 'answers';
    el.remTheme.value = normalizeThemeChoice(s.theme);
    el.remStdMin.value = String(Number(s.standardDurationMin) || 3);
    el.remOffsetMin.value = String(Number(s.answersOffsetMin) || 0);
    el.remStartTime.value = s.startTime || settings.startTime;
    el.remEndTime.value = s.endTime || settings.endTime;
  }

  async function dispatchSettingsToTargets(targetValue) {
    const newSettings = readRemoteSettingsForm();
    const targets = resolveTargetDevices(targetValue);
    const myId = getMyDeviceId();
    const cmdId = `st_${Date.now().toString(36)}`;

    for (const dev of targets) {
      if (dev.deviceId === myId) {
        applyIncomingRemoteCommand({ type: 'setSettings', settings: newSettings, commandId: cmdId });
      } else {
        broadcastLocalMessage({
          type: 'command',
          targetId: dev.deviceId,
          command: { type: 'setSettings', settings: newSettings, commandId: cmdId },
        });
        if (window.BioFirebaseSync?.isReady()) {
          window.BioFirebaseSync.sendRemoteSettings(dev.deviceId, newSettings).catch(() => {});
        }
      }
    }
  }

  function renderSyncStatusHud() {
    if (!el.btnSyncAccount || !el.syncBtnLabel) return;
    const fb = window.BioFirebaseSync;
    const devNum = getMyDeviceNumber();
    const ready = Boolean(fb?.isReady());

    if (ready) {
      el.syncBtnLabel.textContent = `Dev ${devNum} · Live`;
      el.btnSyncAccount.classList.add('hud-btn-active');
      el.btnSyncAccount.title = `Connected to Firestore (${fb.projectId}) — Click to set Device #`;
    } else if (syncConnectionStatus === 'connecting') {
      el.syncBtnLabel.textContent = `Dev ${devNum} · Syncing`;
      el.btnSyncAccount.classList.remove('hud-btn-active');
      el.btnSyncAccount.title = 'Connecting to cloud database...';
    } else {
      el.syncBtnLabel.textContent = `Dev ${devNum} · Local`;
      el.btnSyncAccount.classList.remove('hud-btn-active');
      el.btnSyncAccount.title = 'Local tab sync active — Click to set Device # or reconnect';
    }

    if (el.adminBoxSubtitle) {
      const modeLabel = ready
        ? 'Live'
        : syncConnectionStatus === 'connecting'
          ? 'Sync'
          : 'Local';
      el.adminBoxSubtitle.textContent = `Dev ${devNum} · ${modeLabel}${adminAutoMode ? ' · Auto' : ''}`;
    }

    if (el.syncPopStatus && !el.syncPopover?.classList.contains('hidden')) {
      el.syncPopStatus.textContent = ready
        ? `Cloud Sync: Live (${fb.projectId})`
        : syncConnectionStatus === 'connecting'
          ? 'Cloud Sync: Connecting...'
          : 'Local Tab Sync Only';
    }
  }

  function updateTargetDropdownOptions(devices) {
    const myId = getMyDeviceId();
    const fillSelect = (selectEl, baseOptions) => {
      if (!selectEl) return;
      const prev = selectEl.value;
      const opts = [...baseOptions];
      for (const dev of devices) {
        const tag = dev.deviceId === myId ? ' (This)' : '';
        opts.push({
          value: `id:${dev.deviceId}`,
          label: `Device ${dev.deviceNumber}${tag} — Q${pad2(dev.currentQuestionNumber || 1)}`,
        });
      }
      selectEl.innerHTML = opts
        .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
        .join('');
      if (opts.some((o) => o.value === prev)) {
        selectEl.value = prev;
      }
    };

    fillSelect(el.speechTargetSelect, [
      { value: 'all', label: 'Current + All Active Devices' },
      { value: 'current', label: 'Current Device Only' },
      { value: 'others', label: 'Other Active Devices Only' },
    ]);

    fillSelect(el.wheelSpeechTarget, [
      { value: 'all', label: 'Current + All Active' },
      { value: 'current', label: 'Current Device Only' },
      { value: 'others', label: 'Other Devices Only' },
    ]);

    fillSelect(el.deviceTargetSelect, [
      { value: 'all_others', label: 'All Other Active Devices' },
      { value: 'num:1', label: 'Device 1' },
      { value: 'num:2', label: 'Device 2' },
    ]);

    fillSelect(el.settingsTargetSelect, [
      { value: 'all_others', label: 'All Other Active Devices' },
      { value: 'num:1', label: 'Device 1' },
      { value: 'num:2', label: 'Device 2' },
    ]);
  }

  function renderAdminDevicesUI() {
    const devices = getCombinedDevicesList();
    const myId = getMyDeviceId();

    renderAdminOrbVisibility();
    updateTargetDropdownOptions(devices);

    if (el.adminDevicesList) {
      el.adminDevicesList.innerHTML = devices
        .map((d) => {
          const isSelf = d.deviceId === myId;
          const active = isDeviceActive(d);
          const lockLabel = d.boardLocked ? 'Unlock' : 'Lock';
          const statusStr = !active
            ? 'Offline'
            : d.boardLocked
              ? 'Locked'
              : d.timerRunning
                ? 'Running'
                : 'Paused';
          return `
            <div class="admin-device-row ${isSelf ? 'is-self' : ''}" data-dev-id="${escapeHtml(d.deviceId)}">
              <div class="admin-device-top">
                <span class="admin-device-name tabular-nums">
                  Device ${d.deviceNumber}${isSelf ? ' (This)' : ''}
                </span>
                <span class="admin-device-meta tabular-nums">
                  Q${pad2(d.currentQuestionNumber || 1)} · ${formatMMSS(d.timerRemainingSec || 0)} · ${statusStr}
                </span>
              </div>
              <div class="admin-device-actions">
                <button type="button" class="admin-mini-btn btn-dev-watch" data-dev-id="${escapeHtml(d.deviceId)}">
                  Watch
                </button>
                <button type="button" class="admin-mini-btn btn-dev-set-q" data-dev-id="${escapeHtml(d.deviceId)}">
                  Set Q#
                </button>
                <button
                  type="button"
                  class="admin-mini-btn ${d.boardLocked ? '' : 'admin-mini-danger'} btn-dev-lock"
                  data-dev-id="${escapeHtml(d.deviceId)}"
                  data-locked="${d.boardLocked ? '1' : '0'}"
                >
                  ${lockLabel}
                </button>
                <input
                  type="number"
                  min="1"
                  max="999"
                  value="${d.deviceNumber}"
                  class="admin-devnum-inline dev-num-input tabular-nums"
                  data-dev-id="${escapeHtml(d.deviceId)}"
                  aria-label="Device number for Device ${d.deviceNumber}"
                  title="Change Device Number"
                />
              </div>
            </div>
          `;
        })
        .join('');

      el.adminDevicesList.querySelectorAll('.btn-dev-watch').forEach((btn) => {
        btn.addEventListener('click', () => {
          openWatchViewer(btn.getAttribute('data-dev-id'));
        });
      });
      el.adminDevicesList.querySelectorAll('.btn-dev-set-q').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-dev-id');
          dispatchQuestionToTargets(`id:${id}`, el.adminSetQNum.value);
        });
      });
      el.adminDevicesList.querySelectorAll('.btn-dev-lock').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-dev-id');
          const currentlyLocked = btn.getAttribute('data-locked') === '1';
          dispatchLockToTargets(`id:${id}`, !currentlyLocked);
        });
      });
      el.adminDevicesList.querySelectorAll('.dev-num-input').forEach((inputEl) => {
        inputEl.addEventListener('change', async () => {
          const id = inputEl.getAttribute('data-dev-id');
          const parsed = Math.max(1, Math.min(999, Math.round(Number(inputEl.value) || 1)));
          inputEl.value = String(parsed);
          if (id === myId) {
            await applyLocalDeviceNumber(parsed);
          } else {
            if (window.BioFirebaseSync?.isReady()) {
              await window.BioFirebaseSync.assignDeviceNumber(id, parsed).catch(() => {});
            }
            renderAdminDevicesUI();
          }
        });
      });
    }

    if (!el.smartwatchFloat?.classList.contains('hidden')) {
      renderWatchViewer();
    }
  }

  function openWatchViewer(deviceId) {
    const devices = getCombinedDevicesList();
    const myId = getMyDeviceId();
    const fallback = devices.find((d) => d.deviceId !== myId) || devices[0];
    watchedDeviceId = deviceId || watchedDeviceId || fallback?.deviceId || myId;
    el.smartwatchFloat.classList.remove('hidden');
    clampElementToViewport(el.smartwatchFloat);
    renderWatchViewer();
  }

  function renderWatchViewer() {
    if (!el.smartwatchFloat || el.smartwatchFloat.classList.contains('hidden')) return;
    const devices = getCombinedDevicesList();
    if (devices.length === 0) return;

    let target = devices.find((d) => d.deviceId === watchedDeviceId);
    if (!target) {
      target = devices.find((d) => d.deviceId !== getMyDeviceId()) || devices[0];
      watchedDeviceId = target.deviceId;
    }

    el.watchDevicePills.innerHTML = devices
      .map(
        (d) =>
          `<button type="button" class="watch-pill ${d.deviceId === target.deviceId ? 'active' : ''}" data-dev-id="${escapeHtml(d.deviceId)}">#${d.deviceNumber}</button>`
      )
      .join('');
    el.watchDevicePills.querySelectorAll('.watch-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        watchedDeviceId = btn.getAttribute('data-dev-id');
        renderWatchViewer();
      });
    });

    const active = isDeviceActive(target);
    el.watchLiveDot.classList.toggle('is-offline', !active);
    el.watchDeviceLabel.textContent = `Dev ${target.deviceNumber}`;

    const maxIdx = Math.max(0, dataset.questions.length - 1);
    const qIdx = Math.max(0, Math.min(maxIdx, Number(target.currentQuestionIndex) || 0));
    const total = dataset.questions.length || 50;
    el.watchQBadge.textContent = `Q${pad2(qIdx + 1)}/${total}`;
    el.watchTimerBadge.textContent = formatMMSS(target.timerRemainingSec || 0);
    el.watchStateBadge.textContent = target.boardLocked
      ? 'LOCKED'
      : target.timerRunning
        ? 'LIVE'
        : 'PAUSED';
    el.watchSectionLabel.textContent = target.questionSection || 'Math Test';

    const q = dataset.questions[qIdx];
    if (q) {
      const showAns = target.currentView === 'answers';
      const watchTheme = target.theme || 'light';
      const watchKey = `${q.id}_${showAns ? 1 : 0}_${watchTheme}`;
      if (el.watchSlideImg.dataset.watchKey !== watchKey) {
        el.watchSlideImg.dataset.watchKey = watchKey;
        el.watchSlideImg.src = renderQuestionToImageUrl(q, showAns, watchTheme);
      }
    }

    if (target.boardLocked) {
      el.watchOverlayState.textContent = 'LOCKED';
      el.watchOverlayState.classList.remove('hidden');
    } else if (target.currentView === 'gate') {
      el.watchOverlayState.textContent = 'PASSWORD GATE';
      el.watchOverlayState.classList.remove('hidden');
    } else {
      el.watchOverlayState.classList.add('hidden');
    }

    el.btnWatchLock.textContent = target.boardLocked ? 'Unlock' : 'Lock';
    el.btnWatchLock.classList.toggle('is-locked', Boolean(target.boardLocked));
  }

  function clampElementToViewport(elm) {
    if (!elm || elm.classList.contains('hidden')) return;
    const rect = elm.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    if (elm.style.left) {
      const left = Math.max(8, Math.min(maxLeft, parseFloat(elm.style.left) || 8));
      const top = Math.max(8, Math.min(maxTop, parseFloat(elm.style.top) || 8));
      elm.style.left = `${left}px`;
      elm.style.top = `${top}px`;
    }
  }

  function clampResizableToViewport(elm, minWidth = 220, minHeight = 220) {
    if (!elm || elm.classList.contains('hidden')) return;
    const maxW = Math.max(minWidth, window.innerWidth - 16);
    const maxH = Math.max(minHeight, window.innerHeight - 16);
    if (elm.style.width) {
      const w = Math.max(minWidth, Math.min(maxW, parseFloat(elm.style.width) || maxW));
      elm.style.width = `${w}px`;
    }
    if (elm.style.height) {
      const h = Math.max(minHeight, Math.min(maxH, parseFloat(elm.style.height) || maxH));
      elm.style.height = `${h}px`;
    }
  }

  function updateBoardSafeClearance() {
    const rootStyle = document.documentElement.style;
    const box = el.adminFloatBox;
    if (!box || box.classList.contains('hidden') || box.classList.contains('is-minimized') || window.innerWidth < 760) {
      rootStyle.setProperty('--board-safe-left', '0px');
      rootStyle.setProperty('--board-safe-right', '0px');
      return;
    }

    const rect = box.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      rootStyle.setProperty('--board-safe-left', '0px');
      rootStyle.setProperty('--board-safe-right', '0px');
      return;
    }

    const viewportWrapRect = document.querySelector('.stage-viewport-wrap')?.getBoundingClientRect();
    const overlapsVert = viewportWrapRect
      ? rect.bottom > viewportWrapRect.top + 4 && rect.top < viewportWrapRect.bottom - 4
      : true;

    if (!overlapsVert) {
      rootStyle.setProperty('--board-safe-left', '0px');
      rootStyle.setProperty('--board-safe-right', '0px');
      return;
    }

    const vw = window.innerWidth;
    const distRight = vw - rect.right;
    const distLeft = rect.left;
    const maxSafe = Math.max(0, Math.round(vw * 0.44));

    if (distRight <= 90 && rect.width <= maxSafe) {
      const safeRight = Math.min(maxSafe, Math.max(0, Math.round(vw - rect.left + 8)));
      rootStyle.setProperty('--board-safe-right', `${safeRight}px`);
      rootStyle.setProperty('--board-safe-left', '0px');
    } else if (distLeft <= 90 && rect.width <= maxSafe) {
      const safeLeft = Math.min(maxSafe, Math.max(0, Math.round(rect.right + 8)));
      rootStyle.setProperty('--board-safe-left', `${safeLeft}px`);
      rootStyle.setProperty('--board-safe-right', '0px');
    } else {
      rootStyle.setProperty('--board-safe-left', '0px');
      rootStyle.setProperty('--board-safe-right', '0px');
    }
  }

  function runAutonomousSyncPass(forceBroadcast = false) {
    if (!adminOrbUnlocked || !adminAutoMode || state.boardLocked || isClosingWebsite) return;
    const myId = getMyDeviceId();
    const myNum = getMyDeviceNumber();
    const now = Date.now();
    const targetIdx = state.currentIndex;
    const targetLocked = Boolean(state.boardLocked);
    const desiredKey = `${targetIdx}_${targetLocked ? 1 : 0}`;
    const devices = getCombinedDevicesList();

    for (const dev of devices) {
      if (!dev || dev.deviceId === myId || !isDeviceActive(dev)) continue;
      const isNewDevice = !seenRemoteDeviceIds.has(dev.deviceId);
      seenRemoteDeviceIds.add(dev.deviceId);
      if (!forceBroadcast && !(isNewDevice && myNum === 1)) continue;

      const prev = autoSyncStateMap.get(dev.deviceId);
      if (prev && prev.key === desiredKey && now - prev.at < 4500) continue;

      if (dev.currentQuestionIndex !== targetIdx) {
        autoSyncStateMap.set(dev.deviceId, { key: desiredKey, at: now });
        dispatchQuestionToTargets(`id:${dev.deviceId}`, targetIdx + 1);
      }
      if (Boolean(dev.boardLocked) !== targetLocked) {
        autoSyncStateMap.set(dev.deviceId, { key: desiredKey, at: now });
        dispatchLockToTargets(`id:${dev.deviceId}`, targetLocked);
      }
    }
  }

  function syncAdminHeaderControls() {
    if (el.btnAdminAuto) {
      el.btnAdminAuto.classList.toggle('is-active', adminAutoMode);
      el.btnAdminAuto.setAttribute('aria-pressed', adminAutoMode ? 'true' : 'false');
      el.btnAdminAuto.textContent = adminAutoMode ? 'Auto' : 'Manual';
    }
    if (el.adminFloatBox) {
      el.adminFloatBox.classList.toggle('is-minimized', adminMinimized);
    }
    if (el.btnAdminMinimize) {
      el.btnAdminMinimize.textContent = adminMinimized ? '+' : '−';
      el.btnAdminMinimize.setAttribute('aria-expanded', adminMinimized ? 'false' : 'true');
      el.btnAdminMinimize.title = adminMinimized ? 'Expand Admin Control' : 'Collapse to mini bar';
    }
    renderSyncStatusHud();
    updateBoardSafeClearance();
  }

  function makeElementResizable(elm, options = {}) {
    if (!elm) return;
    const {
      minWidth = 156,
      minHeight = 112,
      centered = false,
      sizeStorageKey = null,
      posStorageKey = null,
      onResize = null,
      onReset = null,
    } = options;

    const applyStoredSize = () => {
      if (!sizeStorageKey) return;
      try {
        const saved = JSON.parse(localStorage.getItem(sizeStorageKey) || 'null');
        if (saved && typeof saved.width === 'number' && typeof saved.height === 'number') {
          const maxW = Math.max(minWidth, window.innerWidth - 16);
          const maxH = Math.max(minHeight, window.innerHeight - 16);
          elm.style.width = `${Math.max(minWidth, Math.min(maxW, saved.width))}px`;
          elm.style.height = `${Math.max(minHeight, Math.min(maxH, saved.height))}px`;
          elm.classList.add('is-user-resized');
        }
      } catch {
        // ignore
      }
    };

    applyStoredSize();

    const dirs = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
    dirs.forEach((dir) => {
      const handle = document.createElement('div');
      handle.className = `resize-handle resize-handle-${dir}`;
      handle.dataset.resizeDir = dir;
      if (dir === 'se') {
        handle.title = 'Drag to resize (double-click to reset size)';
      }

      handle.addEventListener('dblclick', (e) => {
        if (dir !== 'se') return;
        e.stopPropagation();
        elm.style.width = '';
        elm.style.height = '';
        elm.classList.remove('is-user-resized');
        if (sizeStorageKey) {
          try {
            localStorage.removeItem(sizeStorageKey);
          } catch {
            // ignore
          }
        }
        if (!centered) clampElementToViewport(elm);
        onReset?.(elm);
      });

      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        e.stopPropagation();

        const rect = elm.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const origW = rect.width;
        const origH = rect.height;
        const origLeft = rect.left;
        const origTop = rect.top;

        document.body.classList.add('is-admin-resizing');
        elm.classList.add('is-user-resized');
        elm.style.width = `${origW}px`;
        elm.style.height = `${origH}px`;
        if (!centered) {
          elm.style.left = `${origLeft}px`;
          elm.style.top = `${origTop}px`;
          elm.style.right = 'auto';
          elm.style.bottom = 'auto';
        }

        handle.setPointerCapture?.(e.pointerId);

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          const maxViewportW = Math.max(minWidth, window.innerWidth - 16);
          const maxViewportH = Math.max(minHeight, window.innerHeight - 16);

          if (centered) {
            let nextW = origW;
            let nextH = origH;
            if (dir.includes('e')) nextW = origW + dx * 2;
            if (dir.includes('w')) nextW = origW - dx * 2;
            if (dir.includes('s')) nextH = origH + dy * 2;
            if (dir.includes('n')) nextH = origH - dy * 2;
            nextW = Math.max(minWidth, Math.min(maxViewportW, nextW));
            nextH = Math.max(minHeight, Math.min(maxViewportH, nextH));
            elm.style.width = `${Math.round(nextW)}px`;
            elm.style.height = `${Math.round(nextH)}px`;
          } else {
            let nextLeft = origLeft;
            let nextTop = origTop;
            let nextW = origW;
            let nextH = origH;

            if (dir.includes('e')) {
              const maxW = Math.max(minWidth, window.innerWidth - origLeft - 8);
              nextW = Math.max(minWidth, Math.min(maxW, origW + dx));
            }
            if (dir.includes('s')) {
              const maxH = Math.max(minHeight, window.innerHeight - origTop - 8);
              nextH = Math.max(minHeight, Math.min(maxH, origH + dy));
            }
            if (dir.includes('w')) {
              const minDx = 8 - origLeft;
              const maxDx = origW - minWidth;
              const clampedDx = Math.max(minDx, Math.min(maxDx, dx));
              nextLeft = origLeft + clampedDx;
              nextW = origW - clampedDx;
            }
            if (dir.includes('n')) {
              const minDy = 8 - origTop;
              const maxDy = origH - minHeight;
              const clampedDy = Math.max(minDy, Math.min(maxDy, dy));
              nextTop = origTop + clampedDy;
              nextH = origH - clampedDy;
            }

            elm.style.left = `${Math.round(nextLeft)}px`;
            elm.style.top = `${Math.round(nextTop)}px`;
            elm.style.width = `${Math.round(nextW)}px`;
            elm.style.height = `${Math.round(nextH)}px`;
          }
          onResize?.(elm);
        };

        const onEnd = () => {
          document.body.classList.remove('is-admin-resizing');
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onEnd);
          handle.removeEventListener('pointercancel', onEnd);

          if (sizeStorageKey) {
            try {
              localStorage.setItem(
                sizeStorageKey,
                JSON.stringify({
                  width: parseFloat(elm.style.width) || origW,
                  height: parseFloat(elm.style.height) || origH,
                })
              );
            } catch {
              // ignore
            }
          }
          if (!centered && posStorageKey) {
            try {
              localStorage.setItem(
                posStorageKey,
                JSON.stringify({
                  left: parseFloat(elm.style.left) || origLeft,
                  top: parseFloat(elm.style.top) || origTop,
                })
              );
            } catch {
              // ignore
            }
          }
          onResize?.(elm);
        };

        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onEnd);
        handle.addEventListener('pointercancel', onEnd);
      });

      elm.appendChild(handle);
    });
  }

  function positionOverlayNearOrb(overlayEl, alignForDial = false) {
    if (!overlayEl || !el.adminFloatOrb) return;
    const orbRect = el.adminFloatOrb.getBoundingClientRect();
    const ovRect = overlayEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;

    const orbOnLeft = orbRect.left + orbRect.width / 2 < vw / 2;
    if (alignForDial) {
      overlayEl.classList.toggle('is-align-left', orbOnLeft);
    }

    let left = orbOnLeft
      ? orbRect.left
      : orbRect.right - ovRect.width;
    let top = orbRect.top - ovRect.height - 12;
    if (top < margin) {
      top = orbRect.bottom + 12;
    }

    left = Math.max(margin, Math.min(vw - ovRect.width - margin, left));
    top = Math.max(margin, Math.min(vh - ovRect.height - margin, top));

    overlayEl.style.left = `${Math.round(left)}px`;
    overlayEl.style.top = `${Math.round(top)}px`;
    overlayEl.style.right = 'auto';
    overlayEl.style.bottom = 'auto';
  }

  function makeThrowableOrb(elm, storageKey, { onSingleTap, onDoubleTap, onMove } = {}) {
    if (!elm) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
        elm.style.left = `${saved.left}px`;
        elm.style.top = `${saved.top}px`;
        elm.style.right = 'auto';
        elm.style.bottom = 'auto';
      }
    } catch {
      // ignore
    }

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;
    let samples = [];
    let throwRaf = 0;
    let tapTimer = null;

    const stopThrow = () => {
      if (throwRaf) {
        window.cancelAnimationFrame(throwRaf);
        throwRaf = 0;
      }
      elm.classList.remove('is-throwing');
    };

    const persistOrbPos = () => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            left: Math.round(parseFloat(elm.style.left) || 8),
            top: Math.round(parseFloat(elm.style.top) || 8),
          })
        );
      } catch {
        // ignore
      }
    };

    elm.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      stopThrow();
      dragging = true;
      moved = false;
      const rect = elm.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      samples = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
      elm.style.left = `${origLeft}px`;
      elm.style.top = `${origTop}px`;
      elm.style.right = 'auto';
      elm.style.bottom = 'auto';
      elm.classList.add('is-dragging');
      elm.setPointerCapture?.(e.pointerId);
    });

    elm.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 6) {
        if (!moved) {
          moved = true;
          onMove?.();
        }
      }
      const now = performance.now();
      samples.push({ x: e.clientX, y: e.clientY, t: now });
      samples = samples.filter((s) => now - s.t <= 95);

      if (!moved) return;
      const rect = elm.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      elm.style.left = `${Math.max(8, Math.min(maxLeft, origLeft + dx))}px`;
      elm.style.top = `${Math.max(8, Math.min(maxTop, origTop + dy))}px`;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      elm.classList.remove('is-dragging');

      if (!moved) {
        if (tapTimer) {
          window.clearTimeout(tapTimer);
          tapTimer = null;
          onDoubleTap?.();
        } else {
          tapTimer = window.setTimeout(() => {
            tapTimer = null;
            onSingleTap?.();
          }, 260);
        }
        return;
      }

      const now = performance.now();
      const recent = samples.filter((s) => now - s.t <= 85);
      let vx = 0;
      let vy = 0;
      if (recent.length >= 2) {
        const first = recent[0];
        const last = recent[recent.length - 1];
        const dt = Math.max(8, last.t - first.t);
        vx = ((last.x - first.x) / dt) * 16.6;
        vy = ((last.y - first.y) / dt) * 16.6;
        const speed = Math.hypot(vx, vy);
        if (speed > 46) {
          const factor = 46 / speed;
          vx *= factor;
          vy *= factor;
        }
      }

      if (Math.hypot(vx, vy) < 1.8) {
        persistOrbPos();
        return;
      }

      let x = parseFloat(elm.style.left) || 8;
      let y = parseFloat(elm.style.top) || 8;
      const rect = elm.getBoundingClientRect();
      const w = rect.width || 58;
      const h = rect.height || 58;
      elm.classList.add('is-throwing');

      const step = () => {
        const minX = 8;
        const maxX = Math.max(8, window.innerWidth - w - 8);
        const minY = 8;
        const maxY = Math.max(8, window.innerHeight - h - 8);

        x += vx;
        y += vy;

        if (x < minX) {
          x = minX;
          vx = Math.abs(vx) * 0.58;
        } else if (x > maxX) {
          x = maxX;
          vx = -Math.abs(vx) * 0.58;
        }
        if (y < minY) {
          y = minY;
          vy = Math.abs(vy) * 0.58;
        } else if (y > maxY) {
          y = maxY;
          vy = -Math.abs(vy) * 0.58;
        }

        vx *= 0.945;
        vy *= 0.945;

        elm.style.left = `${Math.round(x)}px`;
        elm.style.top = `${Math.round(y)}px`;

        if (Math.hypot(vx, vy) > 0.28) {
          throwRaf = window.requestAnimationFrame(step);
        } else {
          stopThrow();
          persistOrbPos();
        }
      };

      throwRaf = window.requestAnimationFrame(step);
    };

    elm.addEventListener('pointerup', endDrag);
    elm.addEventListener('pointercancel', endDrag);
  }

  function makeFloatingDraggable(elm, handleEl, storageKey, callbacks = {}) {
    if (!elm || !handleEl) return;
    const opts = typeof callbacks === 'function' ? { onTap: callbacks } : callbacks || {};
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
        elm.style.left = `${saved.left}px`;
        elm.style.top = `${saved.top}px`;
        elm.style.right = 'auto';
        elm.style.bottom = 'auto';
      }
    } catch {
      // ignore
    }

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.resize-handle')) return;
      if (e.target.closest('button, input, select')) {
        if (handleEl !== elm) return;
      }
      dragging = true;
      moved = false;
      document.body.classList.add('is-admin-resizing');
      const rect = elm.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      elm.style.left = `${origLeft}px`;
      elm.style.top = `${origTop}px`;
      elm.style.right = 'auto';
      elm.style.bottom = 'auto';
      handleEl.setPointerCapture?.(e.pointerId);
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 6) moved = true;
      if (!moved) return;
      const rect = elm.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const nextLeft = Math.max(8, Math.min(maxLeft, origLeft + dx));
      const nextTop = Math.max(8, Math.min(maxTop, origTop + dy));
      elm.style.left = `${nextLeft}px`;
      elm.style.top = `${nextTop}px`;
      opts.onMove?.(elm);
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('is-admin-resizing');
      if (moved) {
        try {
          localStorage.setItem(
            storageKey,
            JSON.stringify({
              left: parseFloat(elm.style.left) || 8,
              top: parseFloat(elm.style.top) || 8,
            })
          );
        } catch {
          // ignore
        }
        opts.onEnd?.(elm);
      } else if (opts.onTap) {
        opts.onTap();
      }
    };

    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);
  }

  function renderSpeechDrumItems() {
    if (!el.speechDrumList) return;
    el.speechDrumList.innerHTML = STRICT_WHEEL_PHRASES.map(
      (item, idx) =>
        `<button type="button" class="drum-item ${idx === selectedDrumIndex ? 'is-selected' : ''}" data-drum-idx="${idx}" role="option" aria-selected="${idx === selectedDrumIndex ? 'true' : 'false'}">${escapeHtml(item.label)}</button>`
    ).join('');

    el.speechDrumList.querySelectorAll('.drum-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-drum-idx'));
        if (idx === selectedDrumIndex) {
          const item = STRICT_WHEEL_PHRASES[idx];
          if (item) {
            dispatchSpeechCommand(item.speech, el.wheelSpeechTarget?.value || 'all');
          }
        } else {
          selectDrumIndex(idx, true);
        }
      });
    });
  }

  function selectDrumIndex(nextIdx, smooth = true) {
    const clamped = Math.max(0, Math.min(STRICT_WHEEL_PHRASES.length - 1, nextIdx));
    selectedDrumIndex = clamped;
    if (el.speechDrumList) {
      el.speechDrumList.querySelectorAll('.drum-item').forEach((node, idx) => {
        const active = idx === clamped;
        node.classList.toggle('is-selected', active);
        node.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      el.speechDrumList.scrollTo({
        top: clamped * 36,
        behavior: smooth ? 'smooth' : 'auto',
      });
    }
  }

  function openSpeechWheel() {
    el.fabSpeedDial?.classList.add('hidden');
    if (!el.speechWheelPopover) return;
    const wasHidden = el.speechWheelPopover.classList.contains('hidden');
    el.speechWheelPopover.classList.toggle('hidden', !wasHidden);
    if (wasHidden) {
      renderAdminDevicesUI();
      if (el.speechDrumList && el.speechDrumList.childElementCount === 0) {
        renderSpeechDrumItems();
      }
      clampResizableToViewport(el.speechWheelPopover, 170, 180);
      if (!el.speechWheelPopover.style.left) {
        positionOverlayNearOrb(el.speechWheelPopover, false);
      } else {
        clampElementToViewport(el.speechWheelPopover);
      }
      selectDrumIndex(selectedDrumIndex, false);
    }
  }

  function toggleFabSpeedDial() {
    el.speechWheelPopover?.classList.add('hidden');
    if (!el.fabSpeedDial) return;
    const opening = el.fabSpeedDial.classList.contains('hidden');
    el.fabSpeedDial.classList.toggle('hidden', !opening);
    if (opening) {
      positionOverlayNearOrb(el.fabSpeedDial, true);
    }
  }

  function openAdminBoxOnTab(tabName) {
    el.speechWheelPopover?.classList.add('hidden');
    el.fabSpeedDial?.classList.add('hidden');
    adminMinimized = false;
    el.adminFloatBox?.classList.remove('hidden');
    switchAdminTab(tabName || 'speak');
    clampResizableToViewport(el.adminFloatBox, 156, 112);
    clampElementToViewport(el.adminFloatBox);
    renderAdminDevicesUI();
    populateRemoteSettingsForm(settings);
    syncAdminHeaderControls();
  }

  function switchAdminTab(tabName) {
    activeAdminTab = tabName;
    el.tabBtnSpeak.classList.toggle('active', tabName === 'speak');
    el.tabBtnDevices.classList.toggle('active', tabName === 'devices');
    el.tabBtnSettings.classList.toggle('active', tabName === 'settings');

    el.adminTabSpeak.classList.toggle('hidden', tabName !== 'speak');
    el.adminTabDevices.classList.toggle('hidden', tabName !== 'devices');
    el.adminTabSettings.classList.toggle('hidden', tabName !== 'settings');

    if (tabName === 'devices') renderAdminDevicesUI();
    if (tabName === 'settings') populateRemoteSettingsForm(settings);
  }

  function bindAdminFloatingControls() {
    window.speechSynthesis?.addEventListener?.('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    });

    makeThrowableOrb(el.adminFloatOrb, 'bio_orb_pos_v2', {
      onSingleTap: openSpeechWheel,
      onDoubleTap: toggleFabSpeedDial,
      onMove: () => {
        el.speechWheelPopover?.classList.add('hidden');
        el.fabSpeedDial?.classList.add('hidden');
      },
    });

    renderSpeechDrumItems();

    let drumScrollSyncTimer = null;
    el.speechDrumList?.addEventListener('scroll', () => {
      if (drumScrollSyncTimer) window.clearTimeout(drumScrollSyncTimer);
      drumScrollSyncTimer = window.setTimeout(() => {
        const idx = Math.round(el.speechDrumList.scrollTop / 36);
        const clamped = Math.max(0, Math.min(STRICT_WHEEL_PHRASES.length - 1, idx));
        selectedDrumIndex = clamped;
        el.speechDrumList.querySelectorAll('.drum-item').forEach((node, i) => {
          const active = i === clamped;
          node.classList.toggle('is-selected', active);
          node.setAttribute('aria-selected', active ? 'true' : 'false');
        });
      }, 40);
    });

    el.btnDrumPrev?.addEventListener('click', () => selectDrumIndex(selectedDrumIndex - 1, true));
    el.btnDrumNext?.addEventListener('click', () => selectDrumIndex(selectedDrumIndex + 1, true));
    el.btnDrumSpeak?.addEventListener('click', () => {
      const item = STRICT_WHEEL_PHRASES[selectedDrumIndex];
      if (item) {
        dispatchSpeechCommand(item.speech, el.wheelSpeechTarget?.value || 'all');
      }
    });
    el.btnDrumStop?.addEventListener('click', () => {
      window.speechSynthesis?.cancel();
      el.speechToast?.classList.add('hidden');
    });
    el.wheelSpeechForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = el.wheelSpeechInput?.value.trim();
      if (!text) return;
      dispatchSpeechCommand(text, el.wheelSpeechTarget?.value || 'all');
      el.wheelSpeechInput.value = '';
    });
    el.btnWheelClose?.addEventListener('click', () => {
      el.speechWheelPopover?.classList.add('hidden');
    });
    el.btnWheelToDial?.addEventListener('click', () => {
      el.speechWheelPopover?.classList.add('hidden');
      toggleFabSpeedDial();
    });

    document.querySelectorAll('.fab-dial-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-dial-action');
        el.fabSpeedDial?.classList.add('hidden');
        if (action === 'devices') {
          openAdminBoxOnTab('devices');
        } else if (action === 'control-settings') {
          openAdminBoxOnTab('settings');
        } else if (action === 'board-settings') {
          openSettings();
        } else if (action === 'speak-wheel') {
          openSpeechWheel();
        } else if (action === 'watch') {
          openWatchViewer();
        }
      });
    });

    document.addEventListener('pointerdown', (e) => {
      const t = e.target;
      if (
        !t.closest('#admin-float-orb') &&
        !t.closest('#speech-wheel-popover') &&
        !t.closest('#fab-speed-dial')
      ) {
        el.speechWheelPopover?.classList.add('hidden');
        el.fabSpeedDial?.classList.add('hidden');
      }
    });

    makeFloatingDraggable(el.adminFloatBox, el.adminBoxDragHandle, 'bio_admin_box_pos_v2', {
      onMove: updateBoardSafeClearance,
      onEnd: updateBoardSafeClearance,
    });
    makeFloatingDraggable(el.speechWheelPopover, el.wheelDragHandle, 'math_wheel_pos_v1');
    makeFloatingDraggable(el.smartwatchFloat, el.watchDragHandle, 'bio_watch_pos_v2');

    makeElementResizable(el.settingsCard, {
      minWidth: 220,
      minHeight: 220,
      centered: true,
      sizeStorageKey: 'math_settings_size_v1',
    });

    makeElementResizable(el.adminFloatBox, {
      minWidth: 156,
      minHeight: 112,
      centered: false,
      sizeStorageKey: 'math_admin_box_size_v2',
      posStorageKey: 'bio_admin_box_pos_v2',
      onResize: updateBoardSafeClearance,
      onReset: updateBoardSafeClearance,
    });

    makeElementResizable(el.speechWheelPopover, {
      minWidth: 170,
      minHeight: 180,
      centered: false,
      sizeStorageKey: 'math_wheel_size_v1',
      posStorageKey: 'math_wheel_pos_v1',
    });

    makeElementResizable(el.smartwatchFloat, {
      minWidth: 164,
      minHeight: 200,
      centered: false,
      sizeStorageKey: 'math_watch_size_v1',
      posStorageKey: 'bio_watch_pos_v2',
    });

    window.addEventListener('resize', () => {
      clampElementToViewport(el.adminFloatOrb);
      if (!el.speechWheelPopover?.classList.contains('hidden')) {
        clampResizableToViewport(el.speechWheelPopover, 170, 180);
        clampElementToViewport(el.speechWheelPopover);
      }
      if (!el.fabSpeedDial?.classList.contains('hidden')) {
        positionOverlayNearOrb(el.fabSpeedDial, true);
      }
      clampResizableToViewport(el.adminFloatBox, 156, 112);
      clampElementToViewport(el.adminFloatBox);
      clampResizableToViewport(el.smartwatchFloat, 164, 200);
      clampElementToViewport(el.smartwatchFloat);
      if (!el.settingsModal?.classList.contains('hidden')) {
        clampResizableToViewport(el.settingsCard, 220, 220);
      }
      updateBoardSafeClearance();
    });

    el.btnAdminAuto?.addEventListener('click', () => {
      adminAutoMode = !adminAutoMode;
      try {
        localStorage.setItem('math_admin_auto_v1', adminAutoMode ? '1' : '0');
      } catch {
        // ignore
      }
      syncAdminHeaderControls();
      if (adminAutoMode) {
        runAutonomousSyncPass(true);
        showSpeechToast('Autonomous Admin Sync ON');
      } else {
        showSpeechToast('Manual Admin Mode');
      }
    });

    el.btnAdminMinimize?.addEventListener('click', () => {
      adminMinimized = !adminMinimized;
      syncAdminHeaderControls();
      clampElementToViewport(el.adminFloatBox);
    });

    el.btnAdminCloseBox?.addEventListener('click', () => {
      el.adminFloatBox.classList.add('hidden');
      updateBoardSafeClearance();
    });

    el.btnAdminToggleWatch?.addEventListener('click', () => {
      if (el.smartwatchFloat.classList.contains('hidden')) {
        openWatchViewer();
      } else {
        el.smartwatchFloat.classList.add('hidden');
      }
    });

    el.btnCloseWatch?.addEventListener('click', () => {
      el.smartwatchFloat.classList.add('hidden');
    });

    syncAdminHeaderControls();

    el.btnSyncPopClose?.addEventListener('click', () => {
      el.syncPopover?.classList.add('hidden');
    });

    el.syncPopForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await applyLocalDeviceNumber(el.syncPopDevnum.value);
      el.syncPopover?.classList.add('hidden');
    });

    document.querySelectorAll('.sync-quick-num').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const num = Number(btn.getAttribute('data-num'));
        el.syncPopDevnum.value = String(num);
        await applyLocalDeviceNumber(num);
        el.syncPopover?.classList.add('hidden');
      });
    });

    el.btnSyncReconnect?.addEventListener('click', async () => {
      const fb = window.BioFirebaseSync;
      if (!fb) return;
      syncConnectionStatus = 'connecting';
      renderSyncStatusHud();
      await fb.startSync().catch(() => {});
      renderSyncStatusHud();
      renderAdminDevicesUI();
    });

    el.btnAdminClearDb?.addEventListener('click', async () => {
      const btn = el.btnAdminClearDb;
      if (!btn) return;
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.textContent = 'Confirm Wipe?';
        if (clearDbConfirmTimer) window.clearTimeout(clearDbConfirmTimer);
        clearDbConfirmTimer = window.setTimeout(() => {
          btn.dataset.armed = '0';
          btn.textContent = 'Clear DB';
        }, 4000);
        return;
      }
      if (clearDbConfirmTimer) window.clearTimeout(clearDbConfirmTimer);
      btn.dataset.armed = '0';
      btn.disabled = true;
      btn.textContent = 'Clearing...';
      try {
        localTabDevicesMap.clear();
        remoteDevicesList = [];
        const count = (await window.BioFirebaseSync?.clearAllDevices()) || 0;
        showSpeechToast(`Cleared ${count} device record(s)`);
      } catch {
        showSpeechToast('Could not clear cloud database');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Clear DB';
        renderAdminDevicesUI();
      }
    });

    el.tabBtnSpeak?.addEventListener('click', () => switchAdminTab('speak'));
    el.tabBtnDevices?.addEventListener('click', () => switchAdminTab('devices'));
    el.tabBtnSettings?.addEventListener('click', () => switchAdminTab('settings'));

    // Web Speech Presets + Dynamic Input
    document.querySelectorAll('.speech-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phrase = btn.getAttribute('data-speech');
        dispatchSpeechCommand(phrase, el.speechTargetSelect.value);
      });
    });

    el.adminSpeechForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = el.adminSpeechInput.value.trim();
      if (!text) return;
      dispatchSpeechCommand(text, el.speechTargetSelect.value);
      el.adminSpeechInput.value = '';
    });

    el.btnStopSpeech?.addEventListener('click', () => {
      window.speechSynthesis?.cancel();
      el.speechToast?.classList.add('hidden');
    });

    // Devices & Question Regulation
    el.btnAdminSetQ?.addEventListener('click', () => {
      dispatchQuestionToTargets(el.deviceTargetSelect.value, el.adminSetQNum.value);
    });
    el.btnAdminSetD1?.addEventListener('click', () => {
      dispatchQuestionToTargets('num:1', el.adminSetQNum.value);
    });
    el.btnAdminSetD2?.addEventListener('click', () => {
      dispatchQuestionToTargets('num:2', el.adminSetQNum.value);
    });
    el.btnAdminLockTarget?.addEventListener('click', () => {
      dispatchLockToTargets(el.deviceTargetSelect.value, true);
    });
    el.btnAdminUnlockTarget?.addEventListener('click', () => {
      dispatchLockToTargets(el.deviceTargetSelect.value, false);
    });
    el.btnAdminLockOthers?.addEventListener('click', () => {
      dispatchLockToTargets('all_others', true);
    });
    el.btnAdminUnlockOthers?.addEventListener('click', () => {
      dispatchLockToTargets('all_others', false);
    });

    // Remote Settings
    el.btnLoadRemoteSettings?.addEventListener('click', () => {
      const targets = resolveTargetDevices(el.settingsTargetSelect.value);
      if (targets.length > 0 && targets[0].settingsSnapshot) {
        populateRemoteSettingsForm(targets[0].settingsSnapshot);
      } else {
        populateRemoteSettingsForm(settings);
      }
    });
    el.btnApplyRemoteSettings?.addEventListener('click', () => {
      dispatchSettingsToTargets(el.settingsTargetSelect.value);
    });
    el.btnApplyRemoteAll?.addEventListener('click', () => {
      dispatchSettingsToTargets('all_others');
    });

    // Smartwatch Quick Controls
    el.btnWatchPrev?.addEventListener('click', () => {
      const dev = getCombinedDevicesList().find((d) => d.deviceId === watchedDeviceId);
      if (!dev) return;
      const prevQ = Math.max(1, (dev.currentQuestionNumber || 1) - 1);
      dispatchQuestionToTargets(`id:${dev.deviceId}`, prevQ);
    });
    el.btnWatchNext?.addEventListener('click', () => {
      const dev = getCombinedDevicesList().find((d) => d.deviceId === watchedDeviceId);
      if (!dev) return;
      const nextQ = Math.min(dataset.questions.length || 50, (dev.currentQuestionNumber || 1) + 1);
      dispatchQuestionToTargets(`id:${dev.deviceId}`, nextQ);
    });
    el.btnWatchLock?.addEventListener('click', () => {
      const dev = getCombinedDevicesList().find((d) => d.deviceId === watchedDeviceId);
      if (!dev) return;
      dispatchLockToTargets(`id:${dev.deviceId}`, !dev.boardLocked);
    });
    el.btnWatchSyncMe?.addEventListener('click', () => {
      const dev = getCombinedDevicesList().find((d) => d.deviceId === watchedDeviceId);
      if (!dev) return;
      dispatchQuestionToTargets(`id:${dev.deviceId}`, state.currentIndex + 1);
    });
  }

  function initMultiDeviceSync() {
    if ('BroadcastChannel' in window) {
      localBroadcastChannel = new BroadcastChannel('bio_smartboard_sync_v1');
      localBroadcastChannel.addEventListener('message', (event) => {
        const msg = event.data;
        if (!msg || msg.senderId === getMyDeviceId()) return;
        if (msg.type === 'presence' && msg.device) {
          localTabDevicesMap.set(msg.device.deviceId, msg.device);
          renderAdminDevicesUI();
        } else if (msg.type === 'command') {
          if (msg.targetId === getMyDeviceId() || msg.targetId === 'all') {
            applyIncomingRemoteCommand(msg.command);
          }
        }
      });
    }

    const fb = window.BioFirebaseSync;
    if (fb) {
      fb.startSync({
        getSnapshot: getCurrentDeviceSnapshot,
        onRemoteCommand: applyIncomingRemoteCommand,
        onDevicesList: (list) => {
          remoteDevicesList = list;
          renderAdminDevicesUI();
          runAutonomousSyncPass(false);
        },
        onSelfNumberChanged: () => {
          renderSyncStatusHud();
          renderAdminDevicesUI();
        },
        onSyncStatus: (status) => {
          syncConnectionStatus = status;
          renderSyncStatusHud();
        },
      }).catch(() => {
        syncConnectionStatus = 'offline';
        renderSyncStatusHud();
      });
    }

    const handleWebsiteCloseCleanup = () => {
      if (isClosingWebsite) return;
      isClosingWebsite = true;
      localTabDevicesMap.clear();
      remoteDevicesList = [];
      broadcastLocalMessage({
        type: 'presence',
        device: { ...getCurrentDeviceSnapshot(), status: 'offline' },
      });
      window.BioFirebaseSync?.clearDatabaseOnClose?.();
    };

    window.addEventListener('pagehide', handleWebsiteCloseCleanup);
    window.addEventListener('beforeunload', handleWebsiteCloseCleanup);
    window.addEventListener('unload', handleWebsiteCloseCleanup);
    window.addEventListener('pageshow', (event) => {
      if (event.persisted || isClosingWebsite) {
        isClosingWebsite = false;
        window.BioFirebaseSync?.resetCloseState?.();
        window.BioFirebaseSync?.startSync?.().catch(() => {});
        publishLiveDeviceState(true);
      }
    });

    publishLiveDeviceState(true);
  }

  const origRenderAll = renderAll;
  renderAll = function () {
    origRenderAll();
    publishLiveDeviceState();
    if (!el.smartwatchFloat?.classList.contains('hidden')) {
      renderWatchViewer();
    }
  };

  async function init() {
    registerServiceWorker();
    bindEvents();
    applyTheme();
    applyStageZoom();
    applyAnsZoom();
    applyPreviewZoom();

    await syncAndCacheFiles(false);
    ensureCurrentTimerInitialized();
    renderAll();
    initMultiDeviceSync();

    if (document.fonts && document.fonts.ready) {
      Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 1200)),
      ])
        .then(() => {
          if (!fontsLoaded) {
            fontsLoaded = true;
            renderedImageCache.clear();
            renderStageVisibility();
          }
        })
        .catch(() => {});
    }

    window.setInterval(tickEverySecond, 1000);
  }

  init();
})();

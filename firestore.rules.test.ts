// Phase 0 Security Rules Test Specification (Dirty Dozen Verification)
// Documents and validates the 12 adversarial payloads against firestore.rules invariants.

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  expected: 'PERMISSION_DENIED';
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unmatched Collection Access',
    collectionPath: 'secret/doc_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { flag: true },
  },
  {
    id: 2,
    name: 'Unverified Email Admin Spoof',
    collectionPath: 'admins',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'spoof_uid', email: 'vishal@appmakers.work.gd', email_verified: false },
  },
  {
    id: 3,
    name: 'Self-Admin Escalation',
    collectionPath: 'admins/student_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { uid: 'student_1', email: 's1@example.com', grantedBy: 'student_1' },
  },
  {
    id: 4,
    name: 'Shadow Ghost Field on Create',
    collectionPath: 'devices/dev_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { deviceId: 'dev_1', ownerId: 'dev_1', isAdmin: true },
  },
  {
    id: 5,
    name: 'Pre-Loaded Remote Lock on Create',
    collectionPath: 'devices/dev_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { deviceId: 'dev_1', ownerId: 'dev_1', remoteLocked: true, remoteSpeechSeq: 1 },
  },
  {
    id: 6,
    name: 'Immutable Owner Mutation',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { ownerId: 'attacker_owner' },
  },
  {
    id: 7,
    name: 'Immutable DeviceId Mutation',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { deviceId: 'dev_999' },
  },
  {
    id: 8,
    name: 'Path ID Poisoning',
    collectionPath: 'devices/bad$id',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { deviceId: 'bad$id', ownerId: 'bad$id' },
  },
  {
    id: 9,
    name: 'Value Poisoning / Oversized Speech',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { remoteSpeechText: 'x'.repeat(301), currentQuestionIndex: 999 },
  },
  {
    id: 10,
    name: 'Invalid Settings Enum / Out of Bounds',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { remoteSettings: { timerMode: 'hacked', standardDurationMin: 999 } },
  },
  {
    id: 11,
    name: 'Mixed Action Boundary Violation',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { remoteSpeechText: 'hi', timerRemainingSec: 50, boardLocked: true },
  },
  {
    id: 12,
    name: 'Timestamp Forgery',
    collectionPath: 'devices/dev_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: { updatedAt: '2020-01-01T00:00:00Z' },
  },
];

# Security Specification — Classroom Smart Board Firebase Rules

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths are denied read and write access (`match /{document=**} { allow read, write: if false; }`).
2. **No Google Sign-In Barrier on `/devices/{deviceId}`**: Per classroom deployment requirements, devices connect directly via the Firebase project API without requiring end-user Google Sign-In. Access to `/devices/{deviceId}` is strictly gated by document ID pattern validation, full schema enforcement (`isValidClassroomDevice`), field immutability, action-scoped `affectedKeys().hasOnly(...)`, and server-timestamp enforcement (`request.time`).
3. **Strict Admin Isolation on `/admins/{userId}`**: The `/admins` collection remains restricted strictly to verified Firebase Auth admins (`email_verified == true`).
4. **Immutable Device Identity**: `deviceId`, `ownerId`, and `createdAt` cannot be altered after creation.
5. **Action-Scoped Updates**: Every update to `/devices/{deviceId}` must pass `isValidClassroomDevice(incoming())` and match either the device telemetry action or the remote command action (`affectedKeys().hasOnly(...)`).
6. **Payload & Temporal Bounds**: Every string enforces `.size()` limits, every integer/number enforces valid range bounds, shadow/ghost fields are rejected via `keys().hasOnly(...)`, and `createdAt`/`updatedAt`/`lastSeenAt` enforce `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unmatched Collection Access**: Reading or writing `/secret/doc` -> `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: Auth email equals `vishal@appmakers.work.gd` with `email_verified: false` listing `/admins` -> `PERMISSION_DENIED`.
3. **Self-Admin Escalation**: Unauthenticated or non-admin user writes `/admins/user_1` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field on Create**: Creating `/devices/dev_1` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Pre-Loaded Remote Lock on Create**: Creating `/devices/dev_1` with `remoteLocked: true` or `remoteSpeechSeq: 1` -> `PERMISSION_DENIED`.
6. **Immutable Owner Mutation**: Updating `ownerId` or `createdAt` on `/devices/dev_1` -> `PERMISSION_DENIED`.
7. **Immutable DeviceId Mutation**: Updating `deviceId` on `/devices/dev_1` -> `PERMISSION_DENIED`.
8. **Path ID Poisoning**: Document ID with >64 chars or invalid symbols (`/devices/bad$id`) -> `PERMISSION_DENIED`.
9. **Value Poisoning / Oversized Speech**: `remoteSpeechText` exceeding 300 characters or `currentQuestionIndex: 999` -> `PERMISSION_DENIED`.
10. **Invalid Enum / Settings Injection**: `timerMode: "hacked"` or `standardDurationMin: 999` -> `PERMISSION_DENIED`.
11. **Mixed Action Update**: Mutating `remoteSpeechText` and `timerRemainingSec` together outside action boundaries -> `PERMISSION_DENIED`.
12. **Timestamp Forgery**: Client sends backdated `updatedAt` != `request.time` -> `PERMISSION_DENIED`.

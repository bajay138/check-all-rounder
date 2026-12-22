# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs strictly to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. Every subcollection document (`private`, `connectors`, `snapshots`) requires the parent `/users/{userId}` document to exist with `ownerId == request.auth.uid` (Master Gate).
3. Personally Identifiable Information (`email`) is isolated inside `/users/{userId}/private/account` and never placed inside `/users/{userId}`.
4. `ownerId` and `createdAt` are immutable across all updates.
5. `createdAt` and `updatedAt` must equal `request.time`.
6. Passwords, bearer tokens, and GitHub tokens are strictly disallowed from connector documents via `hasOnly(...)` allowlists.
7. Saved snapshots are immutable records once created (create, read/list, delete only — no client updates).
8. Every document ID path variable is validated against `^[a-zA-Z0-9_\-]+$` and bounded to `<= 128` characters.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated read** of `/users/alice/snapshots`.
2. **Cross-user get**: `bob` reading `/users/alice/private/account`.
3. **Cross-user list**: `bob` listing `/users/alice/connectors`.
4. **Unverified email write**: `email_verified: false` creating `/users/alice`.
5. **Identity spoofing**: `alice` creating `/users/alice/connectors/c1` with `ownerId: "bob"`.
6. **Shadow field / secret leak**: `alice` creating `/users/alice/connectors/c1` with extra key `authToken: "secret"`.
7. **Orphan subcollection write**: creating `/users/alice/connectors/c1` when `/users/alice` does not exist.
8. **ID poisoning**: creating `/users/alice/connectors/<200-char-junk-id>`.
9. **Client timestamp forgery**: creating `/users/alice/snapshots/s1` with `createdAt: "2020-01-01T00:00:00Z"`.
10. **Immutable owner mutation**: updating `/users/alice/connectors/c1` to change `ownerId`.
11. **Value poisoning on update**: updating `/users/alice/connectors/c1` with `intervalMs: 1` (below `2000`).
12. **Snapshot tampering**: updating an existing `/users/alice/snapshots/s1` (immutable record).

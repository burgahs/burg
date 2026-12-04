# BURG Security Rules Specification (Phase 0 & Red Team Audit)

## 1. Data Invariants & Access Boundaries
- **User Isolation (`/users/{userId}`)**: Authenticated users must have `request.auth.token.email_verified == true` and `request.auth.uid == userId`. Root `list` queries are disabled (`false`) to prevent account enumeration.
- **PII Isolation (`/users/{userId}/private/info`)**: Email addresses are isolated in a split subcollection readable and writable strictly by `isOwner(userId)` when `userRootExists(userId)` is true. Listing is disabled.
- **Per-Profile Isolation (`/users/{userId}/viewerProfiles/{profileId}/...`)**: Progress, watchlist, and watched history require `isOwner(userId)`, `userRootExists(userId)`, and `viewerProfileExists(userId, profileId)` on single-doc operations, and enforce `existing().uid == request.auth.uid` on `list`.
- **Ownership & Admin Lock (`/developerConfig/{configId}` & `/publicConfig/{configId}`)**: Exclusive write access (`create`, `update`, `delete`) and exclusive `developerConfig` read/list access are locked strictly to verified `mshabir3738@gmail.com` (`request.auth.token.email_verified == true && request.auth.token.email.lower() == 'mshabir3738@gmail.com'`). No client-supplied field (`isAdmin`, `role`, `adminEmail`) can grant privilege.
- **Public Read Config (`/publicConfig/{configId}`)**: Unauthenticated or signed-in clients may `get` only `configId in ['ads', 'donation']`, never `list` or mutate.

## 2. "Dirty Dozen" Adversarial Payloads & Vectors
1. **Unverified Admin Email Spoof**: Token `{ email: 'mshabir3738@gmail.com', email_verified: false }` writing `/developerConfig/admin` -> **DENIED** (`isDeveloperAdmin()` requires `email_verified == true`).
2. **Published User Admin Takeover**: Signed-in verified user (`other@gmail.com`) writing `/developerConfig/admin` or `/publicConfig/ads` -> **DENIED** (`isDeveloperAdmin()` fails).
3. **Privilege Escalation via Shadow Field**: Verified user creates `/users/{uid}` with extra field `{ role: 'admin', isAdmin: true }` -> **DENIED** (`hasOnly` rejects unknown keys).
4. **PII Cross-User Read**: Signed-in user `uidA` tries `get(/users/{uidB}/private/info)` -> **DENIED** (`isOwner(uidB)` fails).
5. **User Account Enumeration**: Signed-in user tries `list(/users)` -> **DENIED** (`allow list: if false`).
6. **Legacy Admin Email Attempt**: Token `{ email: 'zaifiuchiha@gmail.com', email_verified: true }` writing `/publicConfig/donation` -> **DENIED** (`email.lower() == 'mshabir3738@gmail.com'` fails).
7. **ID Poisoning**: Creating watchlist doc with invalid 1.5KB or symbol-laden ID -> **DENIED** (`isValidId` max 128 chars, alphanumeric/`_`/`-`).
8. **Client Timestamp Forgery**: Creating `/users/{uid}/progress/{titleId}` with backdated `updatedAt` != `request.time` -> **DENIED**.
9. **Immutable Field Mutation**: Updating `/users/{uid}/viewerProfiles/{pid}` while mutating `uid` or `profileId` -> **DENIED**.
10. **Ghost Collection Write**: Writing to arbitrary top-level `/admins/{uid}` or `/secrets/{id}` -> **DENIED** (Global Default-Deny catch-all).
11. **Oversized Avatar DoS**: Creating viewerProfile with >45KB avatar payload -> **DENIED** (`avatar.size() <= 45000`).
12. **Public Config Listing**: Calling `list(/publicConfig)` -> **DENIED** (`allow list: if false`).

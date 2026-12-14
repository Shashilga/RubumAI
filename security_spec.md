# Rubum AI Firestore Security Specification

## 1. Data Invariants
1. **Private PII Isolation**: A `UserProfile` document at `/users/{userId}` contains `email` and `displayName` and is readable/writable strictly by the authenticated, email-verified user whose `request.auth.uid == userId`. Listing `/users` is strictly denied.
2. **Ownership & Relational Sync**: A `BriefingRecord` at `/users/{userId}/briefings/{briefingId}` may only exist if the parent `/users/{userId}` document exists, and `ownerId` must equal both `{userId}` and `request.auth.uid`.
3. **Immutable Audit Fields**: `uid`, `ownerId`, and `createdAt` cannot be modified after creation. `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
4. **Strict Schema & Bounds**: Unknown shadow fields are rejected via `keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update. All strings and `chapters` arrays are strictly bounded (`chapters.size() <= 20`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/briefings/b1` -> `PERMISSION_DENIED`.
2. **Blanket User List**: Any authenticated user attempts `list` on `/users` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: User A with `email_verified: false` attempts `create` on `/users/userA` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection (User)**: User A includes `{ isAdmin: true }` when creating `/users/userA` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection (Briefing)**: User A includes `{ role: "admin" }` when updating `/users/userA/briefings/b1` -> `PERMISSION_DENIED`.
6. **Owner Spoofing**: User A attempts `create` on `/users/userA/briefings/b1` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
7. **Orphaned Briefing Write**: User A attempts `create` on `/users/userA/briefings/b1` before `/users/userA` exists -> `PERMISSION_DENIED`.
8. **ID Poisoning**: User A attempts `create` with `briefingId` of 200 characters or containing `/` / `$` -> `PERMISSION_DENIED`.
9. **Client Timestamp Tampering**: User A creates a briefing with a backdated `createdAt` instead of server `request.time` -> `PERMISSION_DENIED`.
10. **Immutable Field Overwrite**: User A updates `/users/userA/briefings/b1` trying to mutate `createdAt` or `ownerId` -> `PERMISSION_DENIED`.
11. **Array Exhaustion / Denial of Wallet**: User A writes 25 items in `chapters` or a 10KB `title` -> `PERMISSION_DENIED`.
12. **Unscoped Query Scraping**: User B attempts `list` on `/users/userA/briefings` without matching `ownerId == request.auth.uid` -> `PERMISSION_DENIED`.

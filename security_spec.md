# Phase 0: Payload-First Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Default Deny**: Any unmatched path or unauthenticated request is unconditionally rejected.
2. **Verified Identity**: All writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **PII Isolation**: User email and phone reside exclusively under `/users/{userId}/private/info`, accessible only to `{userId}` or the verified GM admin (`waledsamra@gmail.com` with `email_verified == true` or document in `/admins/{uid}`).
4. **Master Gate Relational Sync**: Subcollection resources under `/workspaces/{workspaceId}/...` require an active membership record in `/workspaces/{workspaceId}/members/{request.auth.uid}` (or GM admin). Revoking membership immediately denies all subcollection access.
5. **No Self-Role Escalation**: Non-admin users cannot create or modify `/admins/{uid}` or `/workspaces/{workspaceId}/members/{memberId}`.
6. **Terminal State Locking**: Archived workspaces (`status == 'archived'`) cannot be modified by non-admins.
7. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and is immutable thereafter; `updatedAt` must equal `request.time` on every write.
8. **Path Variable & Volumetric Hardening**: All single-document operations enforce `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and strict `.size()` bounds on every string.
9. **Secure List Queries**: No blanket `allow list: if isSignedIn();`. List queries validate `resource.data` ownership/recipient fields directly.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Reading `/users/u1/private/info` with `auth: null` → `PERMISSION_DENIED`.
2. **Email Spoofing (Unverified Admin Email)**: Claiming `email: "waledsamra@gmail.com"` with `email_verified: false` → `PERMISSION_DENIED`.
3. **Cross-User PII Blanket Read**: Authenticated non-admin `uid: "attacker"` reading `/users/victim/private/info` → `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Creating `/userPreferences/u1` with an extra ghost field `{ ownerId: "u1", language: "ar", timezone: "Africa/Cairo", isAdmin: true, updatedAt: serverTimestamp }` → `PERMISSION_DENIED`.
5. **Identity Spoofing on Create**: User `u1` creating `/userPreferences/u1` with `ownerId: "u2"` → `PERMISSION_DENIED`.
6. **Privilege Escalation (Member Self-Grant)**: Non-admin creating `/workspaces/main/members/attacker` with `role: "gm_admin"` → `PERMISSION_DENIED`.
7. **Resource Poisoning via Oversized ID**: Writing `/userPreferences/<200-char-id>` → `PERMISSION_DENIED`.
8. **Value Poisoning on Whitelisted Key**: Updating `/userPreferences/u1` with `language: "invalid_lang"` or 5KB string → `PERMISSION_DENIED`.
9. **Client-Forged Timestamp**: Creating `/users/u1` with `createdAt` in the past instead of `request.time` → `PERMISSION_DENIED`.
10. **Immortal Field Tampering**: Updating `/users/u1` and modifying `createdAt` or `uid` → `PERMISSION_DENIED`.
11. **Terminal State Violation**: Updating `/workspaces/main` after `status == 'archived'` as non-admin → `PERMISSION_DENIED`.
12. **Blanket Query Scraping**: Non-admin listing `/workspaces/main/notifications` without scoping to `recipientUid == request.auth.uid` → `PERMISSION_DENIED`.

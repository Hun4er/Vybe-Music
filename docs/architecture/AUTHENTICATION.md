# Phase 2 authentication backend

Implemented end-to-end: registration, login, account reads, password changes, refresh rotation, current/all-session logout. React forms, route guards, in-memory Zustand identity and single-flight Axios recovery are wired and tested. Protected pages wait for initialization; safe internal destinations are retained through login. API requests retry at most once, and failed login/registration never trigger refresh loops.

Passwords accept 12–128 characters (no forced composition rules); registration requires matching confirmation. Argon2id uses 19 MiB, two iterations and one lane, following [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Login uses a generic error and performs comparable hashing for missing accounts. Duplicate registration returns a generic 409; its status can still reveal an existing address, so enumeration resistance is not absolute.

Access tokens use HS256 only, configured issuer/audience and 5/10/15-minute lifetime (default 15). Claims contain user subject and family identifier, not email or password. Verification checks active account state. Access tokens are stateless with respect to refresh revocation: logout/password change does not invalidate already-issued tokens before their expiry. Do not promise immediate global access-token invalidation.

Refresh tokens contain random 192-bit family identity, random 256-bit token material and a domain-separated SHA-256 HMAC. They are opaque to clients, not JWTs. Only SHA-256 token hashes enter MongoDB. One atomic compare-and-swap replaces the family hash. Any authentic old token revokes its family. A forged family/token fails MAC verification without revoking someone else's session. Rotation retains the original expiration (maximum seven days); activity cannot extend it indefinitely.

Concurrent requests using one refresh token fail closed: one can succeed and the other revokes the family. The frontend must use single-flight refresh; separate browser tabs may still require reauthentication. There is no grace period that silently accepts replayed tokens. Logout revokes the cookie's family; logout-all revokes all user families. Password change checks the current password and revokes other families, keeping the requesting access token's family.

## Cookie and CSRF protocol

Same-site frontend/API deployment is required. The refresh cookie is HTTP-only, SameSite=Strict, path=/api/v1/auth and Secure in production, with no Domain attribute. Production name is __Secure-vybe_refresh. Do not mix localhost and 127.0.0.1 between browser and API. Cross-site deployment requires a reviewed cookie/CSRF configuration, not simply enabling SameSite=None.

1. GET /api/v1/auth/csrf returns a signed random token and sets a matching HTTP-only cookie (production __Host-vybe_csrf, path=/, Secure). It also returns hasRefreshCookie, a presence flag only, so public guests need not cause an expected 401 on every load. Presence is not proof of validity; restoration still verifies the token through refresh.
2. Cookie-based POST endpoints require exact configured Origin and matching X-CSRF-Token header and cookie, with signature verification.
3. JSON responses containing credentials use Cache-Control: no-store. CORS allows credentials only for configured CLIENT_URL.
4. Bearer-only resource mutations require Authorization and do not authenticate through cookies.

The CSRF token is not an authentication credential. A frontend keeps it and the access token in memory; refresh cookies cannot be read by JavaScript. Registration/login set the refresh cookie; refresh rotates it; logout clears it with matching options. Refresh failure also clears it.

## Setup

Run `node scripts/configure-auth.js` after copying server/.env.example to server/.env. It generates 48 random bytes encoded as hex into the ignored file without printing them, preserving other credentials. Existing nonempty secrets are preserved. Secret validation requires at least 64 hexadecimal characters. Production requires MongoDB and JWT configuration; credential-free development may still render Phase 1 but account routes are unavailable without a secret.

No email verification is claimed. Password recovery, email changes, account deletion, social login and device fingerprinting are not implemented. Secrets must never enter VITE_ variables, Git, screenshots or logs.

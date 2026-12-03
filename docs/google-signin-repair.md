# Sign-In Session Storage Repair

Published December 2, 2026. Hostinger reported the repaired release Completed/Current at `2026-12-02 20:50:58` in its dashboard; the app-specific restart completed afterward.

## Failure

The preceding session-persistence update called `FileHandle.sync()` after writing encrypted records. That operation works in the local Node 24.17.0 permission model but fails with `ERR_ACCESS_DENIED: fsync API is disabled when Permission Model is enabled` under Node 24.22.3. The isolated regression test reproduced this exact failure before the repair. The sign-in route then returned its generic required-service error instead of completing the session exchange. This is an application compatibility regression, not evidence that Google authentication itself failed.

Node documents the descriptor-only operation restriction at https://nodejs.org/download/release/v24.22.3/docs/api/permissions.html#file-system-permissions.

## Repair

The session vault now opens its unique temporary file with path-checked `O_SYNC | O_EXCL | O_CREAT | O_WRONLY` and owner-only permissions. It awaits the encrypted write and close, then atomically renames the file. It no longer calls the prohibited descriptor-only flush. Failed writes remove only their own unpublished temporary file and propagate the error. No alternate storage path or plaintext substitute exists.

Account initialization now writes the validated, pruned encrypted session state before the app can open its private listener. An unusable session store therefore prevents readiness rather than failing first during a user's sign-in.

The 35-minute inactivity window, Firebase signed-token verification and renewal, account binding, revocation checks, maximum sessions, existing filesystem grants, CPU/memory limits and inference quotas remain unchanged. The repair requires no environment, key, permission, billing or Firestore rule change.

## Verification

All 205 tests pass on both Node 24.17.0 and Node 24.22.3. The new isolated permission-model regression exercises encrypted save/load, initial account exchange, startup validation, process restart, activity renewal and explicit logout, while proving that writes outside the approved directory and child/worker access remain denied.

After publication and restart, live account-configuration/session checks, anonymous workspace/gallery/activity/AI denial, private-file blocking and direct-backend blocking all passed. The live frontend hashes still match the reviewed builder release. No real accounts or deck records changed, and no AI quota was consumed by these checks. An actual Google sign-in confirmation has been requested from the owner; the agent did not handle credentials or automate the account chooser.

# Account Access and Cloud Workspaces

The plain public address opens account sign-in. Production uses Firebase
Authentication for email/password and Google accounts. The account registry and
password hashes live in Firebase Authentication, not in the laptop's files.
Email verification is required. Password reset and verification emails use
Firebase's managed email service. Keep the project on Spark with no billing
upgrade; quota exhaustion must fail rather than enabling paid services.

## Setup

Register a Firebase Web app, enable Email/Password and Google providers, add the
exact public hostname to Authorized domains, enable email-enumeration protection,
and configure the provider password policy to require at least 12 characters.
The browser also enforces that minimum for new registrations.

Store only `apiKey`, `projectId`, `authDomain` and `appId` in the owner's ignored
`.runtime/firebase-web.json`. No service-account key is needed or accepted.
The launcher copies these public identifiers into the protected deployment.
Create one Standard `(default)` Firestore database in Production mode and publish
the checked-in `firestore.rules`. Never publish Test-mode access rules.

Run `npm run build:auth` before installing reviewed frontend authentication
changes. The official browser SDK is bundled locally. Only required Google and
project-specific authentication origins enter the page's content security policy.

## Ownership

Each verified Firebase UID owns exactly two documents:

- `users/{uid}/workspace/history`: up to eight compact build snapshots.
- `users/{uid}/workspace/searches`: the twenty most recent submitted searches.

Only that verified account can read or write these documents. The server derives
the path from its verified session, never a client-supplied UID. It sends the
user's Firebase ID token to Firestore, so Firestore enforces its own rules as well
as the server's checks. No administrator database credential bypasses those rules.

Builds store canonical card names, selected format and constraints. Loading a
build refreshes its card objects, prices and validation from the current catalog;
saved selections are not represented as a fresh model answer. Searches record
submitted requests, not every autocomplete keystroke. Browser IndexedDB is no
longer the source of saved decks or searches. Existing anonymous browser saves
are not silently assigned to whichever account signs in first.

Saves use Firestore update-time preconditions. Another browser's concurrent edit
causes a visible conflict instead of an overwrite. Failed cloud reads/writes do
not fall back to local browser storage. The UI confirms saving only after the
cloud acknowledges it. Current unsaved work remains in memory for recovery.

On first use, Firestore returns `NOT_FOUND` for each not-yet-created account
document. Only a GET response identifying the exact requested document as missing
initializes an empty workspace. Missing databases/projects, unrelated 404s,
permission failures and failed writes remain errors. The first save creates the
document with an `exists=false` precondition; later saves use its update time.
Each save uses a single Firestore commit with the precondition in its JSON write,
without timestamp conversion or an unconditional-write retry.

## Browser Imports

Every authenticated application request includes the account fingerprint shown
in that tab. The server compares it with the verified session, including before
logout. The gateway accepts only an exact 64-hex fingerprint, not arbitrary
identity headers. A stale tab cannot silently read, save, import, or sign out a
different account after another tab switches the shared cookie.

After account data loads, **Import browser saves** appears when this origin has
the previous `mana_scribe_public_workspace_v1` data. It never imports on login.
The review names the destination email and shows selectable builds and searches;
the user must confirm ownership, review the server's counts, then confirm import.
Data on another origin (such as Tailscale) is not accessible to this website.

The client reads at most four million characters, rejects prototype keys, deep
structures and account IDs, and strips catalog/model output before submission.
The server validates the compact records and current format legality. Invalid
builds must be deselected or repaired. Content duplicates are skipped; identifier
collisions get new IDs. Imports refuse capacity overflow instead of evicting
existing items. Limits remain eight builds and twenty searches.

The preview reads the destination account's two exact revisions. Confirmation
commits both documents atomically with those full-precision preconditions. A
conflicting window, unavailable service, changed account, or unconfirmed response
requires a fresh review; no automatic retry occurs. The server derives both
paths from the verified session. Browser originals never change, including after
success, so uncertain network outcomes cannot destroy the source data. A repeated
review deduplicates records already saved. Imports do not call Gemini or spend
the inference allowance. Global storage/import rate limits bound account churn.

For Hostinger, package only the four validated public web identifiers into
`firebase-web.json`. The existing `mana-scribe-fa204` project is pinned. Add
`tylergreaves.com` to Firebase Authentication's authorized domains for Google
popup sign-in; keep Spark and the existing ownership rules. The Gemini key and
gateway secret remain private, and no Firebase administrator credential is used.

## Protection

Firebase token verification checks RS256 signatures, issuer, audience, expiry,
authentication time, email verification and the provider's current account state.
Sessions use random host-only HttpOnly/Secure/SameSite=Strict cookies and expire
within one hour. Account state is rechecked at most one minute after the last
successful check; failed checks fail closed. Two sessions per account and 128
total sessions are allowed. Job ownership follows account identity across tabs
and browsers. Signing out reloads the page to remove the previous account's
workspace from memory.

Old invitation exchange endpoints return 410 in account mode. Fragments are
stripped but never authenticate. Legacy internal quota identifiers remain only
to preserve the original usage ledger. All accounts share the original remaining
portfolio allowance: six requests/hour, twenty/day, sixty lifetime, subject also
to the global two/minute, twelve/hour and forty/day backstop. The original budget
expiration remains enforced and requires an explicit owner policy review.
Creating accounts, signing in again and restarting cannot reset these limits.
CPU/memory/process limits, private Ollama binding, model pinning and maintenance
restrictions stay unchanged.

## Verification

`npm test` covers signed-token validation, session ownership, revoked/unverified
accounts, quota persistence, retired links, account-switch behavior, cloud
cross-account isolation, cross-browser reloads, conditional writes and outages.
The local Firebase Auth/Firestore emulator check uses only `demo-mana-scribe`:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-23'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$env:JAVA_TOOL_OPTIONS = '-Xmx512m -XX:ActiveProcessorCount=2'
npx --yes firebase-tools emulators:exec --only auth,firestore --project demo-mana-scribe 'node scripts/check-firestore-rules.js'
```

It verifies recorded sign-ins, owner read/write success, and denial of other
users, anonymous/unverified users, collection scans, unknown fields, oversized
writes and deletes. It cannot target production. Live Google sign-in and email
verification require the user to complete their own provider authentication.
`node scripts/smoke-live.js` checks the live anonymous-access boundary without
issuing model requests or creating accounts.

The cloud initialization fix passed 112 application tests. The Firebase emulator
check also exercises the actual cloud adapter through first reads, deck/search
saves, separate-session reloads, stale-write conflicts and cross-account denials.
The emulator ownership check passes without changes to `firestore.rules`.
The account-restoration suite passes 160 tests. A new isolated emulator run also
confirmed atomic imports, duplicate detection and all-or-nothing stale-version
rejection with those same ownership rules. Live hosted account testing remains
separate from these checks.
The account-enabled Hostinger release is deployed. Its current
`node scripts/smoke-cloud-accounts.js` check verifies the configured Firebase
project, versioned assets, restrictive security policy and anonymous denial.
That check creates no accounts and consumes no inference allowance; a verified
user login and account import remain separate follow-up checks.
The live smoke check confirms configured account access,
anonymous API denial and retired invitation exchange. The live email check
(`node scripts/check-live-auth.js`) created a temporary synthetic account,
verified Firebase recorded its password sign-in, confirmed the app and Firestore
denied its unverified identity, and removed that test account afterward. This is
not a substitute for a real verified Google/email sign-in and an owner cloud save.

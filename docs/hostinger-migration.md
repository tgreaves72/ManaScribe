# Mana Scribe Hostinger Migration

## Current Status

Account restoration is deployed at `https://tylergreaves.com/manascribe/`.
After the owner authorized `tylergreaves.com` in Firebase and approved publishing,
Hostinger marked the account-enabled archive current on December 1, 2026 at
22:22:24 America/New_York. The gateway forwards only the account session cookie
and a strictly validated account fingerprint. The app-specific Restart control
activated the release without using the shared process-stop control. Verified
Firebase access, account-owned Firestore saves and explicit atomic browser
imports replace the previous no-sign-in profile.
No rules, billing settings, Gemini model, resource permissions, inference quotas,
expiry, or private gateway trust have been relaxed.

The live sign-in and create-account screens load. All 160 application tests and
the unchanged-rule Firebase emulator import checks pass. The live
`node scripts/smoke-cloud-accounts.js` check also passes: anonymous workspace,
import, job and AI access is denied; retired links, cross-origin mutation,
protected files and direct backend access remain blocked; the portfolio responds.
No accounts were created and no inference allowance was consumed by this check.
A real verified-user login and account import still require user participation.

Hostinger replaced the forwarded content-security policy with its generic
`upgrade-insecure-requests` header. A scoped `Header always set` in
`public_html/manascribe/.htaccess` now restores the complete restrictive policy,
including the exact Firebase auth origin. The live check verifies that policy.
No portfolio-wide header or security setting changed.

On December 1, 2026, the owner approved deployment at `https://tylergreaves.com/manascribe/` using the existing Hostinger Unlimited plan, free-tier Gemini, no sign-in, and no laptop runtime. No paid service or billing upgrade is authorized.

The backend is deployed as a self-contained `cloud.cjs` bundle with Other framework and Node 24.x. The owner approved direct key transfer from AI Studio into Hostinger's private environment; the key is not stored in source or public assets. The same-origin PHP gateway is installed only in `public_html/manascribe`. Real card recommendations and full Commander builds were verified in the original no-sign-in release without laptop services. The old laptop hosting and refresh tasks remain paused; portfolio files are unchanged.

The original no-sign-in migration passed 151 application tests before account restoration expanded the suite to 160. Its live verification covered PHP forwarding, anonymous sessions, model generation, restricted Linux startup, complete online imports, persistent quotas, repeated loads, saved-work revalidation, and format eligibility. The worker architecture completed a fresh Gemini recommendation with laptop hosting stopped. Historical status-only checks returned 200 for the site, 404 for disabled account storage and unauthenticated direct backend access, and 403 for `.env`, without reading protected response bodies. Account-enabled endpoints now use the authenticated boundaries described above.

## Architecture

- Preserve the existing portfolio. Only `public_html/manascribe` receives the two-file PHP gateway.
- Forward to fixed HTTPS backend `manascribe-api.tylergreaves.com` with an independent server-to-server secret. Reject unauthenticated direct backend requests.
- Run Node on Hostinger and inference on Gemini, without local Ollama.
- Require verified Firebase email/password or Google identities and bounded Secure, HttpOnly, SameSite=Strict sessions. Old guest cookies cannot authenticate. Account creation cannot expand the shared inference allowance.
- Store decks and searches in verified-user Firestore paths under the existing ownership rules, using each user's token rather than an administrator credential. Browser originals are read only for explicitly reviewed imports, never as a cloud-storage outage fallback.
- Keep durable state outside `public_html` and replaceable `hbuilds` directories.
- Managed web workers always relay to one quota-owning process over a mode-600 socket inside the mode-700 private state directory. The owner alone holds sessions, jobs, model access, and counters. Worker changes therefore cannot split quotas or session/job ownership. No HTTP request retries or alternate processing paths exist.
- Script and stylesheet URLs use content hashes. HTML and executable assets revalidate; older cached client code cannot silently survive a deployment under the same version URL.

## Approved Resource Profile

Hostinger exposes shared plan limits, not separate per-app cgroup controls. The plan lists 3072 MB RAM and two CPU cores shared across websites. The owner approved adjusting the old Windows-specific limits to this environment. The `hostinger-shared` profile does not claim a separate whole-process memory or CPU ceiling.

The web runtime still requires an exact 512 MB JavaScript heap limit, restricted Node filesystem permissions, denied child processes and worker threads, one quota owner, bounded input/output, deadlines, and persistent admission limits. Refresh uses a 768 MB heap and a 15-minute deadline. Heap limits are not whole-process memory limits.

The trusted provisioning script initializes owner-private state once. Hostinger requires its web entry to load directly through its launcher; process replacement does not preserve that integration. The serving process receives the reviewed permission flags through private startup configuration. Existing ledgers never reset. Missing or malformed state fails closed. Recovery can release a dead owner's lock only after a positive nonexistent-PID check, an exclusive recovery claim, and an ownership recheck. Live, malformed, changed, or unverifiable owners are never removed.

Hostinger applies startup flags to dependency installation too. Packages therefore contain bundled dependencies, no external application dependencies, disabled npm lifecycle scripts, and read-only dry-run installation. Bundling rejects unresolved non-builtin imports. Installer cache writes stay in private state. Npm reads only the trusted Node runtime and `/dev/null` rather than account-level configuration. Exact launcher compatibility additions permit reading this app's `hbuilds` tree and writing `/dev/null`; they do not permit application/configuration writes, child processes, or workers.

The owner approved Hostinger's process-stop control and a temporary exact-owner recovery job during migration. Hostinger's activity log confirmed the stop. The guarded job checked PID, lock timestamp, command, working directory, UID, and exit, with an exclusive one-attempt marker. That temporary schedule has been removed. The `recover-hostinger` scripts remain historical operator tools, not packaged web entries or scheduled jobs. The permanent runtime never kills a live owner and does not blindly delete stale-looking locks.

Private root: `/home/u413464121/domains/tylergreaves.com/private-manascribe`. Cross-domain private access is verified on this hosting account. Directories require owner-only permissions and configuration requires mode 600. The gateway reads its fixed-upstream secret here. Never put secrets in public assets, source control, URLs, chat, or logs.

## Quotas And Cutover

`scripts/prepare-hostinger-seed.ps1` copies the existing hashed access policy and consumed usage into ignored `.runtime/hostinger-seed`. `scripts/package-cloud.ps1 -IncludeQuotaSeed` includes that deliberate seed but excludes API keys, Firebase records, card catalogs, local runtime configuration, and Git files.

The captured policy retains its January 10, 2027 expiry and 60-request lifetime allowance, with 17 requests consumed at capture. Shared limits remain two per minute, six per hour, and 20 per day, plus global and concurrency limits. New sessions, browser storage deletion, restarts, and redeployments must not reset usage.

Before hosted inference starts, freeze old admissions and recapture the ledger. If it changed, upload a corrected package before first startup. Never allow both deployments to spend copied allowances. Never overwrite hosted state after it admits requests.

The native service was frozen before the final seed. A live audit confirmed the shared counter reached 20 rather than resetting after migration; the final end-to-end inference consumed one further request. Never reuse the initial seed to overwrite the active ledger.

## Gemini And Data

The adapter pins `gemini-3.5-flash-lite` and one fixed Google HTTPS endpoint. It uses stateless structured output, no tools, no alternate model/provider, no retry, bounded responses, a 90-second deadline, and at most 700 output tokens. It accepts Google's documented authorization-key format and opaque thought-signature metadata, but rejects thought summaries, tool steps, multiple answers, malformed JSON, and incomplete results. Live generation is verified: Deadly Dispute was recommended for Teysa Karlov at $0.37, and a validated 100-card Commander build had a $32.67 tracked estimate.

The owner's AI Studio project visibly reports Free tier. Enter its key only in Hostinger's private `GEMINI_API_KEY` setting. Do not enable billing. The public interface discloses free-tier prompt data use.

Online refresh imports official Scryfall and Commander Spellbook evidence, validates a complete generation, and atomically publishes its pointer. The app reports unavailable before its first valid snapshot. Stale or invalid evidence never selects an older generation. Retention and staging-space checks bound disk usage. The wrapper strips model/deployment secrets and permits writes only to snapshots, not quotas.

The snapshot-only updater runs daily at 01:25 UTC. Its first online run published 36,405 cards, 83,990 paper printings, official rulings and tags, meld metadata, and 117,319 combo records after validation. Its custom command does not inherit the web app's private environment file:

```sh
/bin/sh /home/u413464121/domains/manascribe-api.tylergreaves.com/hbuilds/current/nodejs/scripts/refresh-hostinger.sh
```

## Updating The Deployment

1. Run the test suite and `scripts/package-cloud.ps1`. Include `-IncludeQuotaSeed` only for an explicitly reviewed initial migration, not routine deployments. The existing private ledger remains authoritative and must never be replaced by a seed.
2. Select Upload new files in Hostinger, Other, Node 24.x, entry `cloud.cjs`, and no build command. Retain the private environment and exact permission profile. Never publish source changes with a missing or broader permission configuration.
3. Verify the new archive is current. Hostinger can retain old workers; use the approved application process controls for a deliberate worker handover. Do not delete a live owner's lock.
4. Check current asset hashes, the exact content-security policy, anonymous denial, account binding, verified-user saves and import confirmation. Run `node scripts/smoke-cloud-accounts.js` without consuming inference allowance. Confirm the daily snapshot job still targets `hbuilds/current/nodejs/scripts/refresh-hostinger.sh`.
5. Keep Gemini billing disabled, preserve consumed allowance and expiry, and do not resume the old laptop service as a copied second quota owner.

## References

- [Hostinger deployment lifecycle](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/)
- [Hostinger shared runtime limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/)
- [Hostinger private environment variables](https://www.hostinger.com/support/how-to-add-environment-variables-during-node-js-application-deployment/)
- [Hostinger Node cron jobs](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)
- [Node 24 process replacement](https://nodejs.org/download/release/v24.12.0/docs/api/process.html#processexecvefile-args-env)
- [Gemini pricing and free-tier data use](https://ai.google.dev/gemini-api/docs/pricing)

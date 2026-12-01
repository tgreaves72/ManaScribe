# Mana Scribe Automatic Windows Hosting

## Operation

`JankBot Protected Startup` starts 30 seconds after the deployment owner signs into Windows. It runs only in that owner's interactive Windows session, including while the session is locked. It does not run before sign-in or after sign-out. This preserves the existing user-bound encrypted credentials without storing the owner's Windows password or running the web server as SYSTEM.

`JankBot Daily Data Refresh` runs at 06:00 local time. Missed runs can catch up when the owner is signed in and the laptop becomes available. The startup controller also checks for snapshots more than 24 hours old. Neither task wakes a sleeping laptop. Sleep, shutdown, loss of internet connectivity, or Tailscale sign-out makes the public site unavailable. Tailscale's existing automatic Windows service remains unchanged; no unattended sign-in keys are created.

The startup controller remains running while it supervises the configured demo. It checks every minute and serializes service transitions and refresh work through an administrator-only mutex. Task Scheduler ignores duplicate instances. Refresh failures have an hourly cooldown in the startup controller and bounded scheduled retries. Reconnection/restart always uses the same pinned model and protected configuration, never an alternate service or fallback answer.

## Security Boundaries

The controller needs the owner's elevated interactive token for protected deployment operations and decrypting the existing service credentials. Its executable and script paths are fixed, its code bundle and configuration are writable only by Administrators/SYSTEM, and it verifies the installed bundle hashes and Node executable digest. It does not automatically execute the editable repository. Node and Tailscale executable ownership/write ACLs must pass checks. A Node executable change requires explicit task reinstallation.

The public web process remains a dedicated non-administrator account with a 768 MiB committed-memory job cap, 10% aggregate CPU, one process, a 512 MiB JavaScript heap and the existing Node permission grants. Its filesystem writes remain limited to the usage ledger. Ollama retains its separate 2048 MiB / 25% CPU / four-process job, loopback-only port, two inference threads, CPU-only requests, 4096-token context, disabled cloud features and single-model/single-request settings. Verified Firebase account access, session expiration/revocation, shared persisted quotas and their original expiration, origin checks and model digest verification remain authoritative.

A different non-administrator account performs updates. The controller launches its Node processes directly with an explicit sanitized environment, so no user profile, preload flags or API credentials enter the worker. Each process has a 1024 MiB committed-memory cap, 10% aggregate CPU cap, one-process limit, a 768 MiB JavaScript heap, no subprocess/worker/native-addon grants, read access only to installed code and the current staging folder, and write access only to that folder. The updater's Windows ACLs separately deny the owner workspace and control files and make installed code read-only. The updater cannot write its staging parent, published datasets or deployment configuration.

Each update step has a 15-minute deadline. The scheduled refresh task has a 90-minute execution limit. Output capture stops at 4 MiB per stream. Staging disk use has a monitored 2 GiB ceiling checked roughly every two seconds, not a filesystem quota; short sampling overshoot remains possible. Updates require at least 10 GiB free disk space. Recursive cleanup checks resolved absolute containment and rejects reparse points before removing an isolated tree.

The trusted controller is not a sandbox against an administrator or OS exploit. The account, job and Node restrictions reduce exposure and resource use; they do not promise zero risk.

## Snapshot Transaction

The worker downloads the normal owner-preparation datasets from Scryfall and Commander Spellbook using the existing code. It refreshes the Oracle catalog, English paper nonfoil prices, functional tags, official rulings, verified meld components and concrete combo records. It does not call the chat API or consume/reset an employer's inference allowance.

Validation requires all four expected data files, bounded file/record sizes, fresh source/evidence timestamps, completed enrichment/component versions, valid Oracle identifiers, unique Oracle identities, valid known-or-unknown prices, complete meld components, matching record counts and valid combo references. Multiple legitimate cards may share a printed name, so validation distinguishes them by Oracle identity. The compact array and streaming card snapshot must contain identical canonical records.

After the worker exits, the controller copies only the four whitelisted data files into a new administrator-owned version directory, resets their ACLs, and compares copied bytes and SHA-256 hashes with the validation report. It atomically changes the protected current-version reference only after success and retains the previous version. It does not automatically roll back to that previous version. Before deployment, saved file hashes are checked again. Partial/failed refreshes never replace the active version, and expired data cannot pass readiness. No timestamp is fabricated to bypass expiration.

The startup controller notices the new version and briefly restarts the existing protected demo to load it. This can interrupt active chats and expires browser sessions; visitors reopen the plain HTTPS address and sign in again. Account-owned Firestore saves and the persisted usage ledger survive the restart. Retired invitation links do not authenticate.

## Controls

Run these from an Administrator PowerShell as the deployment owner:

```powershell
npm run autostart:install
npm run autostart:status
npm run autostart:pause
npm run autostart:resume
```

Installation is explicit and idempotent. It updates the protected installed bundle from the reviewed working tree, validates account isolation, registers the two owner-bound tasks and starts the startup task. It refuses unrelated task names, changed account identities, linked paths and untrusted executables. Reinstall after reviewed source/model changes or Node updates. An expired portfolio resource budget still requires an explicit owner policy review; the tasks cannot extend authorization or reset usage automatically.

Pause disables both tasks, stops the managed demo and disables public forwarding. Resume enables the existing tasks and starts the verified controller. The existing manual `stop:public` command sets a pause marker, and directly disabling Funnel also causes automatic publishing to pause when detected. Explicit `autostart:resume` is required afterward. A maintenance deployment rechecks the pause marker before publishing, so a concurrent owner stop is not silently undone.

Installed code, protected snapshots and logs live under `C:\ProgramData\JankBotAutomation`. The original owner's private `.runtime` directory keeps encrypted Windows service-account credentials, host control material and the Firebase public app configuration. They remain outside source control. No Firebase administrator private key is used. The public server has no maintenance endpoint and cannot start these jobs.

The `ManaScribe` repository and Mana Scribe branding deliberately retain the existing `JankBot` installation directories and scheduled task names for compatibility. Do not rename those resources or move an active installation merely to match the repository slug.

To trigger the normal full daily refresh for an owner test:

```powershell
Start-ScheduledTask -TaskName 'JankBot Daily Data Refresh'
```

Inspect `autostart:status`, Task Scheduler results and `C:\ProgramData\JankBotAutomation\state\automation.log` for failures. Worker logs are protected and bounded. Source code and model updates are not installed automatically; only prepared data changes on the daily schedule.

Microsoft references: [logon triggers](https://learn.microsoft.com/en-us/windows/win32/taskschd/starting-an-executable-when-a-user-logs-on), [interactive task principals](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskprincipal?view=windowsserver2025-ps), and [missed-run, concurrency and execution settings](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset?view=windowsserver2025-ps).

## Verification: November 29, 2026

All 93 automated tests passed. Two complete refreshes ran through the registered daily task and validated/promoted 36,405 cards and 116,241 concrete combo records. The updater's Windows account checks and Node filesystem/subprocess/environment checks passed. Installed control code, configuration and prepared data were checked for administrator/system ownership and absence of updater write permissions; the staging parent remained non-writable to the updater.

Native atomic create/replace behavior passed under Windows PowerShell 5, the task runtime. A synthetic stale-PID test verified that recovery skips unrelated processes without stopping them while the ordinary manual identity check still refuses mismatches. Repeated forwarding-disable behavior passed its PowerShell test, and real startup successfully recovered with forwarding already disabled.

A manual stop remained paused beyond a complete controller interval, with both managed listeners and public forwarding off. Explicit task pause disabled both tasks and stopped the services; resume started a fresh controller and restored protected readiness. The public page returned HTTP 200 and an anonymous protected API request returned HTTP 401. Final registered settings confirmed the 30-second logon delay, interactive owner token, single-instance policy, missed-run catch-up, no wake-from-sleep, and daily 06:00 schedule. The original web-account and Node permission checks passed after the restart.

These historical checks exercised the registered tasks before account sign-in replaced invitations, without rebooting or signing the owner out. They do not claim a physical reboot test or a penetration test. Current account verification appears in [account access](account-access.md); the persisted quotas, pinned model and original runtime caps remain unchanged.

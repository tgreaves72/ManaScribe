# [Mana Scribe](https://tylergreaves.com/manascribe/)

Mana Scribe is a Magic The Gathering card-search and Commander deck-building web app. The hosted version combines Scryfall's card catalog, free-tier Gemini, deterministic construction checks, and account-owned Firebase saves in a responsive deck workshop.

The `codex/hostinger-cloud` deployment at `https://tylergreaves.com/manascribe/` runs on the existing Hostinger plan and Gemini's free tier, without laptop services. Firebase email/password and Google sign-in protect account-owned decks and searches. A private single-owner backend keeps sessions, jobs, and persistent quotas consistent across managed web workers. Node permissions, request validation, rate limits, and fail-closed inference remain enforced. See [deployment operations and verification](docs/hostinger-migration.md) for the current verification status.

[Open Mana Scribe](https://tylergreaves.com/manascribe/) | [Source](https://github.com/tgreaves72/ManaScribe) | [Report an issue](https://github.com/tgreaves72/ManaScribe/issues)

The site uses the existing hosting subscription without paid upgrades or Gemini billing. All accounts share the original bounded inference allowance. Verified users own their Firestore decks and searches across browsers. Existing anonymous browser saves can be reviewed and explicitly imported after login; originals remain untouched. Daily card-data refresh runs on Hostinger at 01:25 UTC.

## What It Does

- Search cards with spelling correction, exact-name selection, and explicit ambiguity handling.
- Filter suggestions by the selected format. The Commander picker only offers format-legal cards eligible to serve as a Commander.
- Recommend synergistic cards or build a Commander deck around a selected Commander, subject to price and construction constraints.
- Inspect card art, Oracle text, official rulings, estimated prices, mana curves, roles, and published combo prerequisites.
- Edit, validate, import, and export deck lists. Review replacement proposals before applying them, with revision checks and undo/redo.
- Save builds and searches to a verified account; review browser saves before importing without overwriting or truncating account data.
- Use dedicated Chat, Deck, and Card views on mobile.

Try selecting **Teysa Karlov**, then choose a card recommendation or a full deck. Chat also accepts requests such as:

```text
Give me a deck based around Teysa Karlov.
Give me a card that works well with Teysa Karlov.
Build a Commander deck around Teysa Karlov under $75.
```

See the [budget-constrained deck-building test](test/workspace.test.js) for a working construction example and the [local model benchmarks](docs/model-benchmark.md) for the measured model comparison.

Deck generation supports Commander. Modern, Standard, Pioneer, and Pauper support format-aware card recommendations and deck validation, not generated complete decks.

## How It Works

| Layer | Implementation |
| --- | --- |
| Interface | HTML, CSS, content-versioned browser JavaScript, Lucide icons |
| Server | Restricted Node.js workers, one private quota owner, bounded request queue and polling |
| Card data | Prepared Scryfall Oracle cards, printing prices, functional tags, rulings, and meld metadata |
| Name search | Pinned Fuse.js with cached format/role-specific indexes and conservative typo correction |
| Recommendations | Deterministic synergy and price heuristics, role analysis, and construction validation |
| Language model | Fixed `gemini-3.5-flash-lite`, stateless bounded JSON, no tools or alternate provider |
| Saved work | Verified-user Firestore documents, conditional atomic imports, no local-storage fallback |
| Hosting | Existing Hostinger plan, fixed HTTPS PHP gateway, owner-only local IPC and durable private state |

Recognized request templates skip model intent parsing but still require the model for an evidence-constrained explanation. More complex requests use a bounded action schema. The model cannot run commands, select arbitrary tools or URLs, change access rules, or silently override the selected format or budget. Failed inference does not switch models or produce a substitute answer.

## Cloud Deployment

The live site has moved from laptop-hosted Ollama and Tailscale to Hostinger-managed Node.js with free-tier Gemini. A same-origin PHP gateway mounts the application at [`tylergreaves.com/manascribe/`](https://tylergreaves.com/manascribe/) while leaving the portfolio separate. Neither the web app nor its scheduled card-data refresh depends on the owner's laptop.

Firebase email/password and Google sign-in replace invitation links. Verified accounts own decks and searches in Firestore. Existing browser saves require item selection, server validation, duplicate checks, and explicit confirmation before an atomic account import. The deployment preserves consumed inference quotas, request limits, private server credentials, restricted filesystem access, and the existing database ownership rules. It adds no paid services to the existing hosting plan.

## Optional Native Setup

The following commands describe the retained Windows/Ollama/Firebase profile, not the live Hostinger site. No local installation is required to use the hosted app. Follow [Hostinger deployment operations](docs/hostinger-migration.md) for the cloud profile.

Use Node.js 24, npm, Ollama, and Tailscale for the tested Windows hosting route. The application package supports Node.js 22 or newer. Dataset and model preparation require internet access and sufficient disk space; scheduled refresh checks for at least 10 GiB free.

```powershell
git clone https://github.com/tgreaves72/ManaScribe.git
cd ManaScribe
npm ci --ignore-scripts
npm run build:auth
npm run setup -- --pull
```

`model-profile.json` pins the exact permitted model digest. Preparation refuses a mismatch rather than choosing another model. Card datasets, installed models, credentials, and runtime state do not ship in this repository.

Configure Firebase Authentication, authorized domains, a Production-mode Firestore database, and the checked-in ownership rules by following [account setup](docs/account-access.md). Keep the public Firebase app configuration in the ignored `.runtime/firebase-web.json`; do not add service-account private keys. Account-backed saves require the configured account-enabled deployment. The loopback development server (`npm start`) does not provide anonymous cloud accounts or local-storage substitutes.

For an optional native public deployment, sign in to Tailscale and run these commands from an Administrator PowerShell as the deployment owner. These commands do not deploy the current Hostinger site:

```powershell
npm run start:public
npm run publish:free
```

For protected startup after Windows sign-in and scheduled card-data refresh:

```powershell
npm run autostart:install
npm run autostart:status
```

Read [automatic hosting operations](docs/automatic-hosting.md) before installing, updating, pausing, or resuming the managed services. Reviewed source changes require explicit reinstallation; the live controller never executes an unreviewed working tree. Restarting ends server sessions but does not erase cloud saves or reset consumed quotas.

## Security And Profiles

The hosted profile uses verified Firebase identities and Secure, HttpOnly, SameSite=Strict session cookies. All web workers forward through one owner-only Unix socket, so accounts, cleared cookies, or worker changes cannot split the shared quota or job state. The Gemini key stays in Hostinger's private environment. Firebase web configuration contains public project identifiers, not administrator credentials. Web code cannot write application files, card snapshots, or configuration, and cannot spawn children or workers. Cloud failures remain visible errors, never browser-storage fallbacks.

Firebase handles passwords in both hosted and optional native account profiles. The server verifies signed project-specific identities, verified email, permitted providers, and current account state before issuing a host-only HttpOnly, Secure, SameSite=Strict cookie. Sessions last at most one hour, with two sessions per account. Firestore independently enforces verified account ownership using the user's token, not an administrator credential.

In that account profile, each account owns its saved builds and search history. Conditional Firestore commits preserve update-time precision and reject conflicting edits. Missing first-use documents initialize an empty account workspace; missing databases, denied permissions, malformed data, and outages remain errors. Account saves confirm only after Firebase acknowledges the write, with no browser-storage fallback.

Hosted visitors retain the original persisted portfolio budget: six requests/hour, twenty/day, and sixty lifetime requests, expiring January 10, 2027. Global limits further cap traffic at two/minute, twelve/hour, and forty/day. Failed admitted inference consumes allowance. New sessions, cleared cookies, worker changes, and restarts cannot reset these limits.

The native deployment preserves these limits:

| Process | Windows Job Limits |
| --- | --- |
| Web app | 768 MiB committed memory, 10% aggregate CPU, one process, 512 MiB JavaScript heap |
| Ollama and runners | 2 GiB committed memory, 25% aggregate CPU, four processes; CPU-only, two inference threads |
| Dataset updater | 1 GiB committed memory, 10% aggregate CPU, one process, isolated staging writes |

Only the web port enters Funnel. Ollama remains private on loopback port 11435, separate from an owner's usual port 11434 instance. Node permission grants, sanitized environments, non-administrator service accounts, fixed static assets, same-origin mutation checks, bounded inputs, and host-only maintenance add further protection. These measures reduce risk; they are not a penetration-test certification or a guarantee against every attack.

Old `#demo=` invitation links are retired. Share the plain live URL with **Mana Scribe** as the link text. Internal `JankBot` Windows directories, scheduled task names, compatibility identifiers, and quota records remain deliberately unchanged so the repository rename cannot recreate accounts or reset the live installation.

## Data And Rules

Hostinger prepares Scryfall data and concrete Commander Spellbook variants outside public requests. Daily updates validate records, source dates, prices, identity/component metadata, counts, and file hashes before atomically publishing a snapshot. Failed updates never replace valid data, and snapshots older than seven days fail readiness.

Construction checks cover format legality, Commander eligibility and pairing, deck size, copy limits, color identity, basic land types, main-deck eligibility, and selected budget constraints. Supplementary objects and meld backs cannot occupy main-deck slots. Existing invalid drafts remain diagnostic context but cannot bypass validation when applying or saving edits.

Legality follows the prepared catalog snapshot, whose date appears in the interface. Synergy ranking is heuristic, not a proof of the strongest or cheapest possible deck. Prices exclude shipping, tax, and retailer stock guarantees. Combo matches expose prerequisites and zones; card presence does not prove the combo can execute. Mana Scribe does not simulate the full game or certify Commander brackets.

## Verification

```powershell
npm test
npm run evaluate
npm run evaluate:llm -- --limit=3
```

The December 1, 2026 account-restoration check passed **160 tests**. Coverage includes format-aware selection, construction rules, persistent quotas, separate-process routing, bounded relaying, Gemini validation, versioned sign-in assets, explicit import confirmation, duplicate/capacity handling, account-switch rejection, atomic imports, and failure behavior.

The prior no-sign-in Hostinger deployment completed real card and 100-card Commander deck requests, validated saved work after reload, rejected Sol Ring as a Commander, and confirmed stable repeated page loads. Its initial dataset published 36,405 cards, 83,990 paper printings, and 117,319 combo records. The account-enabled release is now current, its sign-in/create-account screens load, and `node scripts/smoke-cloud-accounts.js` passes live authentication and security-boundary checks without consuming inference allowance. Live verified-user login and imports still require user participation.

The Firebase emulator integration check also passed confirmed two-document imports, repeated-import duplicate handling, stale-revision atomic rejection, and other-account denial against the unchanged rules. See [account verification](docs/account-access.md) for commands and the distinction between emulator checks and live verified-account testing.

The optional LLM evaluation reports actual completed cases and timing, not a blanket accuracy claim. The small pinned model has known limitations with complex phrasing. See [model benchmarks](docs/model-benchmark.md). The Docker configuration remains an unverified alternative, not the tested account-enabled hosting route.

## Credits

Magic The Gathering cards and artwork belong to Wizards of the Coast and their respective artists. Mana Scribe is an unofficial fan project and is not affiliated with Wizards of the Coast. Card data and scans come from [Scryfall](https://scryfall.com/docs/api); combo records come from [Commander Spellbook](https://commanderspellbook.com/). Asset attribution appears in [public/credits.txt](public/credits.txt).

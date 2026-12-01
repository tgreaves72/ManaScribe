# Mana Scribe

Mana Scribe is a Magic The Gathering card-search and Commander deck-building web app. It combines Scryfall's card catalog, local Ollama inference, deterministic construction checks, and account-owned cloud saves in a responsive deck workshop.

[Open Mana Scribe](https://mana-scribe.tail11329c.ts.net/) | [Source](https://github.com/tgreaves72/ManaScribe) | [Report an issue](https://github.com/tgreaves72/ManaScribe/issues)

The live demo runs on an owner-managed Windows laptop. It requires sign-in and remains available only while the laptop, internet connection, Tailscale, and protected services are running. All visitors share a bounded inference allowance.

## What It Does

- Search cards with spelling correction, exact-name selection, and explicit ambiguity handling.
- Filter suggestions by the selected format. The Commander picker only offers format-legal cards eligible to serve as a Commander.
- Recommend synergistic cards or build a Commander deck around a selected Commander, subject to price and construction constraints.
- Inspect card art, Oracle text, official rulings, estimated prices, mana curves, roles, and published combo prerequisites.
- Edit, validate, import, and export deck lists. Review replacement proposals before applying them, with revision checks and undo/redo.
- Sign in with verified email/password or Google. Save decks and submitted searches to the account, not the browser.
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
| Interface | HTML, CSS, browser JavaScript, locally bundled Firebase Auth SDK, Lucide icons |
| Server | Node.js HTTP server, authenticated APIs, bounded request queue, server-sent progress events |
| Card data | Prepared Scryfall Oracle cards, printing prices, functional tags, rulings, and meld metadata |
| Name search | Pinned Fuse.js with cached format/role-specific indexes and conservative typo correction |
| Recommendations | Deterministic synergy and price heuristics, role analysis, and construction validation |
| Language model | One digest-pinned local Ollama model, `qwen2.5:0.5b`, with validated structured outputs |
| Accounts | Firebase Authentication and user-token-authorized Firestore REST requests |
| Hosting | Tailscale Funnel to a loopback-only web server; isolated Windows accounts and Job Objects |

Recognized request templates skip model intent parsing but still require the model for an evidence-constrained explanation. More complex requests use a bounded action schema. The model cannot run commands, select arbitrary tools or URLs, change access rules, or silently override the selected format or budget. Failed inference does not switch models or produce a substitute answer.

## Setup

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

For an initial public deployment, sign in to Tailscale and run these commands from an Administrator PowerShell as the deployment owner:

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

## Security And Accounts

Firebase handles passwords. The server verifies signed project-specific identities, verified email, permitted providers, and current account state before issuing a host-only HttpOnly, Secure, SameSite=Strict cookie. Sessions last at most one hour, with two sessions per account. Firestore independently enforces verified account ownership using the user's token, not an administrator credential.

Each account owns its saved builds and search history. Conditional Firestore commits preserve full update-time precision and reject conflicting edits from another window. Missing first-use documents initialize an empty account workspace; missing databases, denied permissions, malformed stored data, and outages remain errors. The interface confirms saving only after Firebase acknowledges the write. No browser-storage fallback exists.

All accounts share the original persisted portfolio budget: six requests/hour, twenty/day, and sixty lifetime requests, with an owner-controlled expiration. Global limits further cap traffic at two/minute, twelve/hour, and forty/day. Failed admitted inference consumes allowance. New accounts, cleared cookies, new sessions, and service restarts cannot reset those limits.

The native deployment preserves these limits:

| Process | Windows Job Limits |
| --- | --- |
| Web app | 768 MiB committed memory, 10% aggregate CPU, one process, 512 MiB JavaScript heap |
| Ollama and runners | 2 GiB committed memory, 25% aggregate CPU, four processes; CPU-only, two inference threads |
| Dataset updater | 1 GiB committed memory, 10% aggregate CPU, one process, isolated staging writes |

Only the web port enters Funnel. Ollama remains private on loopback port 11435, separate from an owner's usual port 11434 instance. Node permission grants, sanitized environments, non-administrator service accounts, fixed static assets, same-origin mutation checks, bounded inputs, and host-only maintenance add further protection. These measures reduce risk; they are not a penetration-test certification or a guarantee against every attack.

Old `#demo=` invitation links are retired. Share the plain live URL with **Mana Scribe** as the link text. Internal `JankBot` Windows directories, scheduled task names, compatibility identifiers, and quota records remain deliberately unchanged so the repository rename cannot recreate accounts or reset the live installation.

## Data And Rules

The owner prepares Scryfall data and concrete Commander Spellbook variants outside public requests. Scheduled updates validate complete records, source dates, prices, identity/component metadata, counts, and file hashes before publishing a new snapshot. Failed updates never replace valid data, and snapshots older than seven days fail readiness.

Construction checks cover format legality, Commander eligibility and pairing, deck size, copy limits, color identity, basic land types, main-deck eligibility, and selected budget constraints. Supplementary objects and meld backs cannot occupy main-deck slots. Existing invalid drafts remain diagnostic context but cannot bypass validation when applying or saving edits.

Legality follows the prepared catalog snapshot, whose date appears in the interface. Synergy ranking is heuristic, not a proof of the strongest or cheapest possible deck. Prices exclude shipping, tax, and retailer stock guarantees. Combo matches expose prerequisites and zones; card presence does not prove the combo can execute. Mana Scribe does not simulate the full game or certify Commander brackets.

## Verification

```powershell
npm test
npm run evaluate
npm run evaluate:llm -- --limit=3
```

The December 1, 2026 application check passed **121 tests**. Coverage includes format/Commander-aware selection, exact-name and face-alias precedence, typo correction, stale UI responses, construction rules, cloud ownership, conditional saves, authentication, persistent quotas, request boundaries, and failure behavior. Desktop and mobile picker checks used the real local catalog without running model requests or saving test data.

The Firebase emulator integration check verifies first-use initialization, deck/search saves, cross-session reloads, stale-write conflicts, and denial of other-account reads/writes without changing production rules. See [account verification](docs/account-access.md) for commands and the distinction between emulator checks and live verified-account testing. `node scripts/smoke-live.js` checks the deployed anonymous-access boundary without consuming inference allowance.

The optional LLM evaluation reports actual completed cases and timing, not a blanket accuracy claim. The small pinned model has known limitations with complex phrasing. See [model benchmarks](docs/model-benchmark.md). The Docker configuration remains an unverified alternative, not the tested account-enabled hosting route.

## Credits

Magic The Gathering cards and artwork belong to Wizards of the Coast and their respective artists. Mana Scribe is an unofficial fan project and is not affiliated with Wizards of the Coast. Card data and scans come from [Scryfall](https://scryfall.com/docs/api); combo records come from [Commander Spellbook](https://commanderspellbook.com/). Asset attribution appears in [public/credits.txt](public/credits.txt).

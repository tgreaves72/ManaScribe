# Builder and Session Update

Published December 2, 2026 after the owner's approval. Hostinger reported the final deployment Completed/Current at `2026-12-02 20:31:42` in its dashboard. The app-specific restart completed. The published files match the reviewed source, the live session response advertises the 35-minute policy, and anonymous account/gallery/activity/AI requests remain denied. Private-file and direct-backend checks pass; the portfolio remains available. No real deck records changed and no inference quota was consumed during deployment verification.

## Selection Flow

The initial gallery exposes one tan native Format picker, then ten pages of ten cards. Commander uses the attributed EDHREC list. Modern, Standard, Pioneer and Pauper use attributed MTGGoldfish category-table percentages. Exact names and current format legality govern selection, not model guesses. Pauper's published category cutoffs do not prove exhaustive global top-100 coverage; its gallery therefore says Popular cards. Missing or newly illegal ranked entries stay unavailable rather than silently changing rank or substituting a card.

Selecting a card hides Format and opens one bot prompt. Total purchase budget starts at the selected card's tracked USD price, with a minimum label, and lands defaults to 37 in Commander or 24 in constructed formats. Choosing a partner raises the minimum by that partner's tracked price. Removing a partner lowers an untouched automatic minimum but preserves a manually increased budget. Unknown prices never become zero. The only build action is Build a deck. The old per-card-budget control, constraints panel and single-card action are absent; the existing $50 per-card ceiling remains enforced server-side.

Second-Commander selection appears only when the current catalog contains legal pairings. The separate gallery and its fuzzy search filter before ranking and reuse reciprocal Partner with, generic Partner, Background, Friends forever and Doctor's companion rules. Server validation still checks the final pair, format legality and combined color identity.

Constructed generation uses the same scoring, actual prices, cancellation checkpoints and copy-limit rules to generate a 60-card mainboard, including the build-around card, selected land count, mana sources and draw/removal coverage. It does not supply a sideboard or claim tournament-optimal results. Commander construction retains its independent 100-card rules and quality checks.

## Account Security

Sessions expire after 35 minutes without activity. Trusted pointer, keyboard, scroll and touch interaction sends at most one activity request per minute from each page. Activity requires HTTPS, same origin, a valid HttpOnly session cookie and the existing account-binding header. Server bounds remain six activity requests per account per minute and 60 globally. Background API reads and job polls never extend inactivity. Ordinary navigation does not call logout.

The browser sends Firebase renewal credentials only during the verified HTTPS sign-in exchange, then clears the in-memory Firebase identity as before. The server binds initial and refreshed tokens to the same UID and authentication event. It renews ID tokens using Google's documented Secure Token endpoint, verifies signed project/issuer/audience claims, and rechecks disabled/revoked accounts. Authentication outages fail closed without deleting a still-valid session. Revocation, disabled accounts and invalid credentials still invalidate access.

Renewal protocol reference: https://firebase.google.com/docs/reference/rest/auth#section-refresh-token

The sole Hostinger owner stores at most 128 encrypted session records in `state/account-sessions.enc`. AES-256-GCM uses a domain-separated key derived from the existing private 256-bit gateway secret, unique random nonces and atomic owner-only file writes. No new environment setting, permission grant or paid service is needed. Filesystem writes remain inside the approved private state directory. Session secrets never enter public responses, browser storage, release archives or logs. New sessions survive worker and owner restarts until inactivity or explicit sign-out. Pre-update in-memory sessions require a fresh sign-in once.

If the private gateway secret changes, the session file must undergo an explicit, owner-approved all-session invalidation rather than silent decryption recovery. Tampered session storage prevents startup. There is no plaintext or unsigned-session substitute.

Shared inference quotas, expiry, account-owned Firestore rules, request-body limits, CPU/memory limits, model selection and the no-provider-fallback policy remain unchanged.

## Verification

204 automated tests pass, including persistent encrypted sessions, credential binding, renewal outages/revocation, inactivity, reload near the idle deadline, account isolation, partner filtering, all format galleries and constructed copy/budget rules. Controlled browser tests pass at 1440, 768, 390 and 320 pixels with real card data, rendered art, request payload checks and no inference calls. Real-catalog constructed generation produced validated 60-card Modern, Standard, Pioneer and Pauper lists under a $100 test budget. Those runs measure local construction, not hosted Gemini latency or tournament strength.

# Commander Entry and First Recommendation

The mobile entry screen leads with **Choose your commander**, a card-name search,
and three actual card scans. Format and per-card limit remain visible. Saved
builds and service details live in the book menu. Returning visitors keep their
last inspected build in Deck and Card while Chat starts with the commander picker.

## Label Audit

| Previous label | Change |
| --- | --- |
| Drafting table | Removed |
| The command zone | Removed |
| Deck workshop | Removed as a duplicate screen heading |
| A legend. A plan. Ninety-nine cards. | Removed |
| On the table | Removed |
| Your spellbook | Renamed Saved builds, inside the book menu |
| The archive | Renamed Card data, inside the book menu |
| Format / Per-card limit / Validation | Retained |
| Score, model, detailed evidence | Kept out of the first recommendation summary |

## Teysa Karlov Flow

1. Choose Teysa Karlov from her card scan or autocomplete.
2. Mana Scribe asks **One card, or a full deck?** This local selection step does not
   claim to run the model.
3. **Find one card** submits the selected format, canonical card name and actual
   per-card limit to the existing protected request pipeline.
4. The real result leads with the recommended card, known USD price, budget
   comparison, one labelled strategy estimate and **Inspect card**.
5. **Oracle text & sources** discloses exact card text, selected model evidence,
   price date, snapshot legality and the heuristic ranking limitation.
6. **Inspect card** opens Card with full art and expanded rules evidence. Chat
   retains the conversation; Deck retains selectable recommendation alternatives.

**Build a deck** instead exposes the actual deck constraints and asks for an
optional total purchase budget before submission. Non-Commander formats offer
card recommendations, not unsupported deck generation.

Unknown prices stay unknown. Authentication, quotas, model pinning, server-side
validation and host resource limits remain unchanged. A failed model request
stays failed and preserves the request text; no substitute answer appears.

## Verification

All 98 tests pass, including five new conversation-rendering tests and the
existing authentication, quota, model-failure and deck-rule checks.

The protected live demo returned Deadly Dispute at $0.33 for Teysa Karlov with a
$2 per-card limit. This was a real model-backed request, not a fixture. Browser
checks covered the invitation gate, 390px and 320px phone widths, 1440px desktop,
loaded artwork, long names, keyboard autocomplete, Modern's card-only choice,
Card/Deck navigation, cancellation with draft recovery, and rejection of a
two-card Commander import. No horizontal overflow appeared at those widths.

The browser download observer stalled, so end-to-end export completion remains
unverified in this run. Existing deck text serialization tests pass. Software
keyboard handling uses the visual viewport; it still needs a physical-phone
check.

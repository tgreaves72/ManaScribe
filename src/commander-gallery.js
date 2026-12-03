const snapshot = require("./commander-rankings.json");
const { selectionIssue, canPair } = require("./deck-rules");
const { HttpError } = require("./hosting");

function validateSnapshot(value) {
  if (value?.source !== "https://edhrec.com/commanders" || value.period !== "Past 2 Years" || !/^\d{4}-\d{2}-\d{2}$/.test(value.capturedAt || "")
      || !Array.isArray(value.commanders) || value.commanders.length !== 100) throw new Error("The attributed commander ranking snapshot is invalid.");
  const names = new Set();
  for (const entry of value.commanders) {
    if (typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 160 || names.has(entry.name)
        || entry.label !== undefined && (typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 160)
        || entry.partner !== undefined && (typeof entry.partner !== "string" || !entry.partner.trim() || entry.partner.length > 160)) throw new Error("Invalid ranked commander entry.");
    names.add(entry.name);
  }
  return value;
}
validateSnapshot(snapshot);

async function rankedCommanders(store, page, data = snapshot) {
  if (!Number.isInteger(page) || page < 1 || page > 10) throw new HttpError(400, "Choose a commander page from 1 to 10.");
  await store.ensureReady();
  const cards = [];
  for (const [index, entry] of data.commanders.slice((page - 1) * 10, page * 10).entries()) {
    const resolved = await store.resolveCard(entry.name), resolvedPartner = entry.partner ? await store.resolveCard(entry.partner) : null;
    const card = resolved?.name === entry.name ? resolved : null, partner = resolvedPartner?.name === entry.partner ? resolvedPartner : null;
    let issue = !card ? "Not available in the current card catalog." : selectionIssue(card, { format: "commander", commanderOnly: true });
    if (entry.partner) {
      const partnerIssue = !partner ? "Partner is not available in the current catalog." : selectionIssue(partner, { format: "commander", commanderOnly: true });
      issue ||= partnerIssue || (card && !canPair(card, partner) ? "This commander pairing is not eligible." : null);
    }
    cards.push({ rank: (page - 1) * 10 + index + 1, name: entry.name, label: entry.label || entry.name.split(" // ")[0], partner: entry.partner || null,
      image: card?.image_uris?.normal || card?.card_faces?.[0]?.image_uris?.normal || null,
      colors: card?.color_identity || [], eligible: !issue, issue });
  }
  return { page, pages: 10, perPage: 10, total: 100, source: data.source, period: data.period, capturedAt: data.capturedAt, cards };
}
module.exports = { rankedCommanders, validateSnapshot };

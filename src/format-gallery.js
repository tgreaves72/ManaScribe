const snapshot = require("./format-rankings.json");
const { rankedCommanders } = require("./commander-gallery");
const { selectionIssue, canPair, eligibleCommander, frontType } = require("./deck-rules");
const { CardNames } = require("./card-names");
const { HttpError } = require("./hosting");
const FORMATS = ["commander", "modern", "standard", "pioneer", "pauper"];

function summary(card, rank, issue = null) {
  return { name: card.name, label: card.name.split(" // ")[0], rank, colors: card.color_identity || [],
    image: card.image_uris?.normal || card.card_faces?.[0]?.image_uris?.normal || null, eligible: !issue, issue };
}
async function partnerCards(store, name) {
  await store.ensureReady();
  const anchor = await store.resolveCard(name);
  if (!anchor || anchor.name !== name || selectionIssue(anchor, { format: "commander", commanderOnly: true })) throw new HttpError(422, "Choose a legal primary Commander first.");
  return store.cards.filter(card => card.name !== anchor.name && !selectionIssue(card, { format: "commander" })
    && (eligibleCommander(card) || /Legendary Enchantment.*Background/i.test(frontType(card))) && canPair(anchor, card))
    .sort((a, b) => (a.edhrec_rank ?? Infinity) - (b.edhrec_rank ?? Infinity) || a.name.localeCompare(b.name));
}
async function partnerSearch(store, anchor, query) {
  return new CardNames(await partnerCards(store, anchor)).resolve(query);
}
async function cardGallery(store, { format, page, partnerFor = null }) {
  if (!FORMATS.includes(format) || !Number.isInteger(page) || page < 1 || page > (partnerFor ? 25 : 10)) throw new HttpError(400, "Choose a supported format and an available card page.");
  if (partnerFor) {
    if (format !== "commander") throw new HttpError(400, "Partner selection requires Commander.");
    const pool = await partnerCards(store, partnerFor), pages = Math.max(1, Math.ceil(pool.length / 10));
    if (page > pages) throw new HttpError(400, "Partner page does not exist.");
    return { page, pages, total: pool.length, cards: pool.slice((page - 1) * 10, page * 10).map((card, i) => summary(card, (page - 1) * 10 + i + 1)), source: null };
  }
  if (format === "commander") return rankedCommanders(store, page);
  const data = snapshot.formats[format];
  if (!data || data.cards.length !== 100 || new Set(data.cards).size !== 100) throw new HttpError(503, "The format ranking has not been prepared.");
  await store.ensureReady();
  const cards = [];
  for (const [i, name] of data.cards.slice((page - 1) * 10, page * 10).entries()) {
    const card = await store.resolveCard(name), exact = card?.name === name;
    cards.push(exact ? summary(card, (page - 1) * 10 + i + 1, selectionIssue(card, { format }))
      : { name, label: name, rank: (page - 1) * 10 + i + 1, colors: [], image: null, eligible: false, issue: "Not available in the current card catalog." });
  }
  return { page, pages: 10, total: 100, cards, source: data.source, capturedAt: snapshot.capturedAt, metric: data.metric, completeTop100Coverage: data.completeTop100Coverage };
}
module.exports = { cardGallery, partnerCards, partnerSearch };

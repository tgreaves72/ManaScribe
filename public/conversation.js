(function(root) {
  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
  function money(value) {
    if (value == null || value === "" || typeof value === "boolean" || !Number.isFinite(Number(value))) return "Price unavailable";
    return `$${Number(value).toFixed(2)}`;
  }
  function cardImage(card) { return card?.image_uris?.normal || card?.image_uris?.large || card?.card_faces?.[0]?.image_uris?.normal || ""; }
  function request(name, intent, format) {
    if (!name || !["recommend_card", "build_deck"].includes(intent)) throw new Error("Select a card and supported action.");
    if (!["commander", "modern", "standard", "pioneer", "pauper"].includes(format)) throw new Error("Choose a supported format.");
    return { anchorName: name, intent, format, message: intent === "build_deck" ? `Give me a deck based around ${name}.` : `Give me a card that works well with ${name}.` };
  }
  function selection(name, format, { minimum = null, totalBudget = minimum, landCount = format === "commander" ? 37 : 24, canPartner = false, partner = null } = {}) {
    const priced = typeof minimum === "number" && Number.isFinite(minimum) && minimum >= 0;
    return `<p class="selection-question">Let’s build around ${escapeHtml(name)}${partner ? ` and ${escapeHtml(partner)}` : ""}. What can we spend, and how many lands?</p>
      ${priced ? `<label class="build-prompt-label" for="totalBudget">Total purchase budget ($) <small>${money(minimum)} (minimum)</small></label>
      <input class="build-prompt-input" id="totalBudget" type="number" min="${minimum.toFixed(2)}" max="10000" step="0.01" value="${Number(totalBudget ?? minimum).toFixed(2)}" form="chatForm" required aria-describedby="buildBudgetNote">` : '<p class="invalid-text">This card has no tracked USD price. A purchase budget cannot be verified until its price is available.</p>'}
      <label class="build-prompt-label" for="landCount">Lands</label><input class="build-prompt-input land-input" id="landCount" type="number" min="20" max="${format === "commander" ? 48 : 32}" value="${landCount}" form="chatForm" required>
      ${priced ? '<p id="buildBudgetNote" class="build-budget-note">The minimum covers your selected card only. Raise it to cover the rest of the deck. Prices exclude shipping and tax.</p>' : ""}
      <div class="start-actions">${canPartner && format === "commander" ? `<button type="button" class="partner-pick" data-pick-partner><span class="icon icon-plus" aria-hidden="true"></span>${partner ? "Change second Commander" : "Choose a second Commander"}</button>${partner ? '<button type="button" data-remove-partner>Use one Commander</button>' : ""}` : ""}
      <button type="button" data-build-confirm data-anchor="${escapeHtml(name)}" data-unavailable="${!priced}" ${!priced ? "disabled" : ""}><span class="icon icon-layers" aria-hidden="true"></span>Build a deck</button></div>`;
  }
  function recommendation(payload) {
    const rec = payload.result.recommendation, card = rec.card, image = cardImage(card);
    const price = card.cheapest_usd, limit = payload.constraints?.maxPrice ?? payload.result.constraints?.maxPrice;
    const known = typeof price === "number" && Number.isFinite(price) && price > 0;
    const reason = (rec.reasons || []).find(value => typeof value === "string" && value.trim());
    const source = /^https:\/\/scryfall\.com\/card\//.test(card.scryfall_uri || "") ? card.scryfall_uri : "";
    const date = Date.parse(card.price_updated_at);
    const priceDate = Number.isFinite(date) ? new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Date unavailable";
    const format = String(payload.format || "");
    const legal = card.legalities?.[format] === "legal";
    const evidence = (payload.response?.synergySummary || []).filter(value => typeof value === "string");
    return `<section class="card-recommendation" aria-label="Card recommendation">
      <div class="recommendation-summary">
        ${/^https:\/\/cards\.scryfall\.io\//.test(image) ? `<button type="button" class="recommendation-art-button" data-inspect-name="${escapeHtml(card.name)}" aria-label="Inspect ${escapeHtml(card.name)}"><img class="recommendation-art" src="${escapeHtml(image)}" alt="${escapeHtml(card.name)}" width="488" height="680" decoding="async"></button>` : ""}
        <div class="recommendation-heading"><p class="recommendation-context">With ${escapeHtml(payload.anchor.name)}</p><h3>${escapeHtml(card.name)}</h3>
          <p class="recommendation-price">${known ? money(price) : "Price unavailable"}${known ? '<span>USD</span>' : ""}</p>
          <p class="recommendation-limit">${known && Number.isFinite(limit) ? `${Number(price) <= limit ? "Within" : "Above"} your ${money(limit)} per-card limit` : "Price coverage incomplete"}</p>
        </div>
      </div>
      ${reason ? `<div class="recommendation-fit"><span>Strategy estimate</span><p>${escapeHtml(reason)}</p></div>` : ""}
      <button type="button" class="inspect-recommendation" data-inspect-name="${escapeHtml(card.name)}"><span class="icon icon-book-open" aria-hidden="true"></span>Inspect card</button>
      <details class="recommendation-evidence"><summary>Oracle text &amp; sources</summary>
        <h4>Oracle text</h4><p class="oracle-text">${escapeHtml(card.oracle_text || "No Oracle text supplied.")}</p>
        ${evidence.length ? `<h4>Selected evidence</h4><ul>${evidence.map(point => `<li>${escapeHtml(point)}</li>`).join("")}</ul>` : ""}
        ${payload.response?.text ? `<p>${escapeHtml(payload.response.text)}</p>` : ""}
        ${payload.response?.budgetSummary ? `<p>${escapeHtml(payload.response.budgetSummary)}</p>` : ""}
        <p>Price date: ${escapeHtml(priceDate)}. Shipping, tax and inventory are not included.</p>
        ${source ? `<a href="${escapeHtml(source)}" target="_blank" rel="noopener noreferrer">Scryfall printing</a>` : ""}
        <dl class="recommendation-facts"><div><dt>Format legality</dt><dd>${legal ? `${escapeHtml(format)}: legal in the catalog snapshot` : "Not verified"}</dd></div>
        <div><dt>Ranking</dt><dd>Heuristic, not a proven optimum</dd></div>
        ${payload.model?.used ? `<div><dt>Model</dt><dd>${escapeHtml(payload.model.name)}</dd></div>` : ""}</dl>
      </details>
    </section>`;
  }
  const api = { escapeHtml, money, cardImage, request, selection, recommendation };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JankBotConversation = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

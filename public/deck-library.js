(function(root) {
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const artURL = value => /^https:\/\/cards\.scryfall\.io\/[a-z0-9_./-]+(?:\?[0-9]+)?$/i.test(value || "") ? value : "";
  function colorClass(card) {
    const colors = [...new Set(card.color_identity || [])].filter(color => "WUBRG".includes(color));
    return colors.length > 1 ? "multicolor" : colors[0] || "colorless";
  }
  function mana(cost = "") {
    return (cost.match(/\{[^}]+\}/g) || []).map(symbol => {
      const token = symbol.slice(1, -1), name = token === "½" ? "HALF" : token === "∞" ? "INFINITY" : token.replaceAll("/", "");
      return /^[A-Z0-9_]+$/.test(name) ? `<img class="mana-pip" src="mana/${name}.svg" width="18" height="18" alt="${escape(symbol)}" loading="lazy">` : `<span>${escape(symbol)}</span>`;
    }).join("");
  }
  function groupCards(cards) {
    const grouped = new Map();
    cards.forEach((item, index) => {
      const name = item.card.name;
      if (!grouped.has(name)) grouped.set(name, { item, index, count: 0 });
      grouped.get(name).count++;
    });
    return [...grouped.values()];
  }
  function title(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 240 || /[\x00-\x1f\x7f]/.test(value)) throw new Error("Use a deck name of 1 to 240 characters without control characters.");
    return value.trim();
  }
  function box(deck) {
    const image = artURL(deck.art);
    return `<article class="deck-box" data-deck-id="${escape(deck.id)}">
      <button type="button" class="deck-box-open" data-open-deck="${escape(deck.id)}" aria-label="Edit ${escape(deck.title)}">
        <span class="deck-box-lid">${image ? `<img src="${escape(image)}" alt="" loading="lazy" decoding="async">` : '<span class="deck-art-unavailable">Artwork unavailable</span>'}</span>
        <span class="deck-box-cards" aria-hidden="true"></span>
        <span class="deck-box-front">${image ? `<img src="${escape(image)}" alt="" loading="lazy" decoding="async">` : ""}<span>${escape(deck.anchor)}</span></span>
      </button>
      <div class="deck-box-title"><h3>${escape(deck.title)}</h3><button type="button" class="icon-button" data-rename-deck="${escape(deck.id)}" aria-label="Rename ${escape(deck.title)}" title="Rename deck"><span class="icon icon-pencil-line" aria-hidden="true"></span></button></div>
      <p class="deck-box-meta"><span>${escape(deck.format)}</span><span>${Number(deck.count)} cards</span><span class="deck-colors" aria-label="Color identity">${(deck.colorIdentity || []).map(color => mana(`{${color}}`)).join("")}</span></p>
    </article>`;
  }
  const api = { artURL, colorClass, mana, groupCards, title, box };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ManaScribeDecks = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

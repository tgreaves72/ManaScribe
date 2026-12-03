const state = {
  lastPayload: null,
  activeCards: [],
  selectedIndex: null,
  history: [],
  busy: false,
  chosenName: null,
  chosenExact: false,
  chosenPartner: null, chosenCard: null, partnerCard: null, canPartner: false, partnerPicking: false, commanderPage: 1, galleryPages: 10, galleryLoaded: false,
  revision: 0,
  recent: [],
  constraints: { owned: {}, locked: [], excluded: [] },
  undo: [], redo: [], proposal: null,
  page: "builder", editingSavedId: null, draftDirty: false, draftSaving: false, draftValidationPending: false, libraryDecks: [], libraryEpoch: 0,
  editor: {
    cards: [],
    validation: null,
    dirty: false
  }
};

const $ = selector => document.querySelector(selector);

const messages = $("#messages");
const input = $("#messageInput");
const form = $("#chatForm");
const suggestions = $("#suggestions");
const editorDialog = $("#deckEditor");
const editorAddInput = $("#editorAddInput");
const editorSuggestions = $("#editorSuggestions");

async function apiFetch(url, options) {
  const account = JankBotAccess.accountId();
  const response = await ManaScribeHttp.request(ManaScribePaths.api(url), { ...options,
    headers: { ...options?.headers, ...(account ? { "X-ManaScribe-Account": account } : {}) } });
  if (response.status === 401) {
    void JankBotAccess.lock();
    throw new Error(JankBotAccess.mode === "public" ? "Your visitor session expired. Try again." : "Your session expired. Sign in to Mana Scribe to continue.");
  }
  return response;
}

const { money, escapeHtml, cardImage } = JankBotConversation;

function addMessage(role, html) {
  $("#opening").hidden = true;
  const article = document.createElement("article");
  article.className = `message ${role}`;
  article.setAttribute("aria-label", role === "user" ? "You" : "Mana Scribe");
  article.innerHTML = `
    <div class="avatar${role === "assistant" ? " ajani-avatar" : ""}">${role === "user" ? "You" : '<img src="art-ajani.jpg" alt="Ajani portrait" width="52" height="52" decoding="async">'}</div>
    <div class="bubble">${html}</div>
  `;
  messages.append(article);
  messages.scrollTop = messages.scrollHeight;
  return article;
}

function allCardsFromResult(result) {
  if (!result) return [];
  if (result.kind === "single_card") return [result.recommendation, ...result.alternatives];
  return result.cards;
}

function deckNames() {
  return state.activeCards.map(item => item.card.name);
}

function summarizeResultTitle(payload) {
  const result = payload.result;
  return result.kind !== "single_card"
    ? `${payload.anchor.name} deck`
    : `${result.recommendation.card.name} with ${payload.anchor.name}`;
}

function renderHealth(data) {
  state.metadata = data.cache;
}

async function loadHealth() {
  try {
    const response = await apiFetch("/api/health");
    if (!response.ok) throw new Error("Service unavailable");
    renderHealth(await response.json());
    if (state.lastPayload) renderMetrics(state.lastPayload.result);
  } catch { storageStatus("The card service is unavailable. Try again shortly.", true); }
}

function storageStatus(message, error = false) {
  $("#cloudStatus").textContent = error ? message : "";
  $("#cloudStatus").hidden = !error;
  if (!error && message) $("#requestStatus").textContent = message;
}

function renderHero(item) {
  const card = item?.card || item;
  if (!card) return;
  closeMechanic();
  state.inspectCard = card;
  const image = cardImage(card);
  const roles = ManaScribeMechanics.buttons(item.roles || []);
  $("#heroCard").innerHTML = `
    ${image && /^https:\/\/cards\.scryfall\.io\//.test(image) ? `<img class="card-art" src="${escapeHtml(image)}" alt="${escapeHtml(card.name)}" width="488" height="680" decoding="async">` : `<div class="card-art-placeholder">No card image</div>`}
    <div>
      <h2 tabindex="-1">${escapeHtml(card.name)}</h2>
      <p>${escapeHtml(card.type_line || "")}</p>
      <div class="hero-meta">
        <strong>${money(card.cheapest_usd)}</strong>
        <span class="hero-mana" aria-label="Mana cost">${ManaScribeDecks.mana(card.mana_cost || card.card_faces?.[0]?.mana_cost || "")}</span>
      </div>
      <div class="synergy-display" title="Heuristic synergy signal from card interactions, not a win probability"><span>Synergy</span><strong>${Number.isFinite(item.synergy) ? `${Math.round(item.synergy * 100)}%` : item.roles?.includes("commander") ? "Commander" : "Not scored"}</strong>${Number.isFinite(item.synergy) ? `<meter min="0" max="1" value="${Math.max(0, Math.min(1, item.synergy))}" aria-label="Heuristic synergy">${Math.round(item.synergy * 100)}%</meter>` : ""}</div>
      <div class="role-tags">${roles}</div>
    </div>
  `;
  $("#selectedPrice").textContent = money(card.cheapest_usd);
  $("#lockSelected").disabled = item.roles?.includes("commander") || state.lastPayload?.result.kind !== "commander_deck" || !state.activeCards.some(item => item.card.name === card.name);
  $("#lockSelected").checked = state.constraints.locked.includes(card.name) || item.roles?.includes("commander");
  $("#excludeSelected").disabled = Boolean(item.roles?.includes("commander"));
  $("#excludeSelected").checked = state.constraints.excluded.includes(card.name);
  $("#explainSelected").disabled = false;
}

const mechanicPopover = $("#mechanicPopover");
let mechanicTrigger;
function closeMechanic() {
  mechanicTrigger?.setAttribute("aria-expanded", "false");
  if (mechanicPopover.matches(":popover-open")) mechanicPopover.hidePopover();
}
$("#heroCard").addEventListener("click", event => {
  const button = event.target.closest("[data-mechanic]"); if (!button) return;
  const mechanic = ManaScribeMechanics.get(button.dataset.mechanic); if (!mechanic) return;
  if (mechanicTrigger === button && mechanicPopover.matches(":popover-open")) { closeMechanic(); return; }
  closeMechanic(); mechanicTrigger = button;
  $("#mechanicTitle").textContent = mechanic.label; $("#mechanicDescription").textContent = mechanic.text;
  const bounds = button.getBoundingClientRect(), width = Math.min(320, innerWidth - 24);
  mechanicPopover.style.width = `${width}px`; mechanicPopover.style.left = `${Math.max(12, Math.min(bounds.left, innerWidth - width - 12))}px`;
  mechanicPopover.showPopover();
  const height = mechanicPopover.getBoundingClientRect().height;
  mechanicPopover.style.top = `${Math.max(12, Math.min(bounds.bottom + 10 + height <= innerHeight - 12 ? bounds.bottom + 10 : bounds.top - height - 10, innerHeight - height - 12))}px`;
  button.setAttribute("aria-expanded", "true"); $("#closeMechanic").focus({ preventScroll: true });
});
$("#closeMechanic").addEventListener("click", closeMechanic);
mechanicPopover.addEventListener("toggle", event => {
  if (event.newState === "closed") {
    mechanicTrigger?.setAttribute("aria-expanded", "false");
    if (mechanicPopover.contains(document.activeElement)) mechanicTrigger?.focus({ preventScroll: true });
  }
});
window.addEventListener("resize", closeMechanic);
window.addEventListener("scroll", event => { if (!mechanicPopover.contains(event.target)) closeMechanic(); }, true);

function renderCurve(curve = {}) {
  const max = Math.max(1, ...Object.values(curve).map(Number));
  $("#curve").innerHTML = Array.from({ length: 8 }, (_, i) => {
    const count = Number(curve[String(i)] || 0);
    const label = i === 7 ? "7+" : String(i);
    const height = Math.max(4, (count / max) * 48);
    return `
      <div class="bar">
        <div class="bar-fill" style="height:${height}px" title="${count} cards"></div>
        <span>${label}</span>
      </div>
    `;
  }).join("");
}

function renderComboEvidence(result) {
  const analysis = result.comboAnalysis;
  if (!analysis) return "<p>Published combo checks have not run for this list.</p>";
  if (analysis.status !== "card_presence_only") return "<p>Published combo evidence is unavailable for this list. No combo conclusion is shown.</p>";
  const zones = { B: "battlefield", H: "hand", G: "graveyard", E: "exile", L: "library", C: "command zone" };
  return `<p>${analysis.matchedCount} published variants match card quantities; showing ${analysis.shown}. Card presence does not verify board state or prerequisites.</p><p>${escapeHtml(analysis.scope)}</p>` + (result.combos || []).map(combo =>
    `<details><summary>${escapeHtml(combo.produces.join(", "))}</summary><ul>${combo.uses.map(use => `<li>${use.quantity} ${escapeHtml(use.name)}: ${escapeHtml((use.zones || []).map(zone => zones[zone] || zone).join(" or "))}${use.mustBeCommander ? "; must be a commander" : ""}${use.state ? `; ${escapeHtml(use.state)}` : ""}</li>`).join("")}</ul><p class="oracle-text">${escapeHtml(combo.prerequisites.join("\n"))}</p><p class="oracle-text">${escapeHtml(combo.description)}</p>${/^https:\/\/commanderspellbook\.com\/combo\//.test(combo.source) ? `<a href="${escapeHtml(combo.source)}" target="_blank" rel="noopener noreferrer">Commander Spellbook</a>` : ""}</details>`).join("");
}

function renderMetrics(result) {
  const isDeck = result.kind !== "single_card";
  const total = isDeck ? result.totalEstimatedUsd : result.recommendation.card.cheapest_usd;
  $("#totalPrice").textContent = money(total);
  $("#deckSize").textContent = isDeck ? result.cards.length : "1";
  renderValidity(isDeck ? result.validation.ok : true, isDeck ? result.validation.errors?.join(" ") || result.validation.scope : "Format legal");
  renderCurve(isDeck ? result.curve : { [Math.min(7, Math.floor(result.recommendation.card.cmc || 0))]: 1 });
  $("#priceCoverage").textContent = ""; $("#priceCoverage").hidden = true;
  $("#deckHealth").innerHTML = isDeck ? `<h3>Nonland roles</h3><dl class="role-counts">${Object.entries(result.quality?.targets || {}).map(([role, target]) => `<div><dt>${escapeHtml(role)}</dt><dd>${Number(result.roleCounts?.[role] || 0)} / ${target}</dd></div>`).join("")}</dl><h3>Mana sources</h3><p>${Object.entries(result.mana?.sources || {}).map(([color, count]) => `${escapeHtml(color)}: ${Number(count)}`).join(" · ")}</p><p>${escapeHtml(result.mana?.note || "Source analysis unavailable.")}</p><p>Bracket compatibility is not certified.</p><h3>Published combo evidence</h3>${renderComboEvidence(result)}` : "";
}

function renderValidity(valid, details = "", target = "#validity") {
  const badge = $(target), pending = valid === null;
  badge.className = `validation-badge ${pending ? "pending" : valid ? "valid" : "invalid"}`;
  badge.innerHTML = `<span class="icon icon-${valid === false ? "x" : "check"}" aria-hidden="true"></span>`;
  badge.title = pending ? "Checking deck rules" : valid ? "Deck valid" : details || "Deck is not valid";
  badge.setAttribute("aria-label", badge.title);
}

function renderDeck() {
  const query = $("#deckFilter").value.toLowerCase(), grouped = new Map(), groupMode = $("#deckGroup").value;
  const unique = new Map();
  state.activeCards.forEach((item, index) => { const name = item.card.name; if (!unique.has(name)) unique.set(name, { item, index, count: 0 }); unique.get(name).count++; });
  let rows = [...unique.values()].filter(({ item }) => `${item.card.name} ${item.card.type_line} ${(item.roles || []).join(" ")}`.toLowerCase().includes(query));
  const sort = $("#deckSort").value;
  rows.sort((a, b) => (sort === "name" ? a.item.card.name.localeCompare(b.item.card.name) : sort === "price" ? (a.item.card.cheapest_usd ?? Infinity) - (b.item.card.cheapest_usd ?? Infinity) : sort === "mana" ? a.item.card.cmc - b.item.card.cmc : b.item.score - a.item.score) || a.item.card.name.localeCompare(b.item.card.name));
  for (const row of rows) {
    const type = row.item.roles?.includes("commander") ? "Commanders" : ["Land", "Creature", "Instant", "Sorcery", "Planeswalker", "Artifact", "Enchantment", "Battle"].find(type => (row.item.card.card_faces?.[0]?.type_line || row.item.card.type_line).includes(type)) || "Other";
    const group = groupMode === "type" ? type : groupMode === "role" ? row.item.roles?.[0] || "Other" : "Cards";
    if (!grouped.has(group)) grouped.set(group, []); grouped.get(group).push(row);
  }
  const sections = [...grouped];
  sections.sort(([a], [b]) => a === "Commanders" ? -1 : b === "Commanders" ? 1 : a.localeCompare(b));
  $("#decklist").innerHTML = sections.map(([group, entries]) => `<section class="deck-group"><h3>${escapeHtml(group)} <span>${entries.reduce((sum, row) => sum + row.count, 0)}</span></h3>${entries.map(({ item, index, count }) => {
    const card = item.card || item;
    const locked = commanderNames().includes(card.name) || state.constraints.locked.includes(card.name);
    const art = ManaScribeDecks.artURL(card.image_uris?.art_crop || card.card_faces?.[0]?.image_uris?.art_crop);
    return `<div class="arena-row color-${ManaScribeDecks.colorClass(card)}${state.page === "editor" ? " editable" : ""}"><button type="button" class="arena-card${index === state.selectedIndex ? " selected" : ""}" data-index="${index}" aria-label="Inspect ${escapeHtml(card.name)}, ${count} ${count === 1 ? "copy" : "copies"}" aria-pressed="${index === state.selectedIndex}">${art ? `<img class="arena-strip" src="${escapeHtml(art)}" alt="" loading="lazy" decoding="async">` : ""}<span class="arena-quantity">${count}</span><span class="arena-card-name">${escapeHtml(card.name)}</span><span class="arena-mana">${ManaScribeDecks.mana(card.mana_cost || card.card_faces?.[0]?.mana_cost || "")}</span></button>${state.page === "editor" ? `<button type="button" class="arena-remove icon-button" data-draft-remove="${index}" aria-label="Remove one ${escapeHtml(card.name)}" title="${locked ? "Commander or locked card" : "Remove one copy"}" ${locked || state.busy || state.draftSaving ? "disabled" : ""}><span class="icon icon-x" aria-hidden="true"></span></button>` : ""}</div>`;
  }).join("")}</section>`).join("") || '<p class="empty-history">No matching cards.</p>';
}

function updateBuildActions() {
  $("#saveWorkspace").disabled = state.busy || Boolean(state.jobId) || state.savingBuild || !state.lastPayload;
}
async function persistHistory() {
  const destination = JankBotStorage.mode === "browser" ? "this browser" : "your account";
  storageStatus("");
  try { await JankBotStorage.saveHistory(state.history); storageStatus(`Saved to ${destination}`); }
  catch (error) { storageStatus(`Not saved: ${ManaScribeHttp.message(error)}`, true); throw error; }
}

function selectCard(index) {
  if (!state.activeCards[index]) return;
  state.selectedIndex = index;
  renderHero(state.activeCards[index]);
  for (const button of $("#decklist").querySelectorAll("[data-index]")) {
    button.classList.toggle("selected", Number(button.dataset.index) === index);
    button.setAttribute("aria-pressed", String(Number(button.dataset.index) === index));
  }
}

function setActivePayload(payload, { addToHistory = true, trackUndo = true } = {}) {
  if (state.lastPayload && trackUndo) { state.undo.push(structuredClone(state.lastPayload)); state.undo = state.undo.slice(-20); state.redo = []; }
  state.revision++;
  state.lastPayload = payload;
  $("#opening").hidden = true;
  document.body.dataset.hasResult = "true";
  document.body.dataset.resultKind = payload.result.kind;
  state.chosenName = payload.anchor.name;
  state.chosenExact = true;
  $("#workshopTitle").textContent = payload.anchor.name;
  $("#chosenAnchor").hidden = false;
  document.querySelector(".chat-panel").classList.add("has-selection");
  $("#formatPicker").hidden = true;
  $("#deckSectionTitle").textContent = payload.result.kind === "single_card" ? "Suggested cards" : "Decklist";
  document.querySelector(".chart-section h2").textContent = payload.result.kind === "single_card" ? "Card tools" : "Mana curve";
  $("#exportButton").setAttribute("aria-label", payload.result.kind === "single_card" ? "Export suggested cards" : "Export deck");
  $("#exportButton").title = payload.result.kind === "single_card" ? "Export suggested cards" : "Export deck";
  $("#format").value = payload.format || "commander";
  const constraints = { ...(payload.constraints || payload.result.constraints || getConstraints()),
    partner: payload.result.kind === "commander_deck" ? payload.result.commanders?.[1]?.name || null : null };
  payload.constraints = constraints;
  writeConstraints(constraints);
  state.activeCards = allCardsFromResult(payload.result);
  state.selectedIndex = 0;
  renderMetrics(payload.result);
  renderDeck();
  selectCard(0);
  $("#exportButton").disabled = false;
  $("#editDeckButton").disabled = payload.result.kind !== "commander_deck";
  $("#undoButton").disabled = !state.undo.length; $("#redoButton").disabled = !state.redo.length;

  if (state.editingSavedId) {
    if (addToHistory) { state.draftDirty = true; state.draftValidationPending = false; }
    renderDraftStatus();
  } else if (addToHistory) {
    const title = summarizeResultTitle(payload);
    const id = crypto.randomUUID(); payload.cloudId = id;
    state.history.unshift({
      id,
      title,
      subtitle: `${payload.result.kind === "commander_deck" ? payload.result.cards.length : 1} cards`,
      payload: structuredClone(payload)
    });
    state.history = state.history.slice(0, 8);
    updateBuildActions();
    void persistHistory().catch(error => addMessage("assistant", `<p>${escapeHtml(error.message)}</p>`));
  }
}

function completeChat(pending, payload) {
  if (payload.kind === "question") { pending.querySelector(".bubble").textContent = payload.message; return; }
  if (payload.kind === "clarification") {
    const choices = payload.resolution.suggestions || [];
    pending.clarification = payload;
    pending.querySelector(".bubble").innerHTML = `
      <p>${choices.length ? "Which card did you mean?" : "I couldn't find a matching card in the archive."}</p>
      <p class="query-note">${escapeHtml(payload.resolution.query)}</p>
      <div class="card-choices">${choices.map((card, index) => `<button type="button" class="card-choice" data-confirm-index="${index}">
        ${/^https:\/\/cards\.scryfall\.io\//.test(card.image) ? `<img src="${escapeHtml(card.image)}" width="44" height="61" alt="" loading="lazy">` : ""}
        <span><strong>${escapeHtml(card.name)}</strong><small>${escapeHtml(card.type_line || "")}</small></span><span>${money(card.price)}</span>
      </button>`).join("")}</div>`;
    input.value = payload.message;
    return;
  }
  pending.querySelector(".bubble").innerHTML = formatAssistant(payload);
  if (pending.freshSelection && state.activeStep) { state.activeStep.dataset.complete = "true"; for (const button of state.activeStep.querySelectorAll("button")) button.disabled = true; }
  state.recent.push({ role: "assistant", content: payload.response.text.slice(0, 700) }); state.recent = state.recent.slice(-6);
  $("#requestStatus").textContent = "Assistant response ready.";
  if (payload.kind === "analysis") return;
  if (payload.kind === "proposal") { openProposal(payload); return; }
  if (payload.result.kind === "single_card" && state.lastPayload && state.lastPayload.result.kind !== "single_card" && !pending.freshSelection) {
    const choices = [payload.result.recommendation, ...payload.result.alternatives];
    const holder = document.createElement("div"); holder.className = "recommendation-choices";
    holder.innerHTML = choices.map(item => `<button type="button" data-inspect-name="${escapeHtml(item.card.name)}">${escapeHtml(item.card.name)} · ${money(item.card.cheapest_usd)}</button>`).join("");
    pending.querySelector(".bubble").append(holder); revealMessage(pending); return;
  }
  if (payload.baseRevision !== undefined && payload.baseRevision !== state.revision && payload.result.kind === "commander_deck") { payload.baseRevision = state.revision - 1; openProposal(payload); return; }
  setActivePayload(payload);
  revealMessage(pending);
}

function revealMessage(article) {
  if (!messages.getClientRects().length) return;
  messages.scrollTop += article.getBoundingClientRect().top - messages.getBoundingClientRect().top - 12;
}

function formatAssistant(payload) {
  const result = payload.result;
  const modelLine = payload.model?.used
    ? `<small>${escapeHtml(payload.model.name)} &middot; ${payload.response.grounding === "evidence_selected" ? "Evidence-selected" : "Scryfall"}${payload.timing?.totalMs ? ` &middot; ${(payload.timing.totalMs / 1000).toFixed(1)}s` : ""}</small>`
    : `<small>Validated result.</small>`;
  const correction = payload.resolution?.status === "corrected" ? `<p class="correction-note">Using <strong>${escapeHtml(payload.resolution.name)}</strong> for &ldquo;${escapeHtml(payload.resolution.query)}&rdquo;.</p>` : "";
  const explanation = `<p>${escapeHtml(payload.response.text)}</p>${payload.response.synergySummary?.length ? `<ul>${payload.response.synergySummary.map(point => `<li>${escapeHtml(point)}</li>`).join("")}</ul>` : ""}${payload.response.budgetSummary ? `<p>${escapeHtml(payload.response.budgetSummary)}</p>` : ""}`;
  if (result.kind === "analysis") return `${explanation}<div class="analysis-cards">${result.cards.map(item => `<strong>${escapeHtml(item.card.name)} · ${money(item.card.cheapest_usd)}</strong><p class="oracle-text">${escapeHtml(item.card.oracle_text)}</p>`).join("")}</div>${modelLine}`;
  if (result.kind === "single_card") {
    return correction + JankBotConversation.recommendation(payload);
  }
  return `
    ${correction}
    ${explanation}
    <p><strong>${escapeHtml(payload.anchor.name)}</strong> - ${result.cards.length} cards - ${money(result.totalEstimatedUsd)}</p>
    ${modelLine}
  `;
}

const autocompleteRequests = new WeakMap();
let commanderGalleryRequest;
function renderCommanderPagination() {
  const page = state.commanderPage;
  const button = (target, label, icon, unavailable = false) => `<button type="button" data-commander-page="${target}" data-unavailable="${unavailable}" aria-label="${label}" ${state.galleryLoading || state.busy || unavailable ? "disabled" : ""}>${icon ? `<span class="icon icon-${icon}" aria-hidden="true"></span>` : label}</button>`;
  $("#commanderPagination").innerHTML = button(page - 1, "Previous commander page", "arrow-left", page === 1)
    + Array.from({ length: state.galleryPages }, (_, index) => `<button type="button" data-commander-page="${index + 1}" aria-label="Page ${index + 1}" ${index + 1 === page ? 'aria-current="page"' : ""} ${state.galleryLoading || state.busy ? "disabled" : ""}>${index + 1}</button>`).join("")
    + button(page + 1, "Next card page", "arrow-right", page === state.galleryPages);
}
async function loadCommanderGallery(page) {
  if (state.busy || state.page !== "builder") return;
  const format = $("#format").value, partnerFor = state.partnerPicking ? state.chosenName : null;
  commanderGalleryRequest?.abort();
  const controller = new AbortController(); commanderGalleryRequest = controller;
  state.commanderPage = page; state.galleryLoaded = false; state.galleryLoading = true;
  $("#commanderGallery").innerHTML = ""; $("#commanderGalleryStatus").textContent = partnerFor ? "Loading legal partners..." : "Loading popular cards...";
  $("#retryCommanderGallery").hidden = true; $("#commanderExamples").setAttribute("aria-busy", "true"); renderCommanderPagination();
  try {
    const params = new URLSearchParams({ format, page }); if (partnerFor) params.set("partnerFor", partnerFor);
    const response = await apiFetch(`/api/gallery?${params}`, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The commander gallery could not load.");
    if (controller.signal.aborted || $("#format").value !== format || state.page !== "builder" || partnerFor !== (state.partnerPicking ? state.chosenName : null)) return;
    if (data.page !== page || !Number.isInteger(data.pages) || !Array.isArray(data.cards) || data.cards.length > 10 || !partnerFor && (data.pages !== 10 || data.cards.length !== 10)) throw new Error("The card gallery response is incomplete.");
    state.galleryPages = data.pages;
    $("#commanderGalleryTitle").textContent = partnerFor ? "Legal partners" : format === "commander" ? "Popular Commanders" : `Popular ${$("#format").selectedOptions[0].textContent} cards`;
    const source = $("#gallerySource"); source.hidden = !data.source;
    if (data.source) { source.href = data.source; source.textContent = format === "commander" ? "EDHREC rankings" : "MTGGoldfish usage"; }
    $("#commanderGallery").innerHTML = data.cards.map(card => `<button type="button" class="commander-choice ranked-commander" data-commander="${escapeHtml(card.name)}" ${card.partner ? `data-partner="${escapeHtml(card.partner)}"` : ""} data-ineligible="${!card.eligible}" aria-label="${card.eligible ? "Choose" : "Unavailable:"} ${escapeHtml(card.name)}${card.partner ? ` with ${escapeHtml(card.partner)}` : ""}" ${!card.eligible ? "disabled" : ""}>
      <span class="commander-art">${/^https:\/\/cards\.scryfall\.io\//.test(card.image || "") ? `<img src="${escapeHtml(card.image)}" alt="" width="488" height="680" loading="lazy" decoding="async">` : '<span class="commander-no-art">Image unavailable</span>'}</span>
      <span class="commander-name">${escapeHtml(card.label)}</span><span class="commander-summary"><span class="commander-rank">#${card.rank}</span><span class="commander-colors">${(card.colors || []).map(color => ManaScribeDecks.mana(`{${color}}`)).join("")}</span></span>${card.partner ? `<small>With ${escapeHtml(card.partner)}</small>` : ""}${card.issue ? `<small class="commander-ineligible">${escapeHtml(card.issue)}</small>` : ""}</button>`).join("");
    $("#commanderGalleryStatus").textContent = data.total ? `${(page - 1) * 10 + 1}-${Math.min(page * 10, data.total)} of ${data.total}` : "No legal partners are available.";
    state.galleryLoaded = true;
  } catch (error) {
    if (error.name !== "AbortError" && commanderGalleryRequest === controller) { $("#commanderGalleryStatus").textContent = error.message; $("#retryCommanderGallery").hidden = false; }
  } finally {
    if (commanderGalleryRequest === controller) { state.galleryLoading = false; $("#commanderExamples").setAttribute("aria-busy", "false"); renderCommanderPagination(); }
  }
}
$("#commanderPagination").addEventListener("click", event => {
  const button = event.target.closest("[data-commander-page]"); if (!button || state.busy || button.disabled) return;
  void loadCommanderGallery(Number(button.dataset.commanderPage));
});
$("#retryCommanderGallery").addEventListener("click", () => void loadCommanderGallery(state.commanderPage));
function cardSearchParameters(target) {
  const format = $("#format").value;
  const commanderOnly = format === "commander" && (target.id === "commanderSearch"
    || target === input && /\bdeck\b/i.test(input.value));
  const params = new URLSearchParams({ format, purpose: commanderOnly ? "commander" : "card" });
  if (target.id === "commanderSearch" && state.partnerPicking) params.set("partnerFor", state.chosenName);
  return params;
}
async function autocompleteInto(target, menu, fragment) {
  autocompleteRequests.get(menu)?.abort();
  const controller = new AbortController();
  autocompleteRequests.set(menu, controller);
  const original = target.value;
  if (fragment.trim().length < 2) {
    menu.style.display = "none";
    return;
  }
  const scope = cardSearchParameters(target).toString();
  const response = await apiFetch(`/api/autocomplete?${scope}&q=${encodeURIComponent(fragment.trim())}`, { signal: controller.signal });
  if (!response.ok) throw new Error("Card suggestions are unavailable.");
  const data = await response.json();
  if (controller.signal.aborted || target.value !== original || scope !== cardSearchParameters(target).toString()) return;
  if (!data.data?.length) {
    menu.style.display = "none";
    if (target.id === "commanderSearch") $("#anchorError").textContent = $("#format").value === "commander" ? "No legal Commanders found." : "No legal cards found in this format.";
    return;
  }
  if (target.id === "commanderSearch") $("#anchorError").textContent = "";
  menu.innerHTML = data.data.map((name, index) => `<button type="button" role="option" aria-selected="false" id="${menu.id}-${index}">${escapeHtml(name)}</button>`).join("");
  menu.setAttribute("role", "listbox");
  menu.style.display = "block";
}

function editorNames() {
  return state.editor.cards.map(item => item.card.name);
}

function renderEditorList() {
  $("#editorList").innerHTML = state.editor.cards.map((item, index) => {
    const card = item.card;
    const isCommander = commanderNames().includes(card.name) || state.constraints.locked.includes(card.name);
    return `
      <article class="editor-row">
        <button type="button" class="editor-card-select" data-editor-index="${index}">
          <strong>${escapeHtml(card.name)}</strong>
          <span>${escapeHtml(card.type_line || "")}</span>
        </button>
        <span>${money(card.cheapest_usd)}</span>
        <button type="button" class="remove-card icon-button" aria-label="Remove ${escapeHtml(card.name)}" title="${isCommander ? "Commander slot is locked" : "Remove card"}" data-remove-index="${index}" ${isCommander ? "disabled" : ""}><span class="icon icon-trash-2" aria-hidden="true"></span></button>
      </article>
    `;
  }).join("");
}

function renderEditorValidation(validationResult) {
  const validation = validationResult?.validation;
  const ok = validation?.ok === true;
  $("#editorCount").textContent = state.editor.cards.length;
  $("#editorPrice").textContent = money(validationResult?.totalEstimatedUsd ?? state.editor.cards.reduce((sum, item) => sum + (Number(item.card.cheapest_usd) || 0), 0));
  renderValidity(validation ? ok : null, validation?.errors?.join(" "), "#editorStatus");
  $("#saveEditorButton").disabled = !ok;
  $("#editorValidation").innerHTML = `
    <h3>Validation</h3>
    ${validation ? ok ? "" : '<p class="invalid-text">Resolve these issues before saving.</p>' : "<p>Make an edit to check format legality.</p>"}
    ${validation?.errors?.length ? `<ul>${validation.errors.map(error => `<li>${escapeHtml(error)}</li>`).join("")}</ul>` : ""}
  `;
}

async function validateEditor() {
  const revision = state.editor.revision;
  const payload = {
    format: state.lastPayload.format || state.lastPayload.result.format || "commander",
    commander: state.lastPayload?.anchor?.name,
    commanders: commanderNames(), constraints: getConstraints(),
    cards: editorNames()
  };
  const response = await apiFetch("/api/deck/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Deck validation failed");
  if (revision !== state.editor.revision) throw new Error("Deck changed during validation. Validate the current draft.");
  state.editor.validation = result;
  renderEditorValidation(result);
  return result;
}

async function addEditorCard(name) {
  const response = await apiFetch(`/api/card?${cardSearchParameters(editorAddInput)}&name=${encodeURIComponent(name)}`);
  const card = await response.json();
  if (!response.ok) throw new Error(card.error || "Card not found");
  state.editor.cards.push({
    card,
    roles: [],
    score: 0,
    reasons: ["manual add"]
  });
  state.editor.dirty = true;
  state.editor.validation = null;
  state.editor.revision++;
  renderEditorList();
  renderEditorValidation(null);
}

function openEditor() {
  if (!state.lastPayload || state.lastPayload.result.kind !== "commander_deck") return;
  state.editor.cards = structuredClone(state.activeCards);
  state.editor.validation = state.lastPayload.result;
  state.editor.dirty = false;
  state.editor.revision = 0;
  $("#editorTitle").textContent = `Edit ${state.lastPayload.anchor.name}`;
  editorAddInput.value = "";
  editorSuggestions.style.display = "none";
  renderEditorList();
  renderEditorValidation(state.lastPayload.result);
  editorDialog.showModal();
}

function saveEditor(validationResult) {
  const previous = state.lastPayload;
  const updated = {
    ...previous,
    result: {
      ...previous.result,
      ...validationResult,
      cards: validationResult.cards,
      mainboard: validationResult.cards.slice(commanderNames().length),
      totalEstimatedUsd: validationResult.totalEstimatedUsd,
      curve: validationResult.curve,
      roleCounts: validationResult.roleCounts,
      validation: validationResult.validation
    },
    response: {
      text: `Saved edited ${validationResult.cards.length}-card ${validationResult.format} deck around ${previous.anchor.name}.`
    }, constraints: getConstraints(), model: { used: false }
  };
  setActivePayload(updated, { addToHistory: true });
  editorDialog.close();
}

function setChatBusy(busy) {
  const waiting = busy || Boolean(state.jobId);
  $("#demoSignOut").disabled = busy;
  state.busy = busy;
  form.querySelector('[type="submit"]').disabled = waiting;
  input.disabled = waiting;
  form.setAttribute("aria-busy", String(busy));
  $("#cancelRequest").hidden = !waiting;
  $("#cancelRequest").disabled = !state.jobId;
  $("#importButton").disabled = busy;
  $("#format").disabled = waiting;
  $("#commanderSearch").disabled = waiting; $("#changeAnchor").disabled = waiting;
  for (const control of state.activeStep?.querySelectorAll("button,input") || []) control.disabled = waiting || state.activeStep.dataset.complete === "true" || control.dataset.unavailable === "true";
  document.body.classList.toggle("ai-working", busy);
  if (state.editingSavedId) { renderDraftStatus(); renderDeck(); }
  updateBuildActions();
  for (const button of $("#commanderGallery").querySelectorAll("button")) button.disabled = waiting || button.dataset.ineligible === "true";
  for (const button of $("#commanderPagination").querySelectorAll("button")) button.disabled = waiting || state.galleryLoading || button.dataset.unavailable === "true";
}

async function pollChatJob(jobId, pending) {
  state.jobId = jobId; $("#cancelRequest").disabled = false;
  state.pendingArticle = pending;
  return pollHostedJob(jobId, pending);
}

async function pollHostedJob(jobId, pending) {
  const deadline = state.jobDeadline ||= Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    const response = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (!response.ok) { const data = await ManaScribeHttp.json(response); if (response.status === 404) clearPendingJob(); throw new Error(data.error || "Cannot read request progress."); }
    const text = await response.text();
    if (text.length > 4_000_000) throw new Error("Request result exceeds the client size limit.");
    const job = JSON.parse(text);
    if (["failed", "canceled", "complete"].includes(job.status)) {
      clearPendingJob();
      if (job.status === "complete") { completeChat(pending, job.result); return; }
      throw new Error(job.status === "canceled" ? "Request canceled. No changes were applied." : job.error.message);
    }
    const stage = job.status === "queued" ? `Queued, position ${job.position}` : job.stage;
    pending.querySelector(".bubble").textContent = stage; $("#requestStatus").textContent = stage;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error("The progress window ended. No result was applied. Cancel this request before starting another.");
}

function clearPendingJob() {
  sessionStorage.removeItem("jankbot_job"); state.jobId = null; state.jobDeadline = null; state.pendingArticle = null;
}
function showJobError(pending, error) {
  const reconnect = state.jobId && (!state.jobDeadline || Date.now() < state.jobDeadline);
  pending.querySelector(".bubble").innerHTML = `<p>${escapeHtml(ManaScribeHttp.message(error))}</p>${state.jobId ? `<p>Your request may still be running. No result has been applied.</p>${reconnect ? '<button type="button" class="reconnect-job"><span class="icon icon-refresh-cw" aria-hidden="true"></span>Reconnect</button>' : ""}` : ""}`;
}
messages.addEventListener("click", async event => {
  const reconnect = event.target.closest(".reconnect-job");
  if (!reconnect || state.busy || !state.jobId) return;
  const pending = reconnect.closest(".message"); reconnect.disabled = true; setChatBusy(true);
  try { await pollChatJob(state.jobId, pending); } catch (error) { showJobError(pending, error); }
  finally { setChatBusy(false); }
});

async function sendChat({ message = input.value.trim(), anchorName, intent, displayMessage = message, fresh = false, partner, format = $("#format").value, maxPrice = getConstraints().maxPrice } = {}) {
  if (!message || state.busy || state.jobId || state.draftSaving || state.draftAdding) return;
  if (!Number.isFinite(maxPrice) || maxPrice < .25 || maxPrice > 50) { storageStatus("The per-card price cap must remain between $0.25 and $50.", true); return; }
  if (!form.reportValidity()) return;
  const constraints = getConstraints(), context = fresh ? undefined : workspaceContext();
  if (fresh) { constraints.partner = partner || null; constraints.locked = []; constraints.excluded = []; }
  state.recent.push({ role: "user", content: message.slice(0, 700) }); state.recent = state.recent.slice(-6);
  setChatBusy(true);
  input.value = "";
  suggestions.style.display = "none";
  addMessage("user", `<p>${escapeHtml(displayMessage)}</p>`);
  const pending = addMessage("assistant", `<p class="loading">Checking the archive...</p>`);
  pending.freshSelection = fresh;
  try {
    await JankBotStorage.addSearch({ message, format, maxPrice });
    const response = await apiFetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        format, maxPrice, anchorName, intent, constraints, context
      })
    });
    const accepted = await response.json();
    if (!response.ok) throw new Error(accepted.error || "Request failed");
    if (accepted.kind === "clarification") { completeChat(pending, accepted); return; }
    state.jobId = accepted.jobId; sessionStorage.setItem("jankbot_job", accepted.jobId);
    await pollChatJob(accepted.jobId, pending);
  } catch (error) {
    showJobError(pending, error);
    if (!input.value) input.value = message;
  } finally {
    setChatBusy(false);
  }
}

form.addEventListener("submit", event => { event.preventDefault(); void sendChat(); });
messages.addEventListener("click", event => {
  const button = event.target.closest("[data-confirm-index]");
  if (!button || state.busy) return;
  const request = button.closest(".message").clarification;
  const selected = request?.resolution.suggestions[Number(button.dataset.confirmIndex)];
  if (!selected) return;
  void sendChat({ message: request.message, anchorName: selected.name, intent: request.resolution.intent,
    format: request.format, maxPrice: request.maxPrice, fresh: button.closest(".message").freshSelection === true });
});
$("#opening").addEventListener("click", event => {
  const button = event.target.closest("[data-commander]");
  if (!button) return;
  chooseAnchor(button.dataset.commander);
});

let anchorSelectionRequest;
async function chooseAnchor(name) {
  if (state.busy || !name.trim()) return;
  clearTimeout(commanderTimer); autocompleteRequests.get($("#commanderSuggestions"))?.abort();
  $("#commanderSuggestions").style.display = "none";
  anchorSelectionRequest?.abort();
  const controller = new AbortController(); anchorSelectionRequest = controller;
  const scope = cardSearchParameters($("#commanderSearch")).toString();
  $("#anchorError").textContent = "Checking card eligibility...";
  try {
    const response = await apiFetch(`/api/selection?${scope}&name=${encodeURIComponent(name.trim())}`, { signal: controller.signal });
    const resolution = await response.json();
    if (controller.signal.aborted || scope !== cardSearchParameters($("#commanderSearch")).toString()) return;
    if (!response.ok) throw new Error(resolution.error || "Card eligibility could not be checked.");
    if (!resolution.card) {
      const menu = $("#commanderSuggestions");
      menu.innerHTML = (resolution.suggestions || []).map((card, index) => `<button type="button" role="option" aria-selected="false" id="${menu.id}-${index}">${escapeHtml(card.name)}</button>`).join("");
      menu.setAttribute("role", "listbox"); menu.style.display = resolution.suggestions?.length ? "block" : "none";
      throw new Error(resolution.suggestions?.length ? "Choose an eligible card from the matching names." : $("#format").value === "commander" ? "No legal Commander matches that name." : "No legal card matches that name in this format.");
    }
    name = resolution.card.name;
    if (state.partnerPicking) {
      state.partnerCard = resolution.card; state.chosenPartner = name;
      state.partnerPicking = false; document.body.dataset.pickingPartner = "false";
      $("#cancelPartnerPicker").hidden = true; $("#opening").hidden = true; $("#chosenAnchor").hidden = false;
      document.querySelector(".chat-panel").classList.add("has-selection");
      renderBuildPrompt(); return;
    }
    state.chosenCard = resolution.card; state.canPartner = resolution.canPartner === true;
  } catch (error) {
    if (error.name !== "AbortError") { $("#anchorError").textContent = error.message; $("#commanderSearch").setAttribute("aria-invalid", "true"); }
    return;
  }
  $("#anchorError").textContent = ""; $("#commanderSearch").removeAttribute("aria-invalid");
  state.chosenName = name; state.chosenExact = true;
  state.chosenPartner = null; state.partnerCard = null; state.partnerPicking = false;
  for (const button of messages.querySelectorAll('[data-start-intent], [data-build-confirm]')) button.disabled = true;
  $("#workshopTitle").textContent = state.chosenName;
  $("#chosenAnchor").hidden = false;
  document.querySelector(".chat-panel").classList.add("has-selection");
  $("#formatPicker").hidden = true;
  writeConstraints({ maxPrice: 50, totalBudget: state.chosenCard.cheapest_usd ?? null, landCount: $("#format").value === "commander" ? 37 : 24, partner: null, owned: {}, locked: [], excluded: [] });
  addMessage("user", `<p>${escapeHtml(state.chosenName)}</p>`);
  renderBuildPrompt();
  $("#commanderSuggestions").style.display = "none";
  $("#commanderSearch").removeAttribute("aria-activedescendant");
  state.activeStep.querySelector("input,button")?.focus({ preventScroll: true });
}
function renderBuildPrompt() {
  state.activeStep?.remove();
  const prices = [state.chosenCard, state.partnerCard].filter(Boolean).map(card => card.cheapest_usd);
  const minimum = prices.every(price => typeof price === "number" && Number.isFinite(price) && price >= 0) ? Math.round(prices.reduce((sum, price) => sum + price, 0) * 100) / 100 : null;
  state.constraints.totalBudget = minimum == null ? null : state.constraints.totalBudget === state.buildMinimum ? minimum : Math.max(state.constraints.totalBudget ?? 0, minimum);
  state.buildMinimum = minimum;
  state.constraints.partner = state.chosenPartner;
  const step = addMessage("assistant", JankBotConversation.selection(state.chosenName, $("#format").value, { minimum, totalBudget: state.constraints.totalBudget,
    landCount: state.constraints.landCount, canPartner: state.canPartner, partner: state.chosenPartner }));
  step.classList.add("selection-step"); step.choiceExact = true; state.activeStep = step;
  $("#workshopTitle").textContent = state.chosenName; $("#formatPicker").hidden = true;
  $("#anchorError").textContent = ""; $("#commanderSearch").removeAttribute("aria-invalid");
}
function startChosenRequest(button, intent) {
  const name = button.dataset.anchor, step = button.closest(".selection-step");
  const request = JankBotConversation.request(name, intent, $("#format").value);
  if (!step?.choiceExact) delete request.anchorName;
  void sendChat({ ...request, fresh: true, partner: state.chosenPartner, displayMessage: `Build the deck under ${money(getConstraints().totalBudget)} with ${getConstraints().landCount} lands.` });
}
messages.addEventListener("click", event => {
  const confirm = event.target.closest("[data-build-confirm]");
  if (confirm && !state.busy) { startChosenRequest(confirm, "build_deck"); return; }
  if (state.busy) return;
  if (event.target.closest("[data-pick-partner]") && state.canPartner) {
    state.partnerPicking = true; document.body.dataset.pickingPartner = "true";
    $("#formatPicker").hidden = true; $("#chosenAnchor").hidden = true; $("#cancelPartnerPicker").hidden = false;
    $("#workshopTitle").textContent = `Choose a partner for ${state.chosenName}`;
    document.querySelector(".chat-panel").classList.remove("has-selection");
    $("#opening").hidden = false; $("#commanderSearch").value = ""; $("#commanderSearch").placeholder = "Search legal partners";
    $("#commanderSearchLabel").textContent = "Search legal partners";
    state.galleryPages = 1; void loadCommanderGallery(1); $("#commanderSearch").focus();
  }
  if (event.target.closest("[data-remove-partner]")) { state.chosenPartner = null; state.partnerCard = null; state.constraints.partner = null; renderBuildPrompt(); }
});
$("#cancelPartnerPicker").addEventListener("click", () => {
  commanderGalleryRequest?.abort(); anchorSelectionRequest?.abort(); state.partnerPicking = false; document.body.dataset.pickingPartner = "false";
  $("#cancelPartnerPicker").hidden = true; $("#opening").hidden = true; $("#chosenAnchor").hidden = false;
  document.querySelector(".chat-panel").classList.add("has-selection"); $("#workshopTitle").textContent = state.chosenName;
});
function showCommanderPicker({ focus = true } = {}) {
  if (state.busy) return;
  anchorSelectionRequest?.abort();
  const label = $("#format").value === "commander" ? "Search legal Commanders" : `Search legal ${$("#format").selectedOptions[0].textContent} cards`;
  $("#commanderSearch").placeholder = label; $("#commanderSearchLabel").textContent = label;
  state.partnerPicking = false; document.body.dataset.pickingPartner = "false"; $("#cancelPartnerPicker").hidden = true;
  state.activeStep?.remove(); state.activeStep = null;
  $("#commanderExamples").hidden = false;
  state.galleryPages = 10; void loadCommanderGallery(1);
  $("#opening").hidden = false;
  $("#workshopTitle").textContent = $("#format").value === "commander" ? "Choose your Commander" : "Choose a card";
  document.querySelector(".chat-panel").classList.remove("has-selection");
  $("#chosenAnchor").hidden = true; $("#formatPicker").hidden = false;
  messages.scrollTop = 0;
  if (focus) $("#commanderSearch").focus();
}
$("#changeAnchor").addEventListener("click", () => { if (state.lastPayload) startNewBuild(); else showCommanderPicker(); });
$("#format").addEventListener("change", () => {
  anchorSelectionRequest?.abort();
  for (const menu of [suggestions, $("#commanderSuggestions"), editorSuggestions]) { autocompleteRequests.get(menu)?.abort(); menu.style.display = "none"; menu.innerHTML = ""; }
  state.chosenName = null; state.chosenExact = false; state.chosenCard = null; state.chosenPartner = null; state.partnerCard = null;
  $("#commanderSearch").value = ""; $("#commanderSearch").removeAttribute("aria-invalid"); $("#anchorError").textContent = "";
  showCommanderPicker({ focus: false });
  for (const step of messages.querySelectorAll(".selection-step")) {
    for (const button of step.querySelectorAll("[data-start-intent], [data-build-confirm]")) button.disabled = true;
  }
});

let autocompleteTimer;
input.addEventListener("input", () => {
  autocompleteRequests.get(suggestions)?.abort();
  clearTimeout(autocompleteTimer);
  const text = input.value;
  const fragment = text.match(/(?:around|with|for)\s+([^?.!]*)$/i)?.[1] || text;
  autocompleteTimer = setTimeout(() => autocompleteInto(input, suggestions, fragment).catch(error => {
    if (error.name === "AbortError") return;
    suggestions.style.display = "none";
    storageStatus(ManaScribeHttp.message(error), true);
  }), 220);
});

function suggestionKeyboard(target, menu) {
  target.addEventListener("keydown", event => {
    if (menu.style.display !== "block") return;
    const buttons = Array.from(menu.querySelectorAll("button"));
    if (!buttons.length) return;
    const active = buttons.findIndex(button => button.getAttribute("aria-selected") === "true");
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const next = active < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1)
        : (active + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons.forEach((button, index) => button.setAttribute("aria-selected", String(index === next)));
      target.setAttribute("aria-activedescendant", buttons[next].id);
    } else if (event.key === "Enter" && active >= 0) { event.preventDefault(); buttons[active].click(); }
    else if (event.key === "Escape") { event.preventDefault(); menu.style.display = "none"; target.removeAttribute("aria-activedescendant"); }
  });
}
suggestionKeyboard(input, suggestions);
suggestionKeyboard(editorAddInput, editorSuggestions);
const commanderSearch = $("#commanderSearch"), commanderSuggestions = $("#commanderSuggestions");
suggestionKeyboard(commanderSearch, commanderSuggestions);
let commanderTimer;
commanderSearch.addEventListener("input", () => {
  anchorSelectionRequest?.abort(); $("#anchorError").textContent = ""; commanderSearch.removeAttribute("aria-invalid");
  autocompleteRequests.get(commanderSuggestions)?.abort(); clearTimeout(commanderTimer);
  commanderTimer = setTimeout(() => autocompleteInto(commanderSearch, commanderSuggestions, commanderSearch.value).catch(error => {
    if (error.name !== "AbortError") $("#anchorError").textContent = error.message;
  }), 220);
});
commanderSearch.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.defaultPrevented) { event.preventDefault(); commanderSuggestions.style.display = "none"; chooseAnchor(commanderSearch.value); }
});
commanderSuggestions.addEventListener("click", event => {
  const button = event.target.closest("button"); if (!button) return;
  commanderSearch.value = button.textContent; commanderSuggestions.style.display = "none";
  chooseAnchor(button.textContent);
});

suggestions.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const name = button.textContent;
  input.value = input.value.replace(/(around|with|for)\s+([^?.!]*)$/i, `$1 ${name}`);
  if (!/(around|with|for)\s+/i.test(input.value)) input.value = `Give me a card that works well with ${name}.`;
  suggestions.style.display = "none";
  input.focus();
});

$("#decklist").addEventListener("click", event => {
  const button = event.target.closest("[data-index]");
  if (!button) return;
  selectCard(Number(button.dataset.index));
  revealSelectedCard();
});

$("#saveWorkspace").addEventListener("click", async () => {
  if (state.busy || state.savingBuild || !state.lastPayload) return;
  state.savingBuild = true; updateBuildActions();
  try { await persistHistory(); } catch (error) { storageStatus(ManaScribeHttp.message(error), true); }
  finally { state.savingBuild = false; updateBuildActions(); }
});

$("#exportButton").addEventListener("click", async () => {
  if (!state.lastPayload) return;
  const text = JankBotDeckIO.format(deckNames(), commanderNames());
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = `${state.lastPayload.anchor.name.replace(/[^a-z0-9-]/gi, "_")}.txt`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$("#editDeckButton").addEventListener("click", async () => {
  if (state.busy || state.jobId || !state.lastPayload) return;
  if (JankBotStorage.mode !== "accounts") { openEditor(); return; }
  const id = state.lastPayload.cloudId;
  if (!id || !state.history.some(entry => entry.id === id)) { storageStatus("Save this build before opening its editor.", true); return; }
  state.savingBuild = true; updateBuildActions(); $("#editDeckButton").disabled = true;
  try { await persistHistory(); await openSavedDeck(id); }
  catch (error) { storageStatus(ManaScribeHttp.message(error), true); }
  finally { state.savingBuild = false; updateBuildActions(); $("#editDeckButton").disabled = false; }
});
$("#closeEditorButton").addEventListener("click", () => editorDialog.close());

$("#editorList").addEventListener("click", event => {
  const remove = event.target.closest("[data-remove-index]");
  if (remove) {
    state.editor.cards.splice(Number(remove.dataset.removeIndex), 1);
    state.editor.dirty = true;
    state.editor.validation = null;
    state.editor.revision++;
    renderEditorList();
    renderEditorValidation(null);
    return;
  }
  const select = event.target.closest("[data-editor-index]");
  if (select) {
    renderHero(state.editor.cards[Number(select.dataset.editorIndex)], "Editing");
  }
});

let editorAutocompleteTimer;
editorAddInput.addEventListener("input", () => {
  autocompleteRequests.get(editorSuggestions)?.abort();
  clearTimeout(editorAutocompleteTimer);
  editorAutocompleteTimer = setTimeout(() => autocompleteInto(editorAddInput, editorSuggestions, editorAddInput.value).catch(error => {
    if (error.name === "AbortError") return;
    editorSuggestions.style.display = "none";
    $("#editorValidation").textContent = error.message;
  }), 220);
});

editorSuggestions.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  editorAddInput.value = button.textContent;
  editorSuggestions.style.display = "none";
});

$("#editorAddButton").addEventListener("click", async () => {
  const name = editorAddInput.value.trim();
  if (!name) return;
  try {
    await addEditorCard(name);
    editorAddInput.value = "";
  } catch (error) {
    $("#editorValidation").innerHTML = `<h3>Validation</h3><p class="invalid-text">${escapeHtml(error.message)}</p>`;
  }
});

$("#validateEditorButton").addEventListener("click", async () => {
  try {
    await validateEditor();
  } catch (error) {
    $("#editorValidation").innerHTML = `<h3>Validation</h3><p class="invalid-text">${escapeHtml(error.message)}</p>`;
    $("#saveEditorButton").disabled = true;
  }
});

$("#saveEditorButton").addEventListener("click", async () => {
  const button = $("#saveEditorButton");
  button.disabled = true;
  try {
    const validation = await validateEditor();
    if (!validation.validation.ok) return;
    saveEditor(validation);
  } catch (error) {
    $("#editorValidation").innerHTML = `<h3>Validation</h3><p class="invalid-text">${escapeHtml(error.message)}</p>`;
    $("#saveEditorButton").disabled = true;
  }
});

async function initialize() {
  await JankBotAccess.ensure();
  const health = loadHealth();
  const gallery = loadCommanderGallery(1);
  try {
    state.history = await JankBotStorage.loadHistory();
    updateBuildActions(); storageStatus(""); document.body.dataset.workspaceReady = "true";
    initializeBrowserImport();
    if (JankBotAccess.destination?.() === "library") await showDeckLibrary();
  } catch (error) { storageStatus(ManaScribeHttp.message(error), true); addMessage("assistant", `<p>${escapeHtml(ManaScribeHttp.message(error))}</p>`); }
  await health;
  await gallery;
  const jobId = sessionStorage.getItem("jankbot_job");
  if (jobId) {
    setChatBusy(true);
    const pending = addMessage("assistant", "<p>Reconnecting to your request...</p>");
    try { await pollChatJob(jobId, pending); }
    catch (error) { showJobError(pending, error); }
    finally { setChatBusy(false); }
  }
}

function initializeBrowserImport() {
  ManaScribeBrowserImport.initialize({ onImported(history) {
    state.history = history; updateBuildActions(); storageStatus("Browser saves imported to your account");
    if (state.page === "library") return showDeckLibrary();
  } });
}

function pageLayout(page) {
  state.page = page; document.body.dataset.page = page;
  $("#buildToolbar").hidden = page !== "builder";
  if (page !== "builder") commanderGalleryRequest?.abort();
  $("#deckLibrary").hidden = page !== "library";
  $(".shell").hidden = page === "library";
  $("#editorWorkspaceBar").hidden = page !== "editor";
  $("#draftAdd").hidden = page !== "editor"; $("#draftIssues").hidden = page !== "editor";
  showView(page === "editor" ? "deck" : "chat");
}
function requestPage(page) {
  if (state.busy || state.jobId || state.draftSaving || state.draftAdding) return;
  if (state.draftDirty) { state.leaveTarget = page; $("#leaveDeckDialog").showModal(); return; }
  if (page === "library") void showDeckLibrary(); else startNewBuild();
}
function startNewBuild() {
  state.libraryEpoch++; state.editingSavedId = null; state.savedBaseline = null; state.draftDirty = false;
  state.chosenPartner = null;
  state.lastPayload = null; state.activeCards = []; state.selectedIndex = null; state.inspectCard = null;
  state.undo = []; state.redo = []; state.recent = []; state.activeStep = null;
  messages.querySelectorAll(".message").forEach(node => node.remove());
  $("#decklist").innerHTML = ""; $("#deckHealth").innerHTML = "";
  for (const id of ["totalPrice", "selectedPrice", "deckSize"]) $("#" + id).textContent = id === "deckSize" ? "0" : "$0";
  renderValidity(null); $("#priceCoverage").textContent = "";
  for (const id of ["editDeckButton", "exportButton", "undoButton", "redoButton", "explainSelected"]) $("#" + id).disabled = true;
  $("#heroCard").innerHTML = '<div class="empty-card-slot"><span class="icon icon-layers" aria-hidden="true"></span></div><div><h2>No card selected</h2></div>';
  closeMechanic(); renderCurve(); input.value = "";
  $("#format").disabled = false;
  writeConstraints({ maxPrice: 50, totalBudget: null, landCount: $("#format").value === "commander" ? 37 : 24, partner: null, owned: {}, locked: [], excluded: [] });
  document.body.dataset.hasResult = "false"; delete document.body.dataset.resultKind;
  pageLayout("builder"); showCommanderPicker();
  updateBuildActions();
}
function renderDeckBoxes() {
  const query = $("#librarySearch").value.trim().toLowerCase(), format = $("#libraryFormat").value;
  const decks = state.libraryDecks.filter(deck => (format === "all" || deck.format === format) && `${deck.title} ${deck.anchor}`.toLowerCase().includes(query));
  $("#libraryCount").textContent = `${decks.length} ${decks.length === 1 ? "deck" : "decks"}`;
  $("#deckBoxes").innerHTML = decks.map(ManaScribeDecks.box).join("") || `<div class="library-empty"><span class="icon icon-layers" aria-hidden="true"></span><h3>${state.libraryDecks.length ? "No matching decks" : "Your next deck starts here"}</h3><p>${state.libraryDecks.length ? "No saved decks match these filters." : "No decks are saved to this account yet."}</p></div>`;
}
async function showDeckLibrary() {
  if (state.busy || state.jobId || state.draftSaving || state.draftAdding) return;
  const epoch = ++state.libraryEpoch;
  pageLayout("library"); $("#libraryTitle").focus({ preventScroll: true });
  $("#libraryAccount").textContent = JankBotAccess.accountEmail();
  $("#libraryStatus").textContent = "Loading your saved decks..."; $("#deckBoxes").innerHTML = ""; $("#libraryCount").textContent = "";
  state.libraryDecks = []; $("#librarySearch").disabled = true; $("#libraryFormat").disabled = true;
  $("#deckLibrary").setAttribute("aria-busy", "true"); $("#libraryRefresh").disabled = true;
  try {
    state.history = await JankBotStorage.loadHistory(); updateBuildActions();
    const library = await JankBotStorage.library();
    if (epoch !== state.libraryEpoch) return;
    state.libraryDecks = library.decks; $("#librarySearch").disabled = false; $("#libraryFormat").disabled = false; renderDeckBoxes(); $("#libraryStatus").textContent = "";
  } catch (error) { if (epoch === state.libraryEpoch) $("#libraryStatus").textContent = error.message; }
  finally { if (epoch === state.libraryEpoch) { $("#deckLibrary").setAttribute("aria-busy", "false"); $("#libraryRefresh").disabled = false; } }
}
async function openSavedDeck(id) {
  if (state.busy || state.draftSaving) return;
  if (state.draftDirty) { $("#draftStatus").textContent = "Save or discard the current draft before opening another deck."; return; }
  const entry = state.history.find(item => item.id === id && item.payload.result.kind !== "single_card"); if (!entry) return;
  const epoch = ++state.libraryEpoch; $("#libraryStatus").textContent = "Opening deck...";
  try {
    const payload = await refreshSaved(entry.payload);
    if (epoch !== state.libraryEpoch) return;
    state.editingSavedId = id; state.draftDirty = false; state.savedBaseline = structuredClone(payload);
    state.undo = []; state.redo = []; state.recent = [];
    pageLayout("editor"); $("#editingDeckTitle").textContent = entry.title;
    setActivePayload(payload, { addToHistory: false, trackUndo: false });
    messages.querySelectorAll(".message").forEach(node => node.remove());
    state.activeStep = null; state.partnerPicking = false; document.body.dataset.pickingPartner = "false";
    addMessage("assistant", `<p>Let's refine <strong>${escapeHtml(entry.title)}</strong>. What would you like to change?</p>`);
    $("#workshopTitle").textContent = "Refine your deck"; $("#chosenAnchor").hidden = true;
    $("#format").disabled = true; renderDraftStatus(); showView("deck");
  } catch (error) { $("#libraryStatus").textContent = ManaScribeHttp.message(error); storageStatus(ManaScribeHttp.message(error), true); }
}
function renderDraftStatus() {
  if (!state.editingSavedId) return;
  const valid = state.lastPayload?.result.validation?.ok === true && !state.draftValidationPending;
  $("#saveDeckDraft").disabled = !state.draftDirty || !valid || state.busy || state.draftSaving || state.draftAdding;
  $("#deleteDeck").disabled = state.busy || state.draftSaving || state.deletingDeck;
  $("#checkDeckDraft").disabled = state.busy || state.draftSaving || state.draftValidationPending || state.draftAdding;
  $("#draftStatus").textContent = state.draftSaving ? "Saving to your account..." : state.draftValidationPending ? "Checking deck rules..." : state.draftDirty ? "Unsaved changes" : "Saved to your account";
  renderValidity(state.draftValidationPending ? null : valid, state.lastPayload?.result.validation?.errors?.join(" "));
  $("#draftIssues ul").innerHTML = (state.lastPayload?.result.validation?.errors || []).map(error => `<li>${escapeHtml(error)}</li>`).join("") || "<li>Checked construction and budget rules pass.</li>";
  $("#format").disabled = true; $("#formatPicker").hidden = true; $("#chosenAnchor").hidden = true; $("#workshopTitle").textContent = "Refine your deck";
}
let draftValidationTimer;
function draftChanged(cards) {
  state.draftDirty = true; state.draftValidationPending = true;
  const previous = state.lastPayload;
  setActivePayload({ ...previous, result: { ...previous.result, cards, validation: { ok: false, errors: ["Deck changes have not been validated."] } } }, { addToHistory: false });
  renderDraftStatus(); clearTimeout(draftValidationTimer);
  const revision = state.revision;
  draftValidationTimer = setTimeout(() => void checkDeckDraft(revision), 450);
}
async function checkDeckDraft(revision = state.revision) {
    if (state.page !== "editor" || state.busy || state.draftSaving || state.draftAdding) return;
    state.draftValidationPending = true; renderDraftStatus();
    try {
      const result = await validateNames(deckNames(), commanderNames());
      if (revision !== state.revision) return;
      state.lastPayload.result = result; state.activeCards = result.cards; state.draftValidationPending = false;
      renderMetrics(result); renderDeck(); renderDraftStatus();
    } catch (error) { if (revision === state.revision) { state.draftValidationPending = false; state.lastPayload.result.validation = { ok: false, errors: [error.message] }; renderDraftStatus(); $("#draftStatus").textContent = error.message; } }
}
$("#checkDeckDraft").addEventListener("click", () => { clearTimeout(draftValidationTimer); void checkDeckDraft(); });
$("#decklist").addEventListener("click", event => {
  const remove = event.target.closest("[data-draft-remove]");
  if (!remove || state.page !== "editor" || state.busy || state.draftSaving) return;
  const index = Number(remove.dataset.draftRemove), item = state.activeCards[index];
  if (!item || commanderNames().includes(item.card.name) || state.constraints.locked.includes(item.card.name)) return;
  draftChanged(state.activeCards.filter((_, current) => current !== index));
});
$("#saveDeckDraft").addEventListener("click", async () => {
  if (!state.editingSavedId || !state.draftDirty || state.busy || state.draftSaving || state.draftValidationPending || state.draftAdding) return;
  state.draftSaving = true; setChatBusy(true); renderDraftStatus();
  try {
    const saved = await JankBotStorage.saveDeck(state.editingSavedId, deckNames(), getConstraints());
    state.history = saved.history; state.draftDirty = false; state.savedBaseline = structuredClone(saved.build);
    setActivePayload(saved.build, { addToHistory: false, trackUndo: false }); updateBuildActions();
  } catch (error) { $("#draftStatus").textContent = error.message; state.draftSaveError = error.message; }
  finally { state.draftSaving = false; setChatBusy(false); renderDraftStatus(); if (state.draftSaveError) { $("#draftStatus").textContent = state.draftSaveError; state.draftSaveError = null; } }
});
$("#keepEditing").addEventListener("click", () => $("#leaveDeckDialog").close());
$("#deleteDeck").addEventListener("click", () => {
  if (!state.editingSavedId || state.busy || state.draftSaving || state.deletingDeck) return;
  $("#deleteDeckName").textContent = $("#editingDeckTitle").textContent;
  $("#deleteDeckError").textContent = ""; $("#deleteDeckDialog").showModal();
});
$("#cancelDeleteDeck").addEventListener("click", () => { if (!state.deletingDeck) $("#deleteDeckDialog").close(); });
$("#deleteDeckDialog").addEventListener("cancel", event => { if (state.deletingDeck) event.preventDefault(); });
$("#confirmDeleteDeck").addEventListener("click", async () => {
  if (!state.editingSavedId || state.busy || state.draftSaving || state.deletingDeck) return;
  const id = state.editingSavedId;
  state.deletingDeck = true; setChatBusy(true);
  $("#cancelDeleteDeck").disabled = true; $("#confirmDeleteDeck").disabled = true;
  let deleted = false;
  try {
    const saved = await JankBotStorage.deleteDeck(id);
    if (saved.deletedId !== id) throw new Error("The server did not confirm this deck's deletion. Refresh Saved Decks before continuing.");
    clearTimeout(draftValidationTimer); state.revision++;
    state.history = saved.history; state.editingSavedId = null; state.savedBaseline = null; state.draftDirty = false;
    state.lastPayload = null; state.activeCards = []; state.selectedIndex = null; state.inspectCard = null; state.undo = []; state.redo = [];
    document.body.dataset.hasResult = "false"; closeMechanic(); $("#deleteDeckDialog").close(); deleted = true;
  } catch (error) { $("#deleteDeckError").textContent = ManaScribeHttp.message(error); }
  finally {
    state.deletingDeck = false; setChatBusy(false);
    $("#cancelDeleteDeck").disabled = false; $("#confirmDeleteDeck").disabled = false;
  }
  if (deleted) { await showDeckLibrary(); $("#requestStatus").textContent = "Deck deleted."; }
});
$("#leaveWithoutSaving").addEventListener("click", () => {
  clearTimeout(draftValidationTimer); state.revision++; state.draftDirty = false; state.draftValidationPending = false;
  $("#leaveDeckDialog").close();
  setActivePayload(structuredClone(state.savedBaseline), { addToHistory: false, trackUndo: false }); state.undo = []; state.redo = [];
  if (state.leaveTarget !== "editor") requestPage(state.leaveTarget); else renderDraftStatus();
});
for (const id of ["openDeckLibrary", "editorLibrary"]) $("#" + id).addEventListener("click", () => requestPage("library"));
for (const id of ["libraryStart", "editorStart"]) $("#" + id).addEventListener("click", () => requestPage("builder"));
$("#libraryRefresh").addEventListener("click", () => void showDeckLibrary());
$("#librarySearch").addEventListener("input", renderDeckBoxes); $("#libraryFormat").addEventListener("change", renderDeckBoxes);
$("#deckBoxes").addEventListener("click", event => {
  const rename = event.target.closest("[data-rename-deck]"), open = event.target.closest("[data-open-deck]");
  if (rename) {
    const entry = state.history.find(item => item.id === rename.dataset.renameDeck); if (!entry) return;
    state.renameId = entry.id; $("#deckTitleInput").value = entry.title; $("#renameDeckError").textContent = "";
    $("#renameDeckDialog").showModal(); $("#deckTitleInput").focus(); $("#deckTitleInput").select();
  } else if (open) void openSavedDeck(open.dataset.openDeck);
});
$("#cancelRenameDeck").addEventListener("click", () => $("#renameDeckDialog").close());
$("#renameDeckForm").addEventListener("submit", async event => {
  event.preventDefault(); if (state.renameBusy) return;
  const id = state.renameId, button = event.target.querySelector('[type="submit"]'); button.disabled = true;
  state.renameBusy = true; $("#cancelRenameDeck").disabled = true; $("#deckTitleInput").disabled = true;
  try {
    const name = ManaScribeDecks.title($("#deckTitleInput").value), saved = await JankBotStorage.renameDeck(id, name);
    state.history = saved.history; updateBuildActions(); const deck = state.libraryDecks.find(item => item.id === id); if (deck) deck.title = name;
    renderDeckBoxes(); $("#renameDeckDialog").close();
  } catch (error) { $("#renameDeckError").textContent = error.message; }
  finally { state.renameBusy = false; button.disabled = false; $("#cancelRenameDeck").disabled = false; $("#deckTitleInput").disabled = false; }
});
$("#renameDeckDialog").addEventListener("cancel", event => { if (state.renameBusy) event.preventDefault(); });
window.addEventListener("beforeunload", event => { if (state.draftDirty && !JankBotAccess.isSignedOut?.()) { event.preventDefault(); event.returnValue = ""; } });
const draftAddInput = $("#draftAddInput"), draftSuggestions = $("#draftAddSuggestions");
suggestionKeyboard(draftAddInput, draftSuggestions);
let draftSearchTimer;
draftAddInput.addEventListener("input", () => {
  clearTimeout(draftSearchTimer);
  draftSearchTimer = setTimeout(() => autocompleteInto(draftAddInput, draftSuggestions, draftAddInput.value).catch(error => { if (error.name !== "AbortError") $("#draftStatus").textContent = error.message; }), 220);
});
async function addDraftCard(name) {
  if (!state.editingSavedId || state.busy || state.draftSaving || state.draftAdding || !name.trim()) return;
  state.draftAdding = true; const revision = state.revision;
  $("#draftAddButton").disabled = true; renderDraftStatus();
  try {
    const response = await apiFetch(`/api/card?format=${encodeURIComponent($("#format").value)}&name=${encodeURIComponent(name.trim())}`), card = await response.json();
    if (!response.ok) throw new Error(card.error || "Card lookup failed.");
    if (revision !== state.revision || state.page !== "editor") throw new Error("The deck changed during card lookup. Add the card again to the current draft.");
    if (state.activeCards.length >= 250) throw new Error("A draft may contain at most 250 cards.");
    draftChanged([...state.activeCards, { card, roles: [], score: 0, reasons: ["Added manually to this draft."] }]); draftAddInput.value = ""; draftSuggestions.style.display = "none";
  } catch (error) { $("#draftStatus").textContent = error.message; }
  finally { state.draftAdding = false; $("#draftAddButton").disabled = false; renderDraftStatus(); }
}
$("#draftAddButton").addEventListener("click", () => void addDraftCard(draftAddInput.value));
draftSuggestions.addEventListener("click", event => { const button = event.target.closest("button"); if (button) void addDraftCard(button.textContent); });
draftAddInput.addEventListener("keydown", event => { if (event.key === "Enter" && !event.defaultPrevented) { event.preventDefault(); void addDraftCard(draftAddInput.value); } });

function commanderNames() {
  return state.lastPayload?.result.kind === "commander_deck" ? (state.lastPayload.result.commanders || [state.lastPayload.anchor]).map(card => card.name) : [];
}
async function refreshSaved(payload) {
  if (payload.cloudId) {
    const response = await apiFetch(`/api/workspace/build?id=${encodeURIComponent(payload.cloudId)}`);
    const saved = await response.json(); if (!response.ok) throw new Error(saved.error || "Could not load your saved build."); return saved;
  }
  const saved = structuredClone(payload);
  if (saved.result.kind === "single_card") {
    if (JankBotStorage.mode !== "browser") return saved;
    const items = [saved.result.recommendation, ...saved.result.alternatives];
    if (items.length > 6) throw new Error("The saved recommendation exceeds its card limit.");
    for (const item of [{ card: saved.anchor }, ...items]) {
      const response = await apiFetch(`/api/card?format=${encodeURIComponent(saved.format)}&name=${encodeURIComponent(item.card.name)}`);
      const card = await response.json();
      if (!response.ok || card.name !== item.card.name) throw new Error("A saved card is no longer available or legal in this format.");
      if (item === items[0] || items.includes(item)) { item.card = card; item.reasons = []; }
      else saved.anchor = card;
    }
    saved.response = { text: "Saved cards refreshed against the current catalog. Review their current prices; synergy rankings have not been rerun." };
    saved.model = { used: false };
    return saved;
  }
  $("#format").value = saved.format || "commander";
  const constraints = saved.constraints || saved.result.constraints || getConstraints();
  const commanders = (saved.result.commanders || [saved.anchor]).map(card => card.name);
  const result = await validateNames(saved.result.cards.map(item => item.card.name), saved.result.kind === "commander_deck" ? commanders : [], constraints);
  return { ...saved, constraints, result: { ...saved.result, ...result }, response: { text: "Saved deck refreshed against the current catalog. Review its current budget and validation status." }, model: { used: false } };
}
function getConstraints() {
  return { maxPrice: 50, totalBudget: null, landCount: $("#format").value === "commander" ? 37 : 24,
    partner: null, ...structuredClone(state.constraints) };
}
function writeConstraints(value) {
  state.constraints = { owned: {}, locked: [], excluded: [], ...structuredClone(value) };
  if ($("#totalBudget")) $("#totalBudget").value = value.totalBudget ?? "";
  if ($("#landCount")) $("#landCount").value = value.landCount ?? ($("#format").value === "commander" ? 37 : 24);
}
function workspaceContext() {
  if (!state.lastPayload) return undefined;
  return { kind: state.lastPayload.result.kind, format: state.lastPayload.format, revision: state.revision, cards: deckNames(), commander: state.lastPayload.anchor.name,
    commanders: commanderNames(), selectedName: state.inspectCard?.name || state.lastPayload.anchor.name, recent: state.recent.slice(-6) };
}
async function validateNames(names, commanders, constraints = getConstraints()) {
  const response = await apiFetch("/api/deck/validate", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format: $("#format").value, commander: commanders[0], commanders, cards: names, constraints }) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || "Deck validation failed."); return result;
}
function openProposal(payload) {
  state.proposal = payload;
  const changes = payload.result.changes;
  $("#proposalBody").innerHTML = `<p>Purchase estimate ${money(payload.result.purchaseEstimatedUsd)} · ${payload.result.cards.length} cards</p><p>${payload.constraints?.totalBudget == null ? "No total purchase limit" : `Total limit ${money(payload.constraints.totalBudget)}`} · per-card limit ${money(payload.constraints?.maxPrice)}</p><div class="proposal-diff"><section><h3>Remove</h3><pre>${escapeHtml(JankBotDeckIO.quantities(changes?.removed || []))}</pre></section><section><h3>Add</h3><pre>${escapeHtml(JankBotDeckIO.quantities(changes?.added || []))}</pre></section></div>`;
  $("#proposalError").textContent = payload.baseRevision !== state.revision ? "This proposal belongs to an older deck revision. Request a new proposal." : "";
  $("#applyProposal").disabled = payload.baseRevision !== state.revision || !payload.result.validation.ok || !payload.result.budget?.ok;
  $("#proposalDialog").showModal();
}
$("#applyProposal").addEventListener("click", async () => {
  const proposal = state.proposal, revision = state.revision, button = $("#applyProposal"); button.disabled = true;
  try {
    if (proposal.baseRevision !== revision) throw new Error("The deck changed. Request a fresh proposal.");
    const result = await validateNames(proposal.result.cards.map(item => item.card.name), proposal.result.commanders.map(card => card.name), proposal.constraints);
    if (revision !== state.revision) throw new Error("The deck changed during validation. Request a fresh proposal.");
    if (!result.validation.ok) throw new Error(result.validation.errors.join(" "));
    setActivePayload({ ...proposal, kind: "result", result: { ...proposal.result, ...result } });
    $("#proposalDialog").close(); state.proposal = null;
  } catch (error) { $("#proposalError").textContent = error.message; }
});
for (const id of ["closeProposal", "discardProposal"]) $("#" + id).addEventListener("click", () => { $("#proposalDialog").close(); state.proposal = null; });
for (const id of ["deckFilter", "deckSort", "deckGroup"]) $("#" + id).addEventListener(id === "deckFilter" ? "input" : "change", renderDeck);
$("#undoButton").addEventListener("click", () => { if (!state.undo.length || state.busy || state.draftSaving) return; state.redo.push(structuredClone(state.lastPayload)); setActivePayload(state.undo.pop(), { trackUndo: false }); });
$("#redoButton").addEventListener("click", () => { if (!state.redo.length || state.busy || state.draftSaving) return; state.undo.push(structuredClone(state.lastPayload)); setActivePayload(state.redo.pop(), { trackUndo: false }); });
$("#explainSelected").addEventListener("click", () => { if (state.inspectCard) void sendChat({ message: `Explain why ${state.inspectCard.name} works with this deck.` }); });
$("#cancelRequest").addEventListener("click", async () => {
  if (!state.jobId) return;
  try {
    const response = await apiFetch(`/api/jobs/${encodeURIComponent(state.jobId)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    if (!response.ok) throw new Error("Could not cancel the request.");
    const job = await ManaScribeHttp.json(response);
    if (!state.busy && ["canceled", "failed", "complete"].includes(job.status)) {
      const pending = state.pendingArticle; clearPendingJob(); setChatBusy(false);
      if (job.status === "complete") completeChat(pending, job.result);
      else if (pending) showJobError(pending, new Error(job.status === "canceled" ? "Request canceled. No changes were applied." : job.error.message));
    } else {
      $("#requestStatus").textContent = "Canceling request.";
      if (!state.busy && state.pendingArticle) {
        const pending = state.pendingArticle; setChatBusy(true);
        try { await pollChatJob(state.jobId, pending); } catch (error) { showJobError(pending, error); }
        finally { setChatBusy(false); }
      }
    }
  }
  catch (error) { addMessage("assistant", `<p>${escapeHtml(error.message)}</p>`); }
});
async function settingsChanged() {
  state.revision++; const revision = state.revision;
  state.constraints = getConstraints(); writeConstraints(state.constraints);
  if (!state.lastPayload) return;
  state.lastPayload.constraints = structuredClone(state.constraints);
  if (state.editingSavedId) { state.draftDirty = true; state.draftValidationPending = true; renderDraftStatus(); }
  renderHero(state.activeCards[state.selectedIndex] || state.inspectCard); renderDeck();
  if (state.lastPayload.result.kind === "single_card") return;
  renderValidity(null);
  try {
    const result = await validateNames(deckNames(), commanderNames());
    if (revision !== state.revision) return;
    state.lastPayload.result = { ...state.lastPayload.result, ...result }; state.activeCards = result.cards;
    renderMetrics(result);
    if (state.editingSavedId) { state.draftValidationPending = false; renderDraftStatus(); return; }
    const title = summarizeResultTitle(state.lastPayload), currentNames = JSON.stringify(deckNames());
    const entry = state.history.find(entry => entry.title === title && JSON.stringify(allCardsFromResult(entry.payload.result).map(item => item.card.name)) === currentNames);
    if (entry) entry.payload = structuredClone(state.lastPayload);
    await persistHistory();
  } catch (error) { if (revision === state.revision) { storageStatus(ManaScribeHttp.message(error), true); renderValidity(false, ManaScribeHttp.message(error)); if (state.editingSavedId) { state.draftValidationPending = false; state.lastPayload.result.validation = { ok: false, errors: [error.message] }; renderDraftStatus(); } } }
}
messages.addEventListener("input", event => {
  if (!["totalBudget", "landCount"].includes(event.target.id)) return;
  state.constraints[event.target.id] = event.target.value === "" ? null : Number(event.target.value);
});
$("#lockSelected").addEventListener("change", event => {
  const name = state.inspectCard?.name; if (!name) return;
  if (event.target.checked) state.constraints.excluded = state.constraints.excluded.filter(card => card !== name);
  state.constraints.locked = state.constraints.locked.filter(card => card !== name); if (event.target.checked) state.constraints.locked.push(name); void settingsChanged();
});
$("#excludeSelected").addEventListener("change", event => {
  const name = state.inspectCard?.name; if (!name) return;
  if (event.target.checked) state.constraints.locked = state.constraints.locked.filter(card => card !== name);
  state.constraints.excluded = state.constraints.excluded.filter(card => card !== name);
  if (event.target.checked) state.constraints.excluded.push(name);
  void settingsChanged();
});
messages.addEventListener("click", async event => {
  const button = event.target.closest("[data-inspect-name]"); if (!button) return;
  try { const response = await apiFetch(`/api/card?format=${encodeURIComponent($("#format").value)}&name=${encodeURIComponent(button.dataset.inspectName)}`); const card = await response.json(); if (!response.ok) throw new Error(card.error); renderHero(card); revealSelectedCard(); $("#heroCard h2").focus({ preventScroll: true }); }
  catch (error) { $("#requestStatus").textContent = error.message; }
});
function revealSelectedCard() {
  showView("deck");
  $("#cardPreview").scrollTop = 0;
  if (matchMedia("(max-width: 999px)").matches) $("#cardPreview").scrollIntoView({ behavior: "auto", block: "start" });
}
function showView(view) {
  if (view === "card") view = "deck";
  document.body.dataset.view = view;
  for (const button of document.querySelectorAll("[data-view]")) { button.setAttribute("aria-selected", String(button.dataset.view === view)); button.tabIndex = button.dataset.view === view ? 0 : -1; }
}
document.querySelector(".workspace-tabs").addEventListener("click", event => { const button = event.target.closest("[data-view]"); if (button) showView(button.dataset.view); });
document.querySelector(".workspace-tabs").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = [...document.querySelectorAll(".workspace-tabs button")], current = buttons.indexOf(event.target);
  if (current < 0) return; event.preventDefault();
  const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  showView(buttons[index].dataset.view); buttons[index].focus();
});
showView("chat");
function fitViewport() {
  if (window.visualViewport && window.visualViewport.scale === 1) document.documentElement.style.setProperty("--app-height", `${Math.round(window.visualViewport.height)}px`);
  const top = [$(".masthead"), $("#buildToolbar"), $("#editorWorkspaceBar"), $(".workspace-tabs")].reduce((sum, node) => sum + node.getBoundingClientRect().height, 0);
  document.documentElement.style.setProperty("--workspace-top-height", `${Math.ceil(top)}px`);
}
window.visualViewport?.addEventListener("resize", fitViewport);
window.addEventListener("resize", fitViewport);
const workspaceResize = new ResizeObserver(fitViewport);
for (const node of [$(".masthead"), $("#buildToolbar"), $("#editorWorkspaceBar"), $(".workspace-tabs")]) workspaceResize.observe(node);
fitViewport();
$("#importButton").addEventListener("click", () => { $("#importError").textContent = ""; $("#importCommander").value = commanderNames()[0] || ""; $("#importPartner").value = commanderNames()[1] || ""; $("#importDialog").showModal(); });
$("#closeImport").addEventListener("click", () => $("#importDialog").close());
$("#importFile").addEventListener("change", async event => {
  try { const file = event.target.files[0]; if (!file) return; if (file.size > 16000) throw new Error("Text files may contain at most 16,000 bytes."); $("#importText").value = await file.text(); }
  catch (error) { $("#importError").textContent = error.message; }
});
$("#importForm").addEventListener("submit", async event => {
  event.preventDefault(); const button = event.target.querySelector('[type="submit"]'); button.disabled = true;
  try {
    const parsed = JankBotDeckIO.parse($("#importText").value);
    const commanders = parsed.commanders.length ? parsed.commanders : [$("#importCommander").value.trim(), $("#importPartner").value.trim()].filter(Boolean);
    if ($("#format").value === "commander" && !commanders.length) throw new Error("Select a commander or include a Commander section.");
    for (const name of [...commanders].reverse()) { const index = parsed.cards.indexOf(name); if (index < 0) throw new Error(`${name} is missing from the imported list.`); parsed.cards.splice(index, 1); parsed.cards.unshift(name); }
    const result = await validateNames(parsed.cards, commanders);
    if (!result.validation.ok) throw new Error(result.validation.errors.join(" "));
    const anchor = result.commander || result.cards[0].card;
    setActivePayload({ anchor, result, constraints: getConstraints(), format: result.format, response: { text: `Imported and validated ${result.cards.length} cards.` }, model: { used: false } });
    $("#importDialog").close(); showView("deck");
  } catch (error) { $("#importError").textContent = error.message; }
  finally { button.disabled = false; }
});

void initialize().catch(error => {
  storageStatus(ManaScribeHttp.message(error), true);
  setChatBusy(true);
});

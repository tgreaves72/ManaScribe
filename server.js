const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { ScryfallClient, CardStore } = require("./src/scryfall");
const { OllamaClient } = require("./src/ollama");
const { loadProfile } = require("./src/model-profile");
const { recommendCard, buildCommanderDeck, buildConstructedDeck, validateCommanderDeck, roles, scoreCard, deckStats: calculateDeckStats } = require("./src/recommender");
const { constraintsInput } = require("./src/constraints");
const { mainDeckIssue, selectionIssue, validateConstructedDeck } = require("./src/deck-rules");
const { exactCard, readWorkspace, directAction, modelContext, proposedConstraints, analyze, replacements, diffCards } = require("./src/workspace");
const { HttpError, securityHeaders, checkOrigin, VisitorSessions, RateLimiter, ChatJobs } = require("./src/hosting");
const { DemoAccess } = require("./src/demo-access");
const { AccountAccess } = require("./src/account-access");
const { FirebaseIdentity } = require("./src/firebase-identity");
const { CloudWorkspace, historyEntries } = require("./src/cloud-workspace");
const { directRequest, normalizeName } = require("./src/card-names");
const { rankedCommanders } = require("./src/commander-gallery");
const { cardGallery, partnerCards, partnerSearch } = require("./src/format-gallery");

const FORMATS = new Set(["commander", "modern", "standard", "pioneer", "pauper"]);
const PUBLIC_DIR = path.join(__dirname, "public");

function sendJson(res, status, payload) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

function readBody(req, maxBytes = 48 * 1024) {
  if (String(req.headers["content-type"] || "").split(";")[0].trim() !== "application/json") {
    throw new HttpError(415, "Send application/json.");
  }
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let exceeded = false;
    const chunks = [];
    req.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        if (!exceeded) reject(new HttpError(413, "Request body is too large."));
        exceeded = true;
      } else if (!exceeded) chunks.push(chunk);
    });
    req.on("end", () => {
      if (exceeded) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        resolve(value);
      } catch { reject(new HttpError(400, "Invalid JSON object.")); }
    });
    req.on("error", reject);
    req.on("aborted", () => reject(new HttpError(400, "Request interrupted.")));
  });
}

function textInput(value, field, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new HttpError(400, `${field} must contain 1 to ${max} characters.`);
  }
  return value.trim();
}

function requireAccountBinding(req, session) {
  const expected = req.headers["x-manascribe-account"];
  if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected) || expected !== session?.id) throw new HttpError(401, "The signed-in account changed. Sign in again before accessing this workspace.");
}

function formatInput(value = "commander") {
  if (!FORMATS.has(value)) throw new HttpError(400, "Unsupported format.");
  return value;
}
function selectionScope(format, intent) {
  return { format, commanderOnly: format === "commander" && ["build_deck", "revise_constraints"].includes(intent) };
}
function searchScope(url) {
  const format = formatInput(url.searchParams.get("format") || "commander");
  const purpose = url.searchParams.get("purpose") || "card";
  if (!["card", "commander"].includes(purpose) || purpose === "commander" && format !== "commander") throw new HttpError(400, "Invalid card search purpose for this format.");
  return { format, commanderOnly: purpose === "commander" };
}
function requireSelection(card, scope) {
  const issue = selectionIssue(card, scope);
  if (issue) throw new HttpError(422, issue);
}

function deckStats(items, constraints, format) { return calculateDeckStats(items, constraints, format); }

async function validateDeckPayload(body, store) {
  const format = formatInput(body.format);
  if (!Array.isArray(body.cards) || body.cards.length < 1 || body.cards.length > 250) {
    throw new HttpError(400, "cards must contain 1 to 250 card names.");
  }
  const names = body.cards.map(name => textInput(name, "Card name"));
  await store.ensureReady();
  const resolved = new Map();
  for (const name of new Set(names)) {
    const card = await store.resolveCard(name);
    if (!card || card.name !== name) throw new HttpError(422, `Select an exact Scryfall card name: ${name}`);
    resolved.set(name, card);
  }
  const items = names.map(name => ({ card: resolved.get(name), roles: roles(resolved.get(name)), score: 0, reasons: ["manual deck edit"] }));
  let commander = null;
  let commanders = [];
  let validation;
  if (format === "commander") {
    const commanderName = textInput(body.commander, "Commander");
    commander = resolved.get(commanderName);
    if (!commander) throw new HttpError(422, "Include the commander in the deck.");
    const commanderNames = body.commanders || [commanderName];
    if (!Array.isArray(commanderNames) || commanderNames.length < 1 || commanderNames.length > 2 || commanderNames[0] !== commanderName) throw new HttpError(400, "Select one commander or a legal pair.");
    commanders = commanderNames.map(name => resolved.get(textInput(name, "Commander")));
    if (commanders.some(card => !card)) throw new HttpError(422, "Include both commanders in the deck.");
    validation = validateCommanderDeck(commanders, items);
    if (names[0] !== commanderName) validation.errors.push("The commander must occupy the commander slot.");
    validation.ok = validation.errors.length === 0;
    commanders.forEach((card, index) => { if (items[index]?.card.name !== card.name) validation.errors.push("Commanders must occupy the first commander slots."); else items[index].roles = [...new Set([...items[index].roles, "commander"])]; });
  } else validation = validateConstructedDeck(format, items);
  if (commander) for (const item of items) {
    if (commanders.some(card => card.name === item.card.name)) continue;
    Object.assign(item, scoreCard(commander, item.card, body.constraints || {}));
  }
  const constraints = constraintsInput(body.constraints || {});
  if (format === "commander") constraints.partner = commanders[1]?.name || null;
  const stats = deckStats(items, constraints, format);
  validation.errors.push(...stats.budget.errors); validation.errors = [...new Set(validation.errors)]; validation.ok = !validation.errors.length;
  const comboAnalysis = format === "commander" && validation.ok && store.combosFor
    ? await store.combosFor(items, commanders) : { status: validation.ok ? "not_prepared" : "not_checked_invalid_deck", matches: [], matchedCount: 0 };
  return { kind: format === "commander" ? "commander_deck" : "constructed_deck", format, commander, commanders, cards: items, mainboard: items.slice(commanders.length), validation, constraints, ...stats, comboAnalysis, combos: comboAnalysis.matches };
}

async function serveStatic(req, res, pathname, basePath = "", provider = "ollama", publicAccess = false) {
  if (!["GET", "HEAD"].includes(req.method)) throw new HttpError(405, "Method not allowed.");
  const target = path.resolve(PUBLIC_DIR, `.${pathname === "/" ? "/index.html" : pathname}`);
  const relative = path.relative(PUBLIC_DIR, target);
  if (relative.startsWith("..") || path.isAbsolute(relative) || relative.includes(":")) throw new HttpError(403, "Forbidden.");
  const allowed = new Set(["index.html", "styles.css", "app.js", "storage.js", "access.js", "guest-access.js", "guest-storage.js", "auth-provider.js", "workspace-import.js", "account-import.js", "deck-io.js", "deck-library.js", "conversation.js", "paths.js", "credits.txt", "font-cinzel.ttf", "font-cinzel-license.txt", "icon-gem.svg", "icon-sun.svg", "icon-arrow-left.svg", "icon-arrow-right.svg", "icon-refresh-cw.svg", "art-ajani.jpg",
    "request.js", "card-mechanics.js", "emblem-jeweled-lotus.svg", "art-command-tower.jpg", "art-krenko-foundations.jpg", "art-jace-lorwyn.jpg", "card-teysa.jpg", "card-yarok.jpg", "card-niv.jpg",
    ...["send", "log-out", "download", "pencil-line", "plus", "x", "trash-2", "check", "layers", "book-open", "undo-2", "redo-2", "upload"].map(name => `icon-${name}.svg`)]);
  if (!allowed.has(relative) && !/^mana[/\\][A-Z0-9_]+\.svg$/.test(relative)) throw new HttpError(404, "Not found.");
  let stat;
  try { stat = await fs.stat(target); } catch { throw new HttpError(404, "Not found."); }
  if (!stat.isFile()) throw new HttpError(404, "Not found.");
  if (await fs.realpath(target) !== target) throw new HttpError(403, "Linked assets are not served.");
  if (relative === "index.html") {
    const source = await fs.readFile(target, "utf8");
    const marker = '<meta id="appBase" name="application-base" content="/">';
    if (!source.includes(marker)) throw new Error("The application base element is missing.");
    let html = source.replace(marker, `<meta id="appBase" name="application-base" content="${basePath}/">`);
    if (provider === "gemini") html = html.replace('id="inferencePrivacy" hidden', 'id="inferencePrivacy"');
    if (publicAccess) html = html.replace('src="access.js?v=domain-1"', 'src="guest-access.js?v=public-1"').replace('src="storage.js?v=domain-1"', 'src="guest-storage.js?v=public-1"');
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(html), "Cache-Control": "no-cache" });
    return res.end(req.method === "HEAD" ? undefined : html);
  }
  const type = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain", ".ttf": "font/ttf" }[path.extname(target)] || "application/octet-stream";
  const revalidate = [".html", ".js", ".css"].includes(path.extname(target));
  const textType = type.startsWith("text/") || type === "image/svg+xml";
  res.writeHead(200, { "Content-Type": textType ? `${type}; charset=utf-8` : type, "Content-Length": stat.size, "Cache-Control": revalidate ? "no-cache" : "public, max-age=300" });
  if (req.method === "HEAD") return res.end();
  createReadStream(target).on("error", () => res.destroy()).pipe(res);
}

function createApp({ store, ollama, demo = null, cloudWorkspace = null, production = process.env.NODE_ENV === "production", publicOrigin = process.env.PUBLIC_ORIGIN || "", sessionSecret = process.env.SESSION_SECRET, basePath = process.env.APP_BASE_PATH || "", progressTransport = "events", gatewaySecret = null } = {}) {
  if (basePath !== "" && !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(basePath)) throw new Error("Invalid application mount path.");
  if (!["events", "poll"].includes(progressTransport)) throw new Error("Invalid progress transport.");
  if (gatewaySecret !== null && (!production || typeof gatewaySecret !== "string" || !/^[a-f0-9]{64}$/.test(gatewaySecret) || !demo || !publicOrigin.startsWith("https://"))) throw new Error("Invalid private gateway configuration.");
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
  const profile = ollama?.provider === "gemini" ? null : loadProfile();
  const model = ollama?.provider === "gemini" ? ollama.model : profile.model;
  store ||= new CardStore({ dataDir, snapshotOnly: true, scryfall: new ScryfallClient({ appName: "ManaScribe/1.0", contact: process.env.SCRYFALL_CONTACT || "Mana Scribe self-hosted" }) });
  ollama ||= new OllamaClient({ baseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434", ...profile, demo: Boolean(demo) });
  if (publicOrigin) publicOrigin = new URL(publicOrigin).origin;
  const sessions = new VisitorSessions({ secret: sessionSecret, secure: publicOrigin.startsWith("https://") });
  const limits = new RateLimiter();
  const jobs = new ChatJobs({ maxPending: demo ? 3 : 8, maxRetained: demo ? 12 : 32 });

  async function generateChat(body, stage, prepared = {}, signal) {
    const started = performance.now();
    stage("Reading your request");
    const workspace = prepared.workspace;
    const parsed = { ...(prepared.parsed || directAction(body.message, workspace) || await ollama.parseIntent(body.message, modelContext(workspace, body.message), signal)) };
    if (workspace?.cards.length && parsed.intent === "build_deck" && (!parsed.cardName || !normalizeName(body.message).includes(normalizeName(parsed.cardName)))) {
      parsed.intent = "revise_constraints"; parsed.cardName = workspace.anchor.name;
    }
    const contextual = ["explain_choice", "compare_cards", "propose_replacements", "revise_constraints"].includes(parsed.intent);
    if (parsed.intent === "clarify") return { kind: "question", message: parsed.question || "Which card or deck change should I work on?" };
    if (parsed.source !== "selection" && parsed.cardName && !normalizeName(body.message).includes(normalizeName(parsed.cardName))
        && !workspace?.cards.some(item => item.card.name === parsed.cardName) && workspace?.anchor.name !== parsed.cardName) {
      throw new HttpError(422, "I could not reliably identify the card name. Try enclosing the name in quotes.");
    }
    const format = body.format;
    stage("Searching cards");
    await store.ensureReady();
    const resolution = workspace && (contextual || !parsed.cardName) ? { status: "context", card: workspace.anchor, query: workspace.anchor.name }
      : prepared.resolution || (parsed.cardName ? await store.inferCard(parsed.cardName, selectionScope(format, parsed.intent)) : null);
    if (!resolution) throw new HttpError(422, "Name a card or load a deck to continue.");
    if (resolution.status === "ineligible") throw new HttpError(422, resolution.reason);
    if (!resolution.card) return { kind: "clarification", resolution: { ...resolution, intent: parsed.intent }, message: body.message,
      format, maxPrice: body.maxPrice };
    const anchor = resolution.card;
    if (["build_deck", "revise_constraints", "recommend_card"].includes(parsed.intent)) requireSelection(anchor, selectionScope(format, parsed.intent));
    if (["build_deck", "revise_constraints", "recommend_card"].includes(parsed.intent) && mainDeckIssue(anchor)) {
      throw new HttpError(422, `${anchor.name}: ${mainDeckIssue(anchor)}`);
    }
    stage("Building and checking synergy");
    const constraints = { ...proposedConstraints(parsed, body), format };
    const intent = parsed.intent;
    let result;
    if (["explain_choice", "compare_cards"].includes(intent)) {
      for (const name of [parsed.cardName, parsed.compareCardName].filter(Boolean)) if (!normalizeName(body.message).includes(normalizeName(name)) && !workspace?.cards.some(item => item.card.name === name)) throw new HttpError(422, "Name the cards you want to analyze, or select a card in the deck.");
      result = await analyze({ plan: parsed, workspace, store, message: body.message, constraints });
    } else if (intent === "propose_replacements") result = await replacements({ plan: parsed, workspace, store, message: body.message, constraints });
    else if (intent === "recommend_card") result = await recommendCard({ anchor, store, constraints, signal });
    else if (["build_deck", "revise_constraints"].includes(intent)) {
      if (intent === "revise_constraints" && !workspace?.cards.length) throw new HttpError(422, "Load a legal deck before revising it.");
      result = format === "commander" ? await buildCommanderDeck({ commander: anchor, store, constraints, signal })
        : await buildConstructedDeck({ anchor, format, store, constraints, signal });
    } else throw new HttpError(422, "Unsupported workspace action.");
    if (intent === "recommend_card" && !result.recommendation) throw new HttpError(422, "No legal matching cards found.");
    if (result.validation && !result.validation.ok) throw new HttpError(422, result.validation.errors.join(" "));
    if (result.kind === "commander_deck" && store.combosFor) {
      stage("Checking published combo prerequisites");
      result.comboAnalysis = await store.combosFor(result.cards, result.commanders);
      result.combos = result.comboAnalysis.matches;
    }
    stage("Preparing your recommendation");
    const proposal = ["propose_replacements", "revise_constraints"].includes(intent);
    if (proposal) result.changes = diffCards(workspace.cards, result.cards);
    const response = await ollama.explain({ message: body.message, anchor, result, intent: intent === "recommend_card" ? intent : "build_deck", signal });
    return { kind: proposal ? "proposal" : result.kind === "analysis" ? "analysis" : "result", baseRevision: workspace?.revision,
      constraints, intent, format, anchor, result, response, resolution: { status: resolution.status, query: resolution.query, name: anchor.name },
      timing: { parser: parsed.source || ollama.provider || "ollama", totalMs: Math.round(performance.now() - started) }, dataFreshness: await store.metadata(), model: { name: model, provider: ollama.provider || "ollama", used: true } };
  }

  async function handleApi(req, res, url) {
    const requestSignal = AbortSignal.timeout(14_000);
    if (req.method === "POST") {
      checkOrigin(req, publicOrigin);
      if (demo && !req.headers.origin) throw new HttpError(403, "A same-origin request is required.");
    }
    if (url.pathname === "/api/session" && req.method === "GET") {
      if (demo?.mode === "public") return sendJson(res, 200, demo.view(await demo.ensure(req, res)));
      return sendJson(res, 200, demo ? demo.view(await demo.session(req)) : { enabled: false, authenticated: true });
    }
    if (demo?.mode === "public" && (url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/api/demo/") || url.pathname.startsWith("/api/workspace"))) throw new HttpError(404, "Not found.");
    if (url.pathname === "/api/auth/config" && req.method === "GET" && demo?.mode === "accounts") {
      if (!demo.publicConfig) throw new HttpError(503, "Account sign-in setup is in progress. Please return later.");
      return sendJson(res, 200, demo.publicConfig);
    }
    if (url.pathname === "/api/auth/session" && req.method === "POST" && demo?.mode === "accounts") {
      const body = await readBody(req, 24 * 1024);
      if (Object.keys(body).sort().join() !== "idToken,refreshToken" || typeof body.idToken !== "string" || typeof body.refreshToken !== "string") throw new HttpError(400, "Verified sign-in and renewal credentials are required.");
      return sendJson(res, 200, demo.view(await demo.exchange(req, res, body.idToken, body.refreshToken)));
    }
    if (url.pathname === "/api/auth/logout" && req.method === "POST" && demo?.mode === "accounts") {
      requireAccountBinding(req, await demo.require(req));
      await readBody(req, 1024); await demo.logout(req, res);
      return sendJson(res, 200, demo.view(null));
    }
    if (url.pathname === "/api/auth/activity" && req.method === "POST" && demo?.mode === "accounts") {
      requireAccountBinding(req, await demo.require(req));
      const body = await readBody(req, 1024);
      if (Object.keys(body).length) throw new HttpError(400, "Activity requests have no fields.");
      return sendJson(res, 200, demo.view(await demo.activity(req, res)));
    }
    if (url.pathname.startsWith("/api/demo/") && demo?.mode === "accounts") throw new HttpError(410, "Invitation links have been retired. Sign in to Mana Scribe.");
    if (url.pathname === "/api/demo/login" && req.method === "POST" && demo && demo.mode !== "accounts") {
      const body = await readBody(req, 1024);
      return sendJson(res, 200, demo.view(demo.login(req, res, body.code)));
    }
    if (url.pathname === "/api/demo/claim" && req.method === "POST" && demo) {
      const body = await readBody(req, 1024);
      return sendJson(res, 200, demo.view(demo.login(req, res, body.token, { linkOnly: true })));
    }
    if (url.pathname === "/api/demo/logout" && req.method === "POST" && demo) {
      demo.logout(req, res);
      return sendJson(res, 200, demo.view(null));
    }
    if (production && ["/api/sync", "/api/ollama/pull", "/api/ollama/status"].includes(url.pathname)) throw new HttpError(404, "Not found.");
    const hostProbe = demo?.isHost(req) && ["/api/health", "/api/ready"].includes(url.pathname);
    const verifiedSession = demo && !hostProbe ? await demo.require(req) : null;
    const demoSession = verifiedSession && url.pathname.startsWith("/api/workspace") ? { ...verifiedSession, requestSignal } : verifiedSession;
    if (demo?.mode === "accounts" && !hostProbe) requireAccountBinding(req, demoSession);
    const owner = demo ? demoSession?.id : sessions.get(req, res);
    const polling = url.pathname.startsWith("/api/jobs/");
    limits.check(`${owner}:${polling ? "poll" : "api"}`, { limit: polling ? 300 : 120 });
    if (url.pathname.startsWith("/api/workspace")) {
      if (demo?.mode !== "accounts" || !cloudWorkspace) throw new HttpError(503, "Account storage is not configured.");
      limits.check(`${owner}:workspace`, { limit: 30 });
      limits.check("shared:workspace:minute", { limit: 60 });
      limits.check("shared:workspace:hour", { limit: 300, windowMs: 3600_000 });
      if (url.pathname === "/api/workspace" && req.method === "GET") {
        const [history, searches] = await Promise.all([cloudWorkspace.read(demoSession, "history"), cloudWorkspace.read(demoSession, "searches")]);
        return sendJson(res, 200, { history, searches });
      }
      if (url.pathname === "/api/workspace/library" && req.method === "GET") {
        const history = await cloudWorkspace.read(demoSession, "history");
        await store.ensureReady();
        const decks = [];
        for (const entry of history.entries.filter(item => item.kind !== "single_card")) {
          const card = await exactCard(store, entry.kind === "commander_deck" ? entry.commanders[0] : entry.anchor);
          decks.push({ id: entry.id, title: entry.title, format: entry.format, anchor: card.name, count: entry.cards.length,
            colorIdentity: card.color_identity || [], art: card.image_uris?.art_crop || card.card_faces?.[0]?.image_uris?.art_crop || null });
        }
        return sendJson(res, 200, { decks });
      }
      if (url.pathname === "/api/workspace/deck/delete" && req.method === "POST") {
        limits.check(`${demoSession.id}:deck-delete`, { limit: 6 });
        const body = await readBody(req, 1024);
        if (Object.keys(body).sort().join() !== "id,version") throw new HttpError(400, "Supply only the deck identifier and current revision.");
        const id = textInput(body.id, "Deck identifier", 36), history = await cloudWorkspace.read(demoSession, "history");
        if (!history.entries.some(entry => entry.id === id && entry.kind !== "single_card")) throw new HttpError(404, "Saved deck not found in your account.");
        if (body.version !== history.version) throw new HttpError(409, "Your cloud workspace changed in another window. Refresh saved data before deleting.");
        const saved = await cloudWorkspace.write(demoSession, "history", history.entries.filter(entry => entry.id !== id), body.version);
        return sendJson(res, 200, { history: saved, deletedId: id });
      }
      if (["/api/workspace/deck", "/api/workspace/deck/title"].includes(url.pathname) && req.method === "POST") {
        const body = await readBody(req, 160_000), rename = url.pathname.endsWith("/title");
        const fields = rename ? ["id", "title", "version"] : ["id", "cards", "constraints", "version"];
        if (Object.keys(body).sort().join() !== fields.sort().join()) throw new HttpError(400, "Supply exact deck fields and revision.");
        const id = textInput(body.id, "Deck identifier", 36), history = await cloudWorkspace.read(demoSession, "history");
        const entry = history.entries.find(item => item.id === id && item.kind !== "single_card");
        if (!entry) throw new HttpError(404, "Saved deck not found in your account.");
        if (body.version !== history.version) throw new HttpError(409, "Your cloud workspace changed in another window. Refresh saved data before saving again.");
        let updated, build;
        if (rename) updated = { ...entry, title: textInput(body.title, "Deck title", 240) };
        else {
          limits.check(`${demoSession.id}:deck-save`, { limit: 6 });
          const result = await validateDeckPayload({ format: entry.format, cards: body.cards, commander: entry.commanders[0], commanders: entry.commanders, constraints: body.constraints }, store);
          if (!result.validation.ok) throw new HttpError(422, result.validation.errors.join(" "));
          updated = { ...entry, cards: result.cards.map(item => item.card.name), constraints: result.constraints };
          build = { cloudId: entry.id, anchor: await exactCard(store, entry.anchor), format: entry.format, constraints: result.constraints, result,
            response: { text: "Your edited deck passed construction and budget checks and was saved to your account." }, model: { used: false } };
        }
        const saved = await cloudWorkspace.write(demoSession, "history", history.entries.map(item => item.id === id ? updated : item), body.version);
        return sendJson(res, 200, { history: saved, ...(build ? { build } : {}) });
      }
      if (["/api/workspace/history", "/api/workspace/searches"].includes(url.pathname) && req.method === "POST") {
        const body = await readBody(req, 160_000);
        if (Object.keys(body).some(key => !["version", "entries"].includes(key)) || !Object.hasOwn(body, "version")) throw new HttpError(400, "Supply only workspace entries and revision.");
        const kind = url.pathname.endsWith("/history") ? "history" : "searches";
        return sendJson(res, 200, await cloudWorkspace.write(demoSession, kind, body.entries, body.version));
      }
      if (["/api/workspace/import/preview", "/api/workspace/import/commit"].includes(url.pathname) && req.method === "POST") {
        limits.check(`${owner}:import`, { limit: 4 });
        limits.check("shared:import", { limit: 12 });
        const body = await readBody(req, 160_000);
        if (Object.keys(body).sort().join() !== "history,searches") throw new HttpError(400, "Supply only builds and searches for import.");
        const previewing = url.pathname.endsWith("/preview");
        if (!previewing && [body.history, body.searches].some(item => !item || Object.keys(item).sort().join() !== "entries,version")) throw new HttpError(400, "Supply exact import entries and revisions.");
        const entries = historyEntries(previewing ? body.history : body.history.entries);
        for (const entry of entries) {
          const anchor = await exactCard(store, entry.anchor);
          requireSelection(anchor, { format: entry.format, commanderOnly: entry.kind === "commander_deck" });
          if (entry.kind === "single_card") {
            for (const name of entry.cards) {
              const card = await exactCard(store, name);
              requireSelection(card, { format: entry.format, commanderOnly: false });
              if (entry.format === "commander" && (card.color_identity || []).some(color => !(anchor.color_identity || []).includes(color))) throw new HttpError(422, `${entry.title}: ${name} is outside the anchor's color identity.`);
            }
          } else {
            const result = await validateDeckPayload({ format: entry.format, cards: entry.cards, commander: entry.commanders[0], commanders: entry.commanders, constraints: entry.constraints }, store);
            if (!result.validation.ok) throw new HttpError(422, `${entry.title}: ${result.validation.errors[0]} Edit or deselect this browser build before importing.`);
          }
        }
        return sendJson(res, 200, previewing ? await cloudWorkspace.previewImport(demoSession, body) : await cloudWorkspace.commitImport(demoSession, body));
      }
      if (url.pathname === "/api/workspace/build" && req.method === "GET") {
        const id = textInput(url.searchParams.get("id"), "Build identifier", 36);
        const history = await cloudWorkspace.read(demoSession, "history");
        const entry = history.entries.find(item => item.id === id);
        if (!entry) throw new HttpError(404, "Saved build not found in your account.");
        const anchor = await exactCard(store, entry.anchor);
        let result;
        if (entry.kind === "single_card") {
          const items = [];
          for (const name of entry.cards) {
            const card = await exactCard(store, name);
            const item = scoreCard(anchor, card, entry.constraints);
            if (!item || mainDeckIssue(card) || card.legalities?.[entry.format] !== "legal") throw new HttpError(422, "A saved recommendation is no longer legal in the current catalog.");
            items.push(item);
          }
          result = { kind: "single_card", recommendation: items[0], alternatives: items.slice(1), constraints: entry.constraints };
        } else result = await validateDeckPayload({ format: entry.format, cards: entry.cards, commander: entry.commanders[0], commanders: entry.commanders, constraints: entry.constraints }, store);
        return sendJson(res, 200, { cloudId: entry.id, anchor, format: entry.format, constraints: entry.constraints, result,
          response: { text: "Saved build refreshed against the current catalog. Review its current prices and validation status." }, model: { used: false } });
      }
      throw new HttpError(404, "Not found.");
    }
    if (url.pathname === "/api/health" && req.method === "GET") {
      if (ollama.provider === "gemini") await store.ensureReady();
      const status = await ollama.status();
      const modelStatus = { reachable: status.reachable, requestedModel: model, modelAvailable: status.modelAvailable };
      return sendJson(res, 200, { ok: true, model: { provider: ollama.provider || "ollama", ...modelStatus },
        ...(ollama.provider === "gemini" ? {} : { ollamaModel: model, ollama: modelStatus }), cache: await store.metadata(), capabilities: { progressTransport, maintenance: !production && !store.snapshotOnly, asyncChat: true, employerDemo: Boolean(demo), accountAccess: demo?.mode === "accounts", accountConfigured: Boolean(demo?.publicConfig), oneClickDemo: Boolean(demo?.config?.invites.some(invite => invite.kind === "link" && demo.invite(invite.id))) }, deployment: { publicOrigin, accessRequired: Boolean(demo) } });
    }
    if (url.pathname === "/api/ready" && req.method === "GET") {
      if (ollama.provider === "gemini") await store.ensureReady();
      const status = await ollama.status();
      const metadata = await store.metadata();
      const snapshotFresh = Number.isFinite(Date.parse(metadata.updatedAt)) && Date.now() - Date.parse(metadata.updatedAt) <= 7 * 86400_000;
      const ready = status.reachable && status.modelAvailable && metadata.loaded && (!demo || (store.loaded && snapshotFresh));
      return sendJson(res, ready ? 200 : 503, { ready });
    }
    if (polling && url.pathname.endsWith("/cancel") && req.method === "POST") {
      await readBody(req, 1024);
      return sendJson(res, 200, jobs.cancel(url.pathname.split("/")[3], owner));
    }
    if (polling && url.pathname.endsWith("/events") && req.method === "GET") {
      if (progressTransport !== "events") throw new HttpError(404, "Not found.");
      const id = url.pathname.split("/")[3];
      jobs.get(id, owner);
      if (jobs.events.listenerCount(id) >= 2) throw new HttpError(429, "This request already has two progress connections.");
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 10_000);
      const timeout = setTimeout(() => res.end(), 15 * 60_000);
      let unwatch;
      const stop = () => { clearInterval(heartbeat); clearTimeout(timeout); unwatch?.(); };
      req.on("aborted", stop); res.on("close", stop);
      unwatch = jobs.watch(id, owner, job => { if (!res.writableEnded && !res.destroyed) {
        res.write(`data: ${JSON.stringify(job)}\n\n`);
        if (["complete", "failed", "canceled"].includes(job.status)) { res.end(); queueMicrotask(stop); }
      } });
      return;
    }
    if (polling && req.method === "GET") return sendJson(res, 200, jobs.get(url.pathname.slice("/api/jobs/".length), owner));
    if (url.pathname === "/api/chat" && req.method === "POST") {
      limits.check(`${owner}:chat`, { limit: 6 });
      const body = await readBody(req, 24 * 1024);
      body.message = textInput(body.message, "Message", demo ? 700 : 1500);
      if (body.anchorName !== undefined) body.anchorName = textInput(body.anchorName, "Selected card");
      body.format = formatInput(body.format);
      body.maxPrice = body.maxPrice ?? 2;
      if (typeof body.maxPrice !== "number" || !Number.isFinite(body.maxPrice) || body.maxPrice < 0.25 || body.maxPrice > 50) throw new HttpError(400, "Budget must be between $0.25 and $50.");
      body.constraints = constraintsInput({ ...body.constraints, maxPrice: body.maxPrice });
      for (const name of [...body.constraints.locked, ...body.constraints.excluded, ...Object.keys(body.constraints.owned)]) await exactCard(store, name);
      const prepared = { workspace: await readWorkspace(body.context, store) };
      if (body.anchorName) {
        if (!["build_deck", "recommend_card"].includes(body.intent)) throw new HttpError(400, "Select a supported request type.");
        const selected = await store.resolveCard(body.anchorName);
        if (!selected || selected.name !== body.anchorName) throw new HttpError(422, "Select an exact card from the suggested choices.");
        requireSelection(selected, selectionScope(body.format, body.intent));
        prepared.parsed = { intent: body.intent, cardName: body.anchorName, source: "selection" };
        prepared.resolution = { status: "selected", card: selected, query: body.anchorName };
      } else {
        prepared.parsed = directRequest(body.message);
        if (prepared.parsed) {
          prepared.resolution = await store.inferCard(prepared.parsed.cardName, selectionScope(body.format, prepared.parsed.intent));
          if (prepared.resolution.status === "ineligible") throw new HttpError(422, prepared.resolution.reason);
          if (prepared.resolution.card) requireSelection(prepared.resolution.card, selectionScope(body.format, prepared.parsed.intent));
          if (!prepared.resolution.card) return sendJson(res, 200, { kind: "clarification", resolution: { ...prepared.resolution, intent: prepared.parsed.intent },
            message: body.message, format: body.format, maxPrice: body.maxPrice });
        }
      }
      if (demo) {
        jobs.assertAvailable(owner);
        await demo.admit(demoSession.inviteId);
      }
      const jobId = jobs.submit(owner, (stage, signal) => generateChat(body, stage, prepared, signal));
      return sendJson(res, 202, { jobId, status: "queued" });
    }
    if (url.pathname === "/api/autocomplete" && req.method === "GET") {
      const q = String(url.searchParams.get("q") || "").trim();
      if (q.length > 160) throw new HttpError(400, "Search is too long.");
      const scope = searchScope(url);
      if (url.searchParams.has("partnerFor")) {
        if (scope.format !== "commander") throw new HttpError(400, "Partner search requires Commander.");
        const pool = await partnerCards(store, textInput(url.searchParams.get("partnerFor"), "Primary Commander"));
        const { CardNames } = require("./src/card-names");
        return sendJson(res, 200, { data: q.length < 2 ? [] : new CardNames(pool).matches(q).map(item => item.card.name) });
      }
      return sendJson(res, 200, { data: q.length < 2 ? [] : await store.autocomplete(q, scope) });
    }
    if (url.pathname === "/api/gallery" && req.method === "GET") {
      const allowed = ["format", "page", "partnerFor"];
      if ([...url.searchParams.keys()].some(key => !allowed.includes(key) || url.searchParams.getAll(key).length > 1)) throw new HttpError(400, "Invalid gallery query.");
      const page = url.searchParams.get("page") || "1";
      if (!/^(?:[1-9]|1[0-9]|2[0-5])$/.test(page)) throw new HttpError(400, "Choose an available card page.");
      return sendJson(res, 200, await cardGallery(store, { format: formatInput(url.searchParams.get("format")), page: Number(page),
        partnerFor: url.searchParams.has("partnerFor") ? textInput(url.searchParams.get("partnerFor"), "Primary Commander") : null }));
    }
    if (url.pathname === "/api/commanders" && req.method === "GET") {
      const page = url.searchParams.get("page") || "1";
      if (!/^(?:[1-9]|10)$/.test(page) || url.searchParams.getAll("page").length > 1 || [...url.searchParams.keys()].some(key => key !== "page")) throw new HttpError(400, "Choose a commander page from 1 to 10.");
      return sendJson(res, 200, await rankedCommanders(store, Number(page)));
    }
    if (url.pathname === "/api/selection" && req.method === "GET") {
      const name = textInput(url.searchParams.get("name"), "Card name");
      const scope = searchScope(url);
      const partnerFor = url.searchParams.has("partnerFor") ? textInput(url.searchParams.get("partnerFor"), "Primary Commander") : null;
      if (partnerFor && scope.format !== "commander") throw new HttpError(400, "Partner search requires Commander.");
      const resolution = partnerFor ? await partnerSearch(store, partnerFor, name) : await store.inferCard(name, scope);
      if (resolution.status === "ineligible") throw new HttpError(422, resolution.reason);
      if (resolution.card) requireSelection(resolution.card, partnerFor ? { format: "commander" } : scope);
      const canPartner = !partnerFor && resolution.card && scope.commanderOnly ? (await partnerCards(store, resolution.card.name)).length > 0 : false;
      return sendJson(res, 200, { ...resolution, canPartner });
    }
    if (url.pathname === "/api/card" && req.method === "GET") {
      const name = textInput(url.searchParams.get("name"), "Card name");
      const card = await store.resolveCard(name);
      if (card) requireSelection(card, searchScope(url));
      return sendJson(res, card ? 200 : 404, card || { error: "Card not found." });
    }
    if (url.pathname === "/api/deck/validate" && req.method === "POST") {
      limits.check(`${demoSession?.inviteId || owner}:validation`, { limit: 12 });
      return sendJson(res, 200, await validateDeckPayload(await readBody(req), store));
    }

    // Maintenance cannot run through the public deployment, even with forged headers.
    if (["/api/sync", "/api/ollama/pull", "/api/ollama/status"].includes(url.pathname)) {
      if (production || store.snapshotOnly || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) throw new HttpError(404, "Not found.");
      if (url.pathname === "/api/sync" && req.method === "POST") return sendJson(res, 200, await store.refreshBulkData());
      if (url.pathname === "/api/ollama/status" && req.method === "GET") return sendJson(res, 200, await ollama.status());
      if (url.pathname === "/api/ollama/pull" && req.method === "POST") {
        await readBody(req);
        return sendJson(res, 200, { pulled: model, result: await ollama.pull(model), status: await ollama.status() });
      }
    }
    throw new HttpError(404, "Not found.");
  }

  const server = http.createServer(async (req, res) => {
    securityHeaders(res, demo?.publicConfig);
    if (publicOrigin.startsWith("https://")) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    try {
      if (gatewaySecret !== null) {
        const { timingSafeEqual } = require("node:crypto");
        const supplied = req.headers["x-manascribe-gateway"];
        if (typeof supplied !== "string" || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(gatewaySecret))) throw new HttpError(404, "Not found.");
      }
      if (req.url.length > 2048) throw new HttpError(414, "Request URL is too long.");
      if (!["GET", "HEAD", "POST"].includes(req.method)) throw new HttpError(405, "Method not allowed.");
      // Ignore client-supplied forwarding headers for this global backstop.
      limits.check(`network:${req.socket.remoteAddress}`, { limit: demo ? 360 : 1500 });
      const url = new URL(req.url, "http://jankbot.internal");
      if (basePath) {
        if (url.pathname === basePath) { res.writeHead(308, { Location: `${basePath}/${url.search}`, "Cache-Control": "no-store" }); return res.end(); }
        if (!url.pathname.startsWith(basePath + "/")) throw new HttpError(404, "Not found.");
        url.pathname = url.pathname.slice(basePath.length);
      }
      if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
      else {
        if (gatewaySecret === null && url.pathname === "/" && publicOrigin && /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(req.headers.host || "")) {
          res.writeHead(302, { Location: `${publicOrigin}${basePath}/`, "Cache-Control": "no-store" });
          return res.end();
        }
        let pathname;
        try { pathname = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, "Invalid URL encoding."); }
        await serveStatic(req, res, pathname, basePath, ollama.provider || "ollama", demo?.mode === "public");
      }
    } catch (error) {
      if (error.status === 429) res.setHeader("Retry-After", "60");
      if (!error.status) console.error(JSON.stringify({ event: "request_failed", error: error.message }));
      sendJson(res, error.status || 503, { error: error.status ? error.message : "A required service failed. Try again when service is restored." });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.timeout = 20_000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = demo ? 48 : 128;
  server.maxRequestsPerSocket = 100;
  return { server, store, ollama, jobs };
}

async function main() {
  let demo = null;
  if (process.env.NODE_ENV === "production") {
    if (!process.env.DEMO_CONFIG || !process.env.DEMO_USAGE_PATH || !process.env.PUBLIC_ORIGIN?.startsWith("https://")) {
      throw new Error("Public hosting requires employer access configuration and an HTTPS public origin.");
    }
    const config = JSON.parse(await fs.readFile(process.env.DEMO_CONFIG, "utf8"));
    let identity = null;
    if (process.env.FIREBASE_CONFIG) identity = new FirebaseIdentity(JSON.parse(await fs.readFile(process.env.FIREBASE_CONFIG, "utf8")));
    demo = new AccountAccess({ config, usagePath: process.env.DEMO_USAGE_PATH, identity });
    await demo.initialize();
  }
  const cloudWorkspace = demo?.publicConfig ? new CloudWorkspace({ projectId: demo.publicConfig.projectId }) : null;
  const { server, store } = createApp({ demo, cloudWorkspace });
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  await store.ensureReady();
  server.listen(port, host, () => console.log(`Mana Scribe listening on http://${host}:${port}`));
  const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 10_000).unref(); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { createApp, validateDeckPayload, validateConstructedDeck, deckStats };

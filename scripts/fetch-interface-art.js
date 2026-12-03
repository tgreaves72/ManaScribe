const fs = require("node:fs/promises");
const path = require("node:path");
const headers = { "User-Agent": "ManaScribe/1.0 (portfolio interface assets)", Accept: "application/json" };
async function main() {
  const root = path.join(__dirname, "../public");
  const response = await fetch("https://api.scryfall.com/symbology", { headers });
  if (!response.ok) throw new Error("Scryfall symbology is unavailable.");
  const symbols = (await response.json()).data.filter(symbol => symbol.represents_mana && symbol.svg_uri);
  await fs.mkdir(path.join(root, "mana"), { recursive: true });
  for (const symbol of symbols) {
    const url = new URL(symbol.svg_uri), filename = path.posix.basename(url.pathname);
    if (url.origin !== "https://svgs.scryfall.io" || !/^[A-Z0-9_]+\.svg$/.test(filename)) throw new Error("Unexpected mana asset URL.");
    const image = await fetch(url);
    const svg = await image.text();
    if (!image.ok || !svg.includes("<svg") || /<script|<foreignObject|\bon\w+=|https?:\/\//i.test(svg.replace(/xmlns=["']http:\/\/www.w3.org\/2000\/svg["']/g, ""))) throw new Error("Unsafe mana SVG.");
    await fs.writeFile(path.join(root, "mana", filename), svg);
    await new Promise(resolve => setTimeout(resolve, 110));
  }
  const portrait = await fetch("https://api.scryfall.com/cards/lrw/1", { headers });
  if (!portrait.ok) throw new Error("Ajani artwork metadata is unavailable.");
  const card = await portrait.json(), art = new URL(card.image_uris.art_crop); art.search = "";
  if (card.name !== "Ajani Goldmane" || art.origin !== "https://cards.scryfall.io") throw new Error("Unexpected portrait.");
  const image = await fetch(art, { headers: { "User-Agent": headers["User-Agent"], Accept: "image/jpeg" } });
  if (!image.ok || !image.headers.get("content-type").startsWith("image/jpeg")) throw new Error("Ajani artwork is unavailable.");
  await fs.writeFile(path.join(root, "art-ajani.jpg"), Buffer.from(await image.arrayBuffer()));
  console.log(`Downloaded ${symbols.length} local mana symbols and Ajani Goldmane by ${card.artist}.`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

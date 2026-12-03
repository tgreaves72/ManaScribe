const fs = require("node:fs/promises");
const path = require("node:path");
const { CardStore } = require("../src/scryfall");

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const store = new CardStore({ dataDir: path.resolve(__dirname, "../data"), snapshotOnly: true });
  await store.ensureReady();
  const result = { capturedAt: new Date().toISOString().slice(0, 10), formats: {} };
  try {
    for (const format of ["modern", "standard", "pioneer", "pauper"]) {
      const source = `https://www.mtggoldfish.com/format-staples/${format}`;
      const records = new Map(), boundaries = [];
      for (const category of ["creatures", "spells", "lands"]) {
        const response = await fetch(`${source}/full/${category}`, { signal: AbortSignal.timeout(30000), redirect: "error" });
        if (!response.ok) throw Error(`Ranking publisher returned ${response.status}`);
        await page.setContent(await response.text());
        const rows = await page.locator("table.table-staples tbody tr").evaluateAll(rows => rows.map(row => {
          const cells = [...row.querySelectorAll("td")];
          return { name: cells[1]?.querySelector("a")?.textContent?.trim(), percent: Number(cells.at(-2)?.textContent?.trim().replace("%", "")) };
        }).filter(row => row.name));
        if (!rows.length || rows.some(row => !Number.isFinite(row.percent))) throw Error(`Invalid ${format} ${category} usage data`);
        boundaries.push(rows.length >= 50 ? rows.at(-1).percent : 0);
        for (const row of rows) {
          const matches = store.nameIndex.exactMatches(row.name), card = matches.length === 1 ? matches[0] : null;
          if (!card) throw Error(`Unresolved ${format} ranking: ${row.name}`);
          if (card.legalities?.[format] === "legal") records.set(card.name, { name: card.name, percent: row.percent });
        }
      }
      const ranked = [...records.values()].sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
      const cards = ranked.slice(0, 100).map(row => row.name);
      if (cards.length !== 100) throw Error(`Expected 100 legal ${format} cards, received ${cards.length}`);
      result.formats[format] = { source, metric: "100 popular legal cards ranked by published deck percentage across creature, spell and land tables; alphabetical ties",
        completeTop100Coverage: boundaries.every(percent => percent <= ranked[99].percent), cards };
      console.log(`${format}: ${cards.length} exact, legal card names`);
    }
    await fs.writeFile(path.resolve(__dirname, "../src/format-rankings.json"), JSON.stringify(result, null, 2) + "\n");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

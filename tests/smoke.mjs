// Smoke test: every route renders without errors, at phone and desktop sizes, day and night, with no
// sideways scroll and no "NaN"/"undefined" in the text.
//   node tests/smoke.mjs [screenshot folder]
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { serve, browser } from "./driver.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const port = 10000 + Math.floor(Math.random() * 5000);
const server = await serve(root, port);
const b = await browser();
const base = `http://127.0.0.1:${port}/`;
const first = await b.eval("0").catch(() => 0);
const ROUTES = ["stats", "card/pidgeot-ex-obf-164", "card/radiant-charizard", "drafts", "draft/2024-12-08", "draft/2022-07-10/dillon-b", "draft/2024-12-08/tom-f", "player/tom-f", "player/dillon-b", "cube", "card/nest-ball", "changes", "packs", "packs/abc123/12-4-18-1-1", "rules", "faq", "record", "quality", "card/filbeys-cube-trophy-1st", "card/talonflame-sts-96", "card/no-such-card", "disclaimer", "stats?at=3", "changes/3", "rules/r4", "rules/lists", "card/mew-ex-mew-151", "stats/ratings", "stats/ratings?at=2", "stats/cards", "stats/honours", "stats/hof", "stats/ratings?at=0", "live", "live/abc123/8-4-18-1-a-30", "live/deck/broken"];
const SIZES = [[360, 740, true], [1280, 900, false]];
const fails = [];
try {
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    for (const theme of ["day", "night"]) {
      await b.goto(base + "#stats", 1800);
      await b.eval(`localStorage.setItem("fc-theme", ${JSON.stringify(JSON.stringify(theme))}); document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      for (const r of ROUTES) {
        await b.eval(`location.hash = ${JSON.stringify("#" + r)}`);
        await new Promise((ok) => setTimeout(ok, 500));
        const res = await b.eval(`(() => { const s = document.querySelector(".screen:not([hidden])"); const t = s ? s.innerText : "";
          return { screen: s?.id, len: t.length, bad: /\\bNaN\\b|\\bundefined\\b|\\[object Object\\]/.test(t), wide: document.documentElement.scrollWidth > innerWidth + 1, oops: /Something went wrong/.test(t) }; })()`);
        const tag = `${r} @${w} ${theme}`;
        if (!res.screen) fails.push(`${tag}: no screen shown`);
        if (res.oops) fails.push(`${tag}: render error`);
        if (res.bad) fails.push(`${tag}: NaN/undefined in the text`);
        if (res.wide) fails.push(`${tag}: sideways scroll`);
        if (shots && (theme === "night" || w > 400)) await b.shot(join(shots, `${r.replace(/[\/?=]/g, "_")}-${w}-${theme}.png`));
      }
    }
  }
  // Packs: the opened pack is a face-down grid (tap any card, in any order), and "Reveal all" must not move the page
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#packs/abc123/8-4-18-now-0", 1800);
    await b.eval(`document.getElementById("pkMain").click()`);
    await new Promise((ok) => setTimeout(ok, 1200));
    const g = await b.eval(`({ down: document.querySelectorAll("#pkOpen .pk-card[data-pk-flip]").length, txt: document.getElementById("pkMain").textContent })`);
    if (g.down !== 18 || g.txt !== "Reveal all") fails.push(`packs @${w}: expected 18 face-down cards and "Reveal all" (got ${g.down}, "${g.txt}")`);
    await b.eval(`document.querySelector('#pkOpen [data-pk-flip="5"]').click()`);
    await new Promise((ok) => setTimeout(ok, 1200));
    const one = await b.eval(`({ up: document.querySelectorAll("#pkOpen .pk-card.flipped").length, sixth: document.querySelectorAll("#pkOpen .pk-cards .pk-card")[5].classList.contains("flipped") })`);
    if (one.up !== 1 || !one.sixth) fails.push(`packs @${w}: tapping card 6 should flip just that card (${JSON.stringify(one)})`);
    await b.eval(`scrollTo(0, 150)`);
    await new Promise((ok) => setTimeout(ok, 300));
    const y0 = await b.eval("scrollY");
    await b.eval(`document.getElementById("pkMain").click()`);
    await new Promise((ok) => setTimeout(ok, 2000));
    const r = await b.eval(`({ y: scrollY, up: document.querySelectorAll("#pkOpen .pk-card.flipped").length, dis: document.getElementById("pkMain").disabled, log: !!document.querySelector("#pkOpen .pk-log") })`);
    if (y0 < 1 || r.y !== y0) fails.push(`packs @${w}: "Reveal all" moved the page (scrollY ${y0} → ${r.y})`);
    if (r.up !== 18 || !r.dis || !r.log) fails.push(`packs @${w}: after "Reveal all" expected 18 face up, a disabled button and the Expedition log (${JSON.stringify(r)})`);
  }
  // Stats: tapping a card opens the shared card popup in place (no navigation), and it closes cleanly without moving the page
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 2200);
    const s0 = await b.eval(`(() => { const a = [...document.querySelectorAll('#screen-stats a[href^="#card/"]')].find(a => a.querySelector(".cimg")); if(!a) return null;
      a.scrollIntoView({ block:"center" }); return { hash: location.hash }; })()`);
    if (!s0) { fails.push(`stats @${w}: no card tile to tap`); continue; }
    await new Promise((ok) => setTimeout(ok, 300));
    s0.hash = await b.eval("location.hash");   // after the scroll settles: the scroll-spy may have moved #stats → #stats/hof
    const y0 = await b.eval("scrollY");
    await b.eval(`[...document.querySelectorAll('#screen-stats a[href^="#card/"]')].find(a => a.querySelector(".cimg")).click()`);
    await new Promise((ok) => setTimeout(ok, 700));
    const o = await b.eval(`({ open: !document.getElementById("sheetBack").hidden, pop: !!document.querySelector("#sheet .cpop"), hash: location.hash, ghosts: document.querySelectorAll(".sheet-ghost").length })`);
    if (!o.open || !o.pop || o.hash !== s0.hash || o.ghosts) fails.push(`stats @${w}: tapping a card should open the popup in place (${JSON.stringify(o)}, hash before ${s0.hash})`);
    await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`);
    await new Promise((ok) => setTimeout(ok, 700));
    const c = await b.eval(`({ hidden: document.getElementById("sheetBack").hidden, ghosts: document.querySelectorAll(".sheet-ghost").length, y: scrollY, ov: document.body.style.overflow })`);
    if (!c.hidden || c.ghosts || c.y !== y0 || c.ov) fails.push(`stats @${w}: Esc should close the popup cleanly without moving the page (${JSON.stringify(c)}, scrollY before ${y0})`);
  }
  // Honours: the Trophy Case shows three rows (1st, 2nd, 3rd), each with a medal and at least one player, and the podium
  // drought demerit (Desert Crossing) renders as a cracked-iron medallion with a player
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats/honours", 2200);
    const hc = await b.eval(`(() => { const rows = [...document.querySelectorAll("#st-awards .st-award.wide .st-case .r")];
      const dm = [...document.querySelectorAll("#st-awards .st-award.demerit")].find(a => a.querySelector(".hd")?.textContent === "Desert Crossing");
      return { rows: rows.length, ok: rows.every(r => r.querySelector(".dr-medal") && r.querySelector('.nm a[href^="#player/"]')), labels: rows.map(r => r.querySelector(".lb")?.textContent).join(),
        drought: !!dm, iron: !!dm?.querySelector("svg.st-emb.dm"), who: !!dm?.querySelector('.who a[href^="#player/"]') }; })()`);
    if (hc.rows !== 3 || !hc.ok || hc.labels !== "1st,2nd,3rd") fails.push(`honours @${w}: the Trophy Case should show 1st, 2nd and 3rd rows, each with a medal and a player (${JSON.stringify(hc)})`);
    if (!hc.drought || !hc.iron || !hc.who) fails.push(`honours @${w}: the Desert Crossing demerit should render as a cracked-iron medallion naming a player (${JSON.stringify(hc)})`);
  }
  // Threat cards: the passport page lists up to 10, the popup up to 5, and tapping one opens the card popup in place
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#player/tom-f", 2200);
    const pg = await b.eval(`({ n: document.querySelectorAll("#drThreat .dr-threat li").length, links: document.querySelectorAll('#drThreat .dr-threat a.dr-ct[href^="#card/"]').length })`);
    if (pg.n < 1 || pg.n > 10 || pg.links !== pg.n) fails.push(`player/tom-f @${w}: expected 1–10 threat cards, each a card link (${JSON.stringify(pg)})`);
    await b.eval(`document.querySelector("#drThreat a.dr-ct").click()`);
    await new Promise((ok) => setTimeout(ok, 700));
    const cp = await b.eval(`({ pop: !!document.querySelector("#sheet .cpop"), hash: location.hash })`);
    if (!cp.pop || cp.hash !== "#player/tom-f") fails.push(`player/tom-f @${w}: tapping a threat card should open the card popup in place (${JSON.stringify(cp)})`);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 2200);
    await b.eval(`document.querySelector('#screen-stats a[href="#player/tom-f"]').click()`);
    await new Promise((ok) => setTimeout(ok, 700));
    const pp = await b.eval(`({ n: document.querySelectorAll("#sheet .ppop .ppop-th li").length, hash: location.hash })`);
    if (pp.n < 1 || pp.n > 5 || pp.hash !== "#stats") fails.push(`passport popup @${w}: expected 1–5 threat cards (${JSON.stringify(pp)})`);
  }
  // Cube filters: one type selector (in the panel only), Stage reads Basic / Stage 1 / Stage 2, BREAK and LV.X are Rule box
  // chips that find their cards, and an old saved "stage: break" filter carries over to the Rule box chip
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1500);
    await b.eval(`localStorage.setItem("fc-cube-filters", JSON.stringify({ stage:["break"] }))`);
    await b.goto("about:blank", 200);
    await b.goto(base + "#cube", 1800);
    const m = await b.eval(`({ rb: JSON.parse(localStorage.getItem("fc-cube-filters")).rb, n: +document.querySelector("#cbBar .cb-count b").textContent })`);
    if (!m.rb?.includes("BREAK") || !(m.n > 0)) fails.push(`cube @${w}: a saved stage:break filter should become Rule box BREAK and find cards (${JSON.stringify(m)})`);
    await b.eval(`document.querySelector("#cbBar [data-cbclear], #cbBar [data-cbrm]").click()`);
    await new Promise((ok) => setTimeout(ok, 300));
    await b.eval(`document.querySelector("#cbBar .cb-fbtn").click()`);
    await new Promise((ok) => setTimeout(ok, 500));
    const p = await b.eval(`(() => { const sec = id => [...document.querySelectorAll("#cbFp [aria-labelledby='cbG-" + id + "'] .cb-chip")].map(x => x.textContent.trim());
      return { typeSel: document.querySelectorAll("[data-cbf^='type:']").length, typeOutside: document.querySelectorAll("#screen-cube [data-cbf^='type:']:not(#cbFp *)").length,
        stage: sec("stage"), rb: sec("rb") }; })()`);
    if (p.typeOutside || !p.typeSel) fails.push(`cube @${w}: type chips should appear once, inside the filter panel (${JSON.stringify(p)})`);
    if (p.stage.join() !== "Basic,Stage 1,Stage 2") fails.push(`cube @${w}: Stage should read Basic / Stage 1 / Stage 2 (got ${p.stage.join(" / ")})`);
    if (!p.rb.includes("BREAK")) fails.push(`cube @${w}: BREAK should be a Rule box chip (got ${p.rb.join(" / ")})`);
    const count = () => b.eval(`+document.querySelector("#cbBar .cb-count b").textContent`);
    await b.eval(`document.querySelector('#cbFp [data-cbf="rb:BREAK"]').click()`); await new Promise((ok) => setTimeout(ok, 300));
    const nBreak = await count();
    await b.eval(`document.getElementById("cbRet").click()`); await new Promise((ok) => setTimeout(ok, 300));
    await b.eval(`document.querySelector('#cbFp [data-cbf="rb:BREAK"]').click()`); await new Promise((ok) => setTimeout(ok, 300));
    await b.eval(`document.querySelector('#cbFp [data-cbf="rb:LV.X"]')?.click()`); await new Promise((ok) => setTimeout(ok, 300));
    const nLvx = await count();
    const want = await b.eval(`(() => { const d = [...document.querySelectorAll("#cbResults a[href^='#card/']")].length; return d; })()`);
    if (!(nBreak > 0) || !(nLvx > 0) || want !== nLvx) fails.push(`cube @${w}: BREAK and LV.X (with retired) should each find cards (BREAK ${nBreak}, LV.X ${nLvx}, tiles ${want})`);
    await b.eval(`localStorage.removeItem("fc-cube-filters")`);
  }
  // Town page decks: List by default on phones and Cards on desktop, until a pick (remembered in fc-deck-view);
  // #draft/<date>/<slug> opens that deck, scrolls to it and lights it up, and its button copies that same link;
  // the deck photo popup never scrolls, so its zoom buttons stay in view
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1500);
    await b.eval(`localStorage.removeItem("fc-deck-view")`);
    await b.eval(`location.hash = "#draft/2024-12-08/eric-g"`);
    await new Promise((ok) => setTimeout(ok, 700));
    const d = await b.eval(`(() => { const d = document.getElementById("dr-deck-eric-g"), r = d.getBoundingClientRect();
      return { view: document.getElementById("drDecks").dataset.view, open: d.open, hl: d.classList.contains("dr-hl"), inView: r.top >= 0 && r.top < innerHeight / 2, others: document.querySelectorAll("details.dr-deck[open]").length }; })()`);
    const want = w <= 640 ? "list" : "tiles";
    if (d.view !== want) fails.push(`draft @${w}: decks should default to ${want} (got ${d.view})`);
    if (!d.open || !d.hl || !d.inView || d.others !== 1) fails.push(`draft @${w}: #draft/<date>/<slug> should open, show and highlight just that deck (${JSON.stringify(d)})`);
    await b.eval(`window.__fcCopied = null; navigator.clipboard.writeText = t => { window.__fcCopied = t; return Promise.resolve(); }; delete navigator.share; document.querySelector("#dr-deck-eric-g [data-dr-share]").click()`);
    await new Promise((ok) => setTimeout(ok, 200));
    const c = await b.eval(`({ url: window.__fcCopied, btn: document.querySelector("#dr-deck-eric-g [data-dr-share]").textContent })`);
    if (!/#draft\/2024-12-08\/eric-g$/.test(c.url || "") || !/Link copied/.test(c.btn)) fails.push(`draft @${w}: the deck's link button should copy #draft/2024-12-08/eric-g and say so (${JSON.stringify(c)})`);
    await b.eval(`document.querySelector('#drDecks [data-dr-view="${want === "list" ? "tiles" : "list"}"]').click(); location.hash = "#draft/2024-12-08"`);
    await new Promise((ok) => setTimeout(ok, 600));
    const kept = await b.eval(`document.getElementById("drDecks").dataset.view`);
    if (kept === want) fails.push(`draft @${w}: a picked deck view should be remembered (still ${kept})`);
    await b.eval(`localStorage.removeItem("fc-deck-view"); document.querySelector("#dr-deck-tom-f").open = true; document.querySelector("#dr-deck-tom-f [data-dr-photo]").click()`);
    await new Promise((ok) => setTimeout(ok, 900));
    const z = await b.eval(`(() => { const s = document.getElementById("sheet"), t = s.querySelector(".dr-zoom-tools").getBoundingClientRect();
      return { scrolls: s.scrollHeight > s.clientHeight + 1, toolsTop: Math.round(t.top), toolsBottom: Math.round(t.bottom), vh: innerHeight }; })()`);
    if (z.scrolls || z.toolsTop < 0 || z.toolsBottom > z.vh) fails.push(`draft @${w}: the photo popup's zoom buttons should be on screen without scrolling (${JSON.stringify(z)})`);
    await b.eval(`document.querySelector("#sheet [data-close]").click()`);
    await new Promise((ok) => setTimeout(ok, 400));
  }
  // Types by role: the section renders its five charts and the how-to, tech cards link with the card preview, and known
  // decks classify by the points rule (Adam K. 18 Aug 2024: Water Main, Lightning 2-2-1 = 9 points Support; Tom F.: Water
  // and Colorless 4-3-1 = 13 points both Main, Lightning Tech)
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats/cards", 2000);
    const r = await b.eval(`(() => { const sec = document.getElementById("st-roles"), M = FC.trModel();
      const deck = who => { const d = M.decks.find(x => x.s.date === "2024-08-18" && x.s.player === who); return d ? Object.fromEntries(Object.entries(d.prof).map(([t, p]) => [t, p.role + " " + p.b + "-" + p.s1 + "-" + p.s2 + " " + p.pts])) : null; };
      return { zone: sec?.dataset.zone, charts: sec ? sec.querySelectorAll(".chart-block").length : 0, rows: sec ? sec.querySelectorAll(".tr-rows > li").length : 0,
        links: sec ? sec.querySelectorAll("#trTech a.cl[data-card]").length : 0, how: sec?.querySelector("details.st-how summary")?.textContent,
        wide: !sec || [...sec.querySelectorAll("*")].some(x => x.getBoundingClientRect().right > innerWidth + 1) || document.documentElement.scrollWidth > innerWidth + 1, adam: deck("Adam K."), tom: deck("Tom F.") }; })()`);
    const tag = `types by role @${w}`;
    if (r.zone !== "wilds" || r.charts !== 5 || r.rows < 20) fails.push(`${tag}: expected the section in the wilds zone with 5 charts (${JSON.stringify({ zone: r.zone, charts: r.charts, rows: r.rows })})`);
    if (r.links < 5) fails.push(`${tag}: top tech cards should be card links with data-card (got ${r.links})`);
    if (r.how !== "How are Main, Support and Tech worked out?") fails.push(`${tag}: missing the how-it-works block (${r.how})`);
    if (r.wide) fails.push(`${tag}: something in the section runs off the side of the screen`);
    if (r.adam?.water?.split(" ")[0] !== "main" || r.adam?.lightning !== "support 2-2-1 9") fails.push(`${tag}: Adam K. 2024-08-18 should be Water Main, Lightning Support 2-2-1 9 (${JSON.stringify(r.adam)})`);
    if (r.tom?.water?.split(" ")[0] !== "main" || r.tom?.colorless !== "main 4-3-1 13" || r.tom?.lightning?.split(" ")[0] !== "tech") fails.push(`${tag}: Tom F. 2024-08-18 should be Water + Colorless Main, Lightning Tech (${JSON.stringify(r.tom)})`);
  }
} finally {
  if (b.errors.length) fails.push(...[...new Set(b.errors)].map((e) => "console: " + e));
  await b.close(); server.close();
}
console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : `OK: ${ROUTES.length} routes × ${SIZES.length} sizes × 2 themes, plus the pack grid, "Reveal all" scroll check, the Stats card popup, the Honours Trophy Case and drought demerit, the threat cards, the Cube filter panel (one type selector, BREAK / LV.X under Rule box), the town page decks (default view, deck links, photo popup) and the Types by role section`);
process.exit(fails.length ? 1 : 0);

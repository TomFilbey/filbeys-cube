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
  // Drafts search and filters: the search finds a player (not "Rotom" for "tom"), a card from a partial, accented or
  // misspelt name, and a draft by number; filters combine, show as removable chips and clear; the state round-trips
  // through the hash; a deck result opens its deep link; on phones the Filters sheet opens and Back closes it (keeping the
  // picks), with 44px tap targets and no sideways scroll at 360
  const drType = (q) => b.eval(`(() => { const i = document.getElementById("drQ"); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles:true })); })()`);
  const drRes = () => b.eval(`({ decks: [...document.querySelectorAll("#drRgD + .dr-rlist .dr-res")].map(li => ({ l1: li.querySelector(".l1").textContent.replace(/\\s+/g, " "), href: li.querySelector("[data-drr]").getAttribute("href"), cards: [...li.querySelectorAll(".dr-rmatch a.cl[data-card]")].map(a => a.textContent) })),
    drafts: [...document.querySelectorAll("#drRgT + .dr-rlist [data-drr]")].map(a => a.getAttribute("href")), count: document.getElementById("drCount").textContent, hash: location.hash })`);
  for (const [w, h, mobile] of [[360, 740, true], [1280, 900, false]]) {
    await b.viewport(w, h, mobile);
    const tag = `drafts search @${w}`;
    await b.goto("about:blank", 200);
    await b.goto(base + "#drafts", 1800);
    await drType("tom"); await new Promise((ok) => setTimeout(ok, 400));
    let r = await drRes();
    if (!r.decks.length || !r.decks.every((d) => /Tom F\./.test(d.l1)) || r.hash !== "#drafts?q=tom") fails.push(`${tag}: "tom" should find only Tom F.'s decks and put q=tom in the hash (${JSON.stringify({ n: r.decks.length, first: r.decks[0]?.l1, hash: r.hash })})`);
    for (const [q, want] of [["Pokémon comm", /^Pokemon Communication/], ["gardevior", /^Gardevoir/], ["rare candy", /^Rare Candy/]]) {
      await drType(q); await new Promise((ok) => setTimeout(ok, 400));
      r = await drRes();
      if (!r.decks.length || !r.decks.every((d) => d.cards.some((c) => want.test(c)))) fails.push(`${tag}: "${q}" should find decks with the card marked (${JSON.stringify(r.decks.slice(0, 2))})`);
    }
    await drType("Draft 7"); await new Promise((ok) => setTimeout(ok, 400));
    r = await drRes();
    if (r.drafts.join() !== "#draft/2023-01-29" || r.decks.length !== 10 || !r.decks.every((d) => d.href.startsWith("#draft/2023-01-29/"))) fails.push(`${tag}: "Draft 7" should find Town 7 and its 10 decks (${JSON.stringify({ drafts: r.drafts, decks: r.decks.length })})`);
    // keyboard: "/" focuses the search, ↓ walks into the results
    await b.eval(`document.activeElement.blur(); document.dispatchEvent(new KeyboardEvent("keydown", { key:"/", bubbles:true, cancelable:true }))`);
    const k1 = await b.eval(`document.activeElement?.id`);
    await b.eval(`document.getElementById("drQ").dispatchEvent(new KeyboardEvent("keydown", { key:"ArrowDown", bubbles:true, cancelable:true }))`);
    const k2 = await b.eval(`document.activeElement?.matches("[data-drr]") ? document.activeElement.getAttribute("href") : null`);
    if (k1 !== "drQ" || !k2) fails.push(`${tag}: "/" should focus the search and ↓ the first result (${k1}, ${k2})`);
    // a deck result opens its deep link: the town page, that deck open, in view and lit up
    await drType("guzma"); await new Promise((ok) => setTimeout(ok, 400));
    const href = await b.eval(`(() => { const a = document.querySelector("#drRgD + .dr-rlist [data-drr]"); const h = a.getAttribute("href"); a.click(); return h; })()`);
    await new Promise((ok) => setTimeout(ok, 900));
    const dl = await b.eval(`(() => { const d = document.getElementById("dr-deck-" + ${JSON.stringify(href.split("/")[2])}); const r = d?.getBoundingClientRect();
      return { hash: location.hash, open: !!d?.open, hl: !!d?.classList.contains("dr-hl"), inView: !!r && r.top >= 0 && r.top < innerHeight }; })()`);
    if (!/^#draft\/\d{4}-\d\d-\d\d\/[\w-]+$/.test(href) || dl.hash !== href || !dl.open || !dl.hl || !dl.inView) fails.push(`${tag}: a deck result should open ${href} with that deck open, shown and highlighted (${JSON.stringify(dl)})`);
    // the hash round trip: a shared link restores the search and filters, and stays as it was
    const link = "#drafts?q=guzma&t=fighting&y=2024";
    await b.goto("about:blank", 200);
    await b.goto(base + link, 1800);
    const rt = await b.eval(`({ q: document.getElementById("drQ").value, chips: [...document.querySelectorAll("#drActive [data-drrm]")].map(x => x.dataset.drrm).join(), hash: location.hash,
      towns: [...document.querySelectorAll("#drRgD + .dr-rlist .l2")].map(x => x.textContent.match(/Town (\\d+)/)[1]) })`);
    if (rt.q !== "guzma" || rt.chips !== "t:fighting,y:2024" || rt.hash !== link || !rt.towns.length || !rt.towns.every((n) => +n >= 9)) fails.push(`${tag}: ${link} should restore the search and filters (${JSON.stringify(rt)})`);
    // the type filter uses the points-rule Main types; "Include Support and Tech" widens it (Tom F. 18 Aug 2024: Lightning is Tech)
    const tomL = async (extra) => { await b.goto("about:blank", 200); await b.goto(base + "#drafts?q=tom&t=lightning" + extra, 1800);
      return b.eval(`[...document.querySelectorAll("#drRgD + .dr-rlist [data-drr]")].map(a => a.getAttribute("href"))`); };
    const mainL = await tomL(""), anyL = await tomL("&role=any");
    if (mainL.includes("#draft/2024-08-18/tom-f") || !anyL.includes("#draft/2024-08-18/tom-f") || anyL.length < mainL.length) fails.push(`${tag}: Lightning as Main should leave out Tom F.'s 2024-08-18 deck (Lightning Tech) and role=any should include it (${JSON.stringify({ mainL, anyL })})`);
    // filters combine and clear: on phones through the sheet (Back closes it, the picks stay), on desktop inline
    await b.goto("about:blank", 200);
    await b.goto(base + "#drafts", 1800);
    await b.eval(`document.getElementById("drFBtn").click()`);
    await new Promise((ok) => setTimeout(ok, 600));
    const P = mobile ? "#sheet" : "#drFp";
    const op = await b.eval(`({ sheet: !document.getElementById("sheetBack").hidden, inline: !document.getElementById("drFp").hidden, chips: document.querySelectorAll("${P} .dr-chip").length,
      small: [...document.querySelectorAll("${P} .dr-chip, ${P} #drCardQ, #drFBtn, .dr-search")].filter(x => x.getBoundingClientRect().height < ${mobile ? 44 : 40} - 0.5).map(x => x.textContent.trim() || x.id).slice(0, 3),
      wide: document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll("${P} *")].some(x => x.getBoundingClientRect().right > innerWidth + 1) })`);
    if (mobile ? !op.sheet || op.inline : op.sheet || !op.inline) fails.push(`${tag}: Filters should open ${mobile ? "the sheet" : "the inline panel"} (${JSON.stringify(op)})`);
    if (op.chips < 20 || op.small.length || op.wide) fails.push(`${tag}: the filter panel should have full-size tap targets and fit the screen (${JSON.stringify(op)})`);
    await b.eval(`document.querySelector('${P} [data-drf="t:fire"]').click()`); await new Promise((ok) => setTimeout(ok, 300));
    await b.eval(`document.querySelector('${P} [data-drf="place:podium"]').click()`); await new Promise((ok) => setTimeout(ok, 300));
    if (mobile) {
      const foot = await b.eval(`document.querySelector("#sheet .dr-fp-foot [data-close]").textContent`);
      await b.eval(`history.back()`); await new Promise((ok) => setTimeout(ok, 900));
      const bk = await b.eval(`({ hidden: document.getElementById("sheetBack").hidden, screen: document.body.dataset.screen, hash: location.hash })`);
      if (!bk.hidden || bk.screen !== "drafts" || bk.hash !== "#drafts?t=fire&place=podium" || !/^Show \d+ drafts?$/.test(foot)) fails.push(`${tag}: Back should close the filter sheet and keep the picks in the hash (${JSON.stringify({ ...bk, foot })})`);
    }
    const cf = await b.eval(`({ hash: location.hash, chips: [...document.querySelectorAll("#drActive [data-drrm]")].map(x => x.dataset.drrm).join(), clear: !!document.querySelector("#drActive [data-dr-clear]"), btn: document.getElementById("drFBtn").textContent,
      count: document.getElementById("drCount").textContent, why: (() => { const L = [...document.querySelectorAll("#drList .dr-why li")].filter(li => !li.matches(".muted")); return L.length > 0 && L.every(li => li.querySelector('.dr-icons [aria-label="Fire"]') && li.querySelector(".dr-medal")); })(),
      wide: document.documentElement.scrollWidth > innerWidth + 1 })`);
    if (cf.hash !== "#drafts?t=fire&place=podium" || cf.chips !== "t:fire,place:podium" || !cf.clear || !/Filters\s*2/.test(cf.btn) || !/\d+ of 11 drafts · \d+ matching deck/.test(cf.count) || !cf.why || cf.wide) fails.push(`${tag}: Fire + Podium should combine into two removable chips with Clear all and a count (${JSON.stringify(cf)})`);
    await b.eval(`document.querySelector("#drActive [data-dr-clear]").click()`); await new Promise((ok) => setTimeout(ok, 300));
    const cl = await b.eval(`({ hash: location.hash, active: document.getElementById("drActive").hidden, count: document.getElementById("drCount").textContent })`);
    if (cl.hash !== "#drafts" || !cl.active || cl.count !== "11 drafts, newest first") fails.push(`${tag}: Clear all should reset the filters and the hash (${JSON.stringify(cl)})`);
    if (mobile) {
      await drType("pokemon"); await new Promise((ok) => setTimeout(ok, 400));
      const ov = await b.eval(`({ wide: document.documentElement.scrollWidth > innerWidth + 1, bar: Math.round(document.getElementById("drBar").getBoundingClientRect().top), sticky: getComputedStyle(document.getElementById("drBar")).position })`);
      await b.eval(`scrollTo(0, 1500)`); await new Promise((ok) => setTimeout(ok, 300));
      const st = await b.eval(`(() => { const r = document.getElementById("drBar").getBoundingClientRect(), t = document.getElementById("topbar").getBoundingClientRect(); return { top: Math.round(r.top), under: Math.round(t.bottom) }; })()`);
      if (ov.wide || ov.sticky !== "sticky" || st.top < st.under - 1 || st.top > st.under + 8) fails.push(`${tag}: with a search the page shouldn't scroll sideways, and the search bar should stick just under the top bar (${JSON.stringify({ ...ov, ...st })})`);
    }
  }
  // Cube filters, part 2: Rule box & special chips come from the cards in scope (each card read from its sheet field, stage,
  // printed tags, rarity and name), so Radiant and Prism Star stay with retired cards excluded and find Radiant Charizard and
  // Diancie ◇; the Ability umbrella and Retreat cost chips filter and combine; retreat:0 / retreat<=1 / "free retreat"
  // search; an old saved state without the new keys still loads; phone chips are 44px tall
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1500);
    await b.eval(`localStorage.setItem("fc-cube-filters", JSON.stringify({ q:"", type:["fire"], rb:[], flag:[], retired:false, sort:"name", view:"tiles" }))`);
    await b.goto("about:blank", 200);
    await b.goto(base + "#cube", 1800);
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const count = () => b.eval(`+document.querySelector("#cbBar .cb-count b").textContent`);
    const ids = () => b.eval(`[...document.querySelectorAll("#cbResults a[href^='#card/']")].map(a => decodeURIComponent(a.getAttribute("href").slice(6)))`);
    const old = await b.eval(`({ n: +document.querySelector("#cbBar .cb-count b").textContent, chips: document.querySelectorAll("#cbBar [data-cbrm]").length })`);
    if (!(old.n > 0) || old.chips !== 1) fails.push(`cube @${w}: an old saved state (no abil/rc keys) should still load and filter (${JSON.stringify(old)})`);
    await b.eval(`document.querySelector("#cbBar [data-cbclear], #cbBar [data-cbrm]").click()`); await sleep(300);
    await b.eval(`document.querySelector("#cbBar .cb-fbtn").click()`); await sleep(500);
    const rbChips = () => b.eval(`[...document.querySelectorAll("#cbFp [data-cbf^='rb:']")].map(x => x.dataset.cbf.slice(3))`);
    const rbOff = await rbChips();
    await b.eval(`document.getElementById("cbRet").click()`); await sleep(400);
    const rbOn = await rbChips();
    await b.eval(`document.getElementById("cbRet").click()`); await sleep(400);
    if (w === SIZES[0][0]) console.log(`cube Rule box & special options, retired excluded: ${rbOff.join(" / ")}\ncube Rule box & special options, retired included: ${rbOn.join(" / ")}`);
    for (const r of ["Radiant", "Prism", "ex", "EX", "GX", "V", "BREAK", "Star", "Prime", "Shining", "Amazing"]) if (!rbOff.includes(r)) fails.push(`cube @${w}: Rule box "${r}" should be offered with retired cards excluded (got ${rbOff.join(" / ")})`);
    if (!rbOn.includes("LV.X") || rbOff.includes("LV.X")) fails.push(`cube @${w}: LV.X (all retired) should be offered only with retired cards included`);
    if (rbOff.some(r => !rbOn.includes(r))) fails.push(`cube @${w}: including retired cards should only add options (${rbOff.join("/")} vs ${rbOn.join("/")})`);
    for (const [r, id] of [["Radiant", "radiant-charizard"], ["Prism", "diancie-prism-fli-74"]]) {
      await b.eval(`document.querySelector('#cbFp [data-cbf="rb:${r}"]').click()`); await sleep(350);
      const got = await ids();
      if (!got.includes(id) || got.includes("radiant-eevee") || got.includes("xerneas-lot-144")) fails.push(`cube @${w}: Rule box ${r} with retired excluded should list ${id} (got ${got.length}: ${got.slice(0, 6).join(", ")})`);
      await b.eval(`document.querySelector('#cbFp [data-cbf="rb:${r}"]').click()`); await sleep(300);
    }
    // the Ability umbrella, one of its kinds, and the combination with Retreat cost
    const abil = await b.eval(`[...document.querySelectorAll("#cbFp [data-cbf^='abil:']")].map(x => x.dataset.cbf.slice(5))`);
    if (!["any", "Ability", "Poké-POWER", "Poké-BODY", "none"].every(k => abil.includes(k))) fails.push(`cube @${w}: Ability chips missing (got ${abil.join(" / ")})`);
    const all = await count();
    await b.eval(`document.querySelector('#cbFp [data-cbf="abil:any"]').click()`); await sleep(350);
    const nAny = await count();
    await b.eval(`document.querySelector('#cbFp [data-cbf="abil:any"]').click()`); await sleep(250);
    await b.eval(`document.querySelector('#cbFp [data-cbf="abil:Poké-BODY"]').click()`); await sleep(350);
    const nBody = await count();
    await b.eval(`document.querySelector('#cbFp [data-cbf="abil:Poké-BODY"]').click()`); await sleep(250);
    if (!(nAny > nBody && nBody > 0 && nAny < all)) fails.push(`cube @${w}: Ability filter counts look wrong (all ${all}, any ${nAny}, Poké-Body ${nBody})`);
    const rc = await b.eval(`[...document.querySelectorAll("#cbFp [data-cbf^='rc:']")].map(x => x.dataset.cbf.slice(3))`);
    if (!["0", "1", "2", "3", "4+"].every(k => rc.includes(k))) fails.push(`cube @${w}: Retreat cost chips should offer 0 / 1 / 2 / 3 / 4+ (got ${rc.join(" / ")})`);
    await b.eval(`document.querySelector('#cbFp [data-cbf="rc:0"]').click()`); await sleep(350);
    const nR0 = await count();
    await b.eval(`document.querySelector('#cbFp [data-cbf="abil:any"]').click()`); await sleep(350);
    const nR0A = await count(), act = await b.eval(`[...document.querySelectorAll("#cbBar [data-cbrm]")].map(x => x.dataset.cbrm)`);
    if (!(nR0 > 0 && nR0A > 0 && nR0A < nR0) || !act.includes("rc:0") || !act.includes("abil:any")) fails.push(`cube @${w}: Retreat 0 + Ability should narrow the list and show both as removable chips (${nR0} → ${nR0A}, ${act.join(", ")})`);
    const saved = await b.eval(`JSON.parse(localStorage.getItem("fc-cube-filters"))`);
    if (saved.rc?.join() !== "0" || saved.abil?.join() !== "any") fails.push(`cube @${w}: Ability / Retreat picks should be saved in fc-cube-filters (${JSON.stringify(saved)})`);
    if (mobile) {
      const tap = await b.eval(`Math.min(...[...document.querySelectorAll("#cbFp .cb-chip")].map(x => x.getBoundingClientRect().height))`);
      if (tap < 44) fails.push(`cube @${w}: filter chips in the phone sheet should be at least 44px tall (got ${tap})`);
    }
    await b.eval(`document.querySelector('#cbBar [data-cbrm="rc:0"]').click()`); await sleep(350);
    if ((await count()) !== nAny) fails.push(`cube @${w}: removing the Retreat chip from the bar should leave just the Ability filter`);
    await b.eval(`document.querySelector("#cbBar [data-cbclear], #cbBar [data-cbrm]").click()`); await sleep(300);
    // the search syntax
    const search = async (q) => { await b.eval(`(() => { const i = document.getElementById("cbQ"); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles:true })); })()`); await sleep(400);
      return b.eval(`({ n: +document.querySelector("#cbBar .cb-count b").textContent, bad: !!document.querySelector(".cb-bad") })`); };
    const s0 = await search("retreat:0"), sFree = await search("free retreat"), sLe1 = await search("retreat<=1"), s1 = await search("retreat:1"), sAb = await search("has:ability"), sBad = await search("retreat:x");
    if (s0.bad || !(s0.n > 0) || sFree.n !== s0.n || sLe1.n !== s0.n + s1.n || sAb.n !== nAny || !sBad.bad) fails.push(`cube @${w}: retreat / ability search (retreat:0 ${s0.n}, free retreat ${sFree.n}, retreat<=1 ${sLe1.n}, retreat:1 ${s1.n}, has:ability ${sAb.n} vs chip ${nAny}, retreat:x flagged ${sBad.bad})`);
    const sRad = await search("is:radiant name:charizard");
    if (sRad.n !== 1) fails.push(`cube @${w}: is:radiant name:charizard should find Radiant Charizard with retired excluded (got ${sRad.n})`);
    await search("");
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
    // the Cards view walks the List view's groups: Eric G.'s cards come in the same order in both, under group labels, with no sideways scroll
    await b.eval(`document.querySelector('#drDecks [data-dr-view="tiles"]').click(); document.querySelector("#dr-deck-eric-g").open = true`);
    await new Promise((ok) => setTimeout(ok, 300));
    const o = await b.eval(`(() => { const d = document.getElementById("dr-deck-eric-g");
      const list = [...d.querySelectorAll(".dr-list-view a.cl[data-card]")].map(a => a.dataset.card), tiles = [...d.querySelectorAll(".dr-tile-view a.dr-ct")].map(a => decodeURIComponent(a.getAttribute("href").slice(6)));
      return { list, tiles, labels: [...d.querySelectorAll(".dr-tile-view .dr-tl b")].map(x => x.textContent), wide: document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
    const inList = o.list.filter((id) => o.tiles.includes(id));
    if (o.tiles.length < 40 || inList.join() !== o.tiles.join() || o.tiles.some((id) => !o.list.includes(id))) fails.push(`draft @${w}: Eric G.'s Cards view should show the List view's cards in the same order (${JSON.stringify({ tiles: o.tiles.length, firstDiff: o.tiles.find((id, i) => id !== inList[i]) })})`);
    if (o.labels.join() !== "Pokémon · 20,Trainers · 21,Energy · 4+") fails.push(`draft @${w}: the Cards view should label its Pokémon, Trainers and Energy groups like the list (${o.labels.join(" | ")})`);
    if (o.wide) fails.push(`draft @${w}: the Cards view runs off the side of the screen`);
    await b.eval(`localStorage.removeItem("fc-deck-view")`);
  }
  // Type Tier List (was Overpowered types): an All / Main / Support / Tech / Focused switch over one tier list. Main opens first; the type views use
  // the points rule (tile scores match FC.trModel) and leave retired types (Dragon, Fairy) out with a note; Tech adds the
  // top tech cards as scan tiles; Focused tiers decks by their extra types (Support + Tech beyond Main), one tile per count (0, 1, 2, 3, 4, 5+), with deck links in the details.
  // The choice is saved in fc-st-role. Known decks classify by the points rule (Adam K. 18 Aug 2024: Water Main,
  // Lightning 2-2-1 = 9 points Support; Tom F.: Water and Colorless 4-3-1 = 13 points both Main, Lightning Tech).
  const VIEWS = ["all", "main", "support", "tech", "focus"];
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1200);
    await b.eval(`localStorage.removeItem("fc-st-role")`);
    await b.goto(base + "?r=" + w + "#stats/cards", 2000);
    const view = () => b.eval(`(() => { const sec = document.getElementById("st-types"), M = FC.trModel();
      const tiles = [...sec.querySelectorAll(".st-ty")].map(li => ({ t: li.querySelector("[data-st-type]").dataset.stType, w: +li.querySelector(".st-tysc").textContent, label: li.querySelector(".st-tyb").getAttribute("aria-label"), few: li.classList.contains("st-tyfew") }));
      const tech = [...sec.querySelectorAll("#trTech .st-techc")];
      return { pressed: [...sec.querySelectorAll("[data-st-role]")].map(x => x.dataset.stRole + "=" + x.getAttribute("aria-pressed")), tiles,
        roles: Object.fromEntries(["main", "support", "tech"].map(r => [r, Object.fromEntries(Object.entries(M.roles[r]).map(([t, x]) => [t, [x.w, x.n]]))])),
        note: sec.querySelector(".st-tyout")?.textContent || "", tiers: sec.querySelectorAll(".st-tl").length, table: !!sec.querySelector("#stTypeBlock [data-toggle-table]"),
        verdict: sec.querySelector(".st-tyverdict")?.textContent || "",
        tech: tech.length, techLinks: tech.filter(a => /^#card\\//.test(a.getAttribute("href")) && a.querySelector(".cimg, img")).length,
        techFew: tech.every((a, i) => a.classList.contains("st-techfew") === (M.tech.filter(x => { const c = FC.CARDS.get(x.id); return !c || (!c.custom && !c.unknown); })[i]?.n < 5)),
        how: sec.querySelector("details.st-how summary")?.textContent, saved: localStorage.getItem("fc-st-role"),
        switchFits: [...sec.querySelectorAll("[data-st-role]")].every(x => { const r = x.getBoundingClientRect(); return r.right <= innerWidth && x.scrollWidth <= x.clientWidth + 1; }),
        wide: [...sec.querySelectorAll("*")].some(x => x.getBoundingClientRect().right > innerWidth + 1) || document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
    const tag = `overpowered types @${w}`;
    for (const role of ["main", "all", "support", "tech", "focus"]) {   // Main is the default with nothing saved
      if (role !== "main") { await b.eval(`document.querySelector('#st-types [data-st-role="${role}"]').click()`); await new Promise((ok) => setTimeout(ok, 400)); }
      const v = await view(), R = role[0].toUpperCase() + role.slice(1);
      if (v.pressed.join() !== VIEWS.map((r) => `${r}=${r === role}`).join()) fails.push(`${tag} ${role}: the switch should show ${role} pressed${role === "main" ? " (the default)" : ""} (${v.pressed})`);
      if (!v.switchFits) fails.push(`${tag}: the five switch labels should fit on screen`);
      if (role !== "main" && v.saved !== JSON.stringify(role)) fails.push(`${tag} ${role}: the switch should be saved in fc-st-role (${v.saved})`);
      if (role === "main" && v.saved !== null) fails.push(`${tag}: nothing should be saved before a pick (${v.saved})`);
      if (role === "all") {
        const m = await b.eval(`(() => { const sec = document.getElementById("st-types"), M = FC.trModel(); const rows = [...sec.querySelectorAll("#trMix .tr-mixrow")];
          return { rows: rows.map(r => r.dataset.t), tots: rows.map(r => +r.querySelector(".tr-val b").textContent), want: Object.fromEntries(["main", "support", "tech"].map(k => [k, Object.fromEntries(Object.entries(M.roles[k]).map(([t, x]) => [t, x.n]))])),
            segs: rows.map(r => [...r.querySelectorAll(".tr-seg")].map(s => s.className.replace("tr-seg r-", "") + ":" + s.style.flexGrow).join(" ")),
            legend: !!sec.querySelector("#trMix .tr-legend"), table: !!sec.querySelector("#trMix [data-toggle-table]"), q: sec.querySelector(".st-askq")?.textContent.trim() }; })()`);
        const tot = (t) => m.want.main[t] + m.want.support[t] + m.want.tech[t];
        if (m.rows.length < 8 || m.rows.some((t, i) => m.tots[i] !== tot(t)) || m.tots.some((n, i) => i && n > m.tots[i - 1])) fails.push(`${tag} all: one row per type, sorted by decks, totals from the points rule (${JSON.stringify(m.rows)} ${JSON.stringify(m.tots)})`);
        if (m.rows.includes("dragon") || m.rows.includes("fairy") || !/Retired types are left out/.test(v.note)) fails.push(`${tag} all: retired types should be left out with the note (${JSON.stringify(m.rows)}, ${v.note})`);
        if (!m.legend || !m.table || !/\?/.test(m.q || "")) fails.push(`${tag} all: expected the question, the legend and "Show as a table" (${JSON.stringify(m)})`);
        if (v.wide) fails.push(`${tag} all: something runs off the side of the screen`);
        continue;
      }
      if (!v.tiles.length || v.tiers < 3 || !v.table) fails.push(`${tag} ${role}: expected tier bands with tiles and "Show as a table" (${v.tiles.length} tiles, ${v.tiers} bands)`);
      if (role === "focus") {
        // one tile per count of extra types (0 … 4, then 5+), no hard-coded 0–2 / 3+ groups, and a verdict worked out from them
        const cnt = await b.eval(`(() => { const n = d => Object.values(d.prof).filter(p => p.role !== "main").length, D = FC.trModel().decks, o = {};
          for(let k = 0; k <= 5; k++){ const c = D.filter(d => k === 5 ? n(d) >= 5 : n(d) === k).length; if(c) o["f" + k] = c; } return o; })()`);
        const keys = v.tiles.map((x) => x.t).sort().join();
        if (keys !== Object.keys(cnt).sort().join() || v.tiles.length !== 6 || v.tiles.some((x) => /0–2|3\+ extra/.test(x.label)) || !/^(Fewer extra types, more wins|More extra types, more wins|Extra types barely matter|Too few)/.test(v.verdict))
          fails.push(`${tag} focus: expected 6 tiles, one per count of extra types (0, 1, 2, 3, 4, 5+), and a takeaway (${keys} vs ${JSON.stringify(cnt)}, ${v.verdict})`);
        const badN = v.tiles.filter((x) => !new RegExp(`\\b${cnt[x.t]} decks?\\b`).test(x.label));
        if (badN.length) fails.push(`${tag} focus: each group should count the Support and Tech types beyond Main (${JSON.stringify(cnt)}, ${JSON.stringify(badN.map((x) => x.label))})`);
        const mono = await b.eval(`(() => { const d = FC.trModel().decks.find(d => d.s.slug === "thane-c" && d.s.date === "2024-08-18"); document.querySelector('#st-types [data-st-type="f0"]').click(); return { types: d ? Object.keys(d.prof) : null, inside: document.querySelector("#stTyD-f0")?.textContent.match(/In this group\\s*([^\\n]*?mono-type)/)?.[1] || "" }; })()`);
        if (mono.types?.join() !== "psychic" || !/\d+ mono-type/.test(mono.inside)) fails.push(`${tag} focus: Thane C.'s 2024-08-18 deck should be mono-type (Psychic only) and the 0 group should say it holds mono-type decks (${JSON.stringify(mono)})`);
        const d = await b.eval(`(() => { return [...document.querySelectorAll("#stTyD-f0 a[href^='#draft/']")].map(a => a.getAttribute("href") + "|" + a.textContent); })()`);
        if (!d.length || d.some((x) => !/^#draft\/\d{4}-\d\d-\d\d\/[a-z0-9-]+\|[^|]+ [A-Z]\./.test(x))) fails.push(`${tag} focus: the details should list example decks as "First L." linking to #draft/<date>/<slug> (${JSON.stringify(d.slice(0, 2))})`);
      } else {
        const off = v.tiles.filter((x) => !x.label.includes(` as ${R}:`) || x.w !== v.roles[role][x.t][0] || x.few !== (v.roles[role][x.t][1] < 5));
        if (off.length) fails.push(`${tag} ${role}: tiles should match the points rule as ${R} (${JSON.stringify(off.slice(0, 3))})`);
        if (v.tiles.some((x) => x.t === "dragon" || x.t === "fairy")) fails.push(`${tag} ${role}: retired types should be left out`);
        if (v.roles[role].dragon[1] && !/Retired types are left out: .*Dragon/.test(v.note)) fails.push(`${tag} ${role}: a note should say Dragon is left out (${JSON.stringify(v.note)})`);
      }
      if (role === "tech" ? v.tech < 8 || v.techLinks !== v.tech || !v.techFew : v.tech) fails.push(`${tag} ${role}: top tech cards should show (as card scans linking to the card, n<5 faded) only on Tech (${v.tech} tiles, ${v.techLinks} links, muting ${v.techFew})`);
      if (v.how !== "How are Main, Support and Tech worked out?") fails.push(`${tag}: missing the how-it-works block (${v.how})`);
      if (v.wide) fails.push(`${tag} ${role}: something runs off the side of the screen`);
    }
    await b.goto(base + "?r2=" + w + "#stats/cards", 2000);
    const kept = await b.eval(`(() => { const M = FC.trModel(); const deck = who => { const d = M.decks.find(x => x.s.date === "2024-08-18" && x.s.player === who); return d ? Object.fromEntries(Object.entries(d.prof).map(([t, p]) => [t, p.role + " " + p.b + "-" + p.s1 + "-" + p.s2 + " " + p.pts])) : null; };
      return { pressed: document.querySelector('#st-types [data-st-role][aria-pressed="true"]')?.dataset.stRole, roles: !!document.getElementById("st-roles"), adam: deck("Adam K."), tom: deck("Tom F.") }; })()`);
    if (kept.pressed !== "focus") fails.push(`${tag}: after a reload the switch should stay on Focused (${kept.pressed})`);
    if (kept.roles) fails.push(`${tag}: the old Types by role section should be gone`);
    if (kept.adam?.water?.split(" ")[0] !== "main" || kept.adam?.lightning !== "support 2-2-1 9") fails.push(`${tag}: Adam K. 2024-08-18 should be Water Main, Lightning Support 2-2-1 9 (${JSON.stringify(kept.adam)})`);
    if (kept.tom?.water?.split(" ")[0] !== "main" || kept.tom?.colorless !== "main 4-3-1 13" || kept.tom?.lightning?.split(" ")[0] !== "tech") fails.push(`${tag}: Tom F. 2024-08-18 should be Water + Colorless Main, Lightning Tech (${JSON.stringify(kept.tom)})`);
    await b.eval(`localStorage.removeItem("fc-st-role")`);
  }
  // Type tier list heading, tab tops and deck photos: the section is called "Type tier list"; each tab opens with a plain question and one short line (no definition
  // pill, no boxed Score paragraph); "Its best finishes" rows have a camera button that opens the deck photo popup (with
  // its zoom buttons) on Stats, leaving the type's details open
  for (const [w, h, mobile] of [[412, 915, true], [1280, 900, false]]) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1200);
    await b.eval(`localStorage.removeItem("fc-st-role")`);
    await b.goto(base + "?cam=" + w + "#stats/cards", 2000);
    const tag = `overpowered types photos @${w}`;
    for (const role of ["all", "main", "support", "tech", "focus"]) {
      await b.eval(`document.querySelector('#st-types [data-st-role="${role}"]').click()`); await new Promise((ok) => setTimeout(ok, 300));
      const t = await b.eval(`(() => { const sec = document.getElementById("st-types"); return { q: sec.querySelector(".st-askq")?.firstChild?.textContent.trim(), line: sec.querySelector(".st-ask .st-tyverdict")?.textContent.trim() || "", old: !!sec.querySelector("#stTypeBody .st-rolewhat, #stTypeBody .st-plain") || /be luck/.test([sec.querySelector(".st-ask"), ...sec.querySelectorAll(".st-tll span")].map(e => e?.textContent || "").join(" ")), head: /Type tier list/.test(sec.querySelector("h2")?.textContent || "") && !/Overpowered types/i.test(sec.querySelector("h2")?.textContent || ""), how: !!sec.querySelector(".st-askq + [data-st-how]") && !sec.querySelector(".st-askq [data-st-how]") }; })()`);
      if (!/\?$/.test(t.q || "") || !t.line || t.line.length > 160 || t.old || !t.how || !t.head) fails.push(`${tag} ${role}: the top should be one question with an ⓘ and one short line (${JSON.stringify(t)})`);
    }
    const p = await b.eval(`(async () => { const tile = document.querySelector('#st-types [data-st-type="f0"]'); tile.click(); await new Promise(r => setTimeout(r, 300));
      const cam = document.querySelector("#stTyD-f0 .st-fcam"); if(!cam) return { cam: false };
      const r = cam.getBoundingClientRect(), row = cam.closest("li").getBoundingClientRect(); cam.click(); await new Promise(r => setTimeout(r, 600));
      return { cam: true, label: cam.getAttribute("aria-label"), hit: Math.round(r.width + 12), rowH: Math.round(row.height), open: !document.getElementById("sheetBack").hidden, zoom: !!document.querySelector("#sheet #drZoom img") && !!document.querySelector("#sheet .dr-zoom-tools"), still: tile.getAttribute("aria-expanded") === "true", hash: location.hash }; })()`);
    if (!p.cam || !/^View the deck photo: \S/.test(p.label || "") || p.hit < 44 || p.rowH > 40) fails.push(`${tag}: best finishes should have a camera button (aria-label, 44px tap area, no taller row) (${JSON.stringify(p)})`);
    if (p.cam && (!p.open || !p.zoom || !p.still || !/^#stats/.test(p.hash))) fails.push(`${tag}: the camera should open the deck photo popup in place (${JSON.stringify(p)})`);
    if (p.open) { await b.eval(`document.querySelector("#sheet [data-close]").click()`); await new Promise((ok) => setTimeout(ok, 400)); }
    await b.eval(`localStorage.removeItem("fc-st-role")`);
  }
  // Type tier list time window (All time · Since the last cube change · Last 5 drafts): changes the deck counts in every
  // view, names the change in a note, is saved in fc-st-window and survives a reload; fits next to the role switch at 360px.
  // The trend chart under Main draws one line per type with cube-change markers (Fairy and Dragon removals labelled), and
  // "Show as a table" swaps in the numbers.
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    await b.goto("about:blank", 200);
    await b.goto(base + "#stats", 1200);
    await b.eval(`localStorage.removeItem("fc-st-window"); localStorage.setItem("fc-st-role", '"main"')`);
    await b.goto(base + "?win=" + w + "#stats/cards", 2200);
    const tag = `type window @${w}`;
    const read = () => b.eval(`(() => { const sec = document.getElementById("st-types"), sel = document.getElementById("stWin"), r = sel?.getBoundingClientRect();
      const decks = [...sec.querySelectorAll(".st-tym")].reduce((a, x) => a + (+(x.textContent.match(/(\\d+) decks?/) || [0, 0])[1]), 0);
      return { val: sel?.value, decks, note: document.getElementById("stWinNote")?.textContent || "", verdict: sec.querySelector(".st-tyverdict")?.textContent || "", selH: r ? Math.round(r.height) : 0,
        right: r ? r.right <= innerWidth : false, wide: document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
    const pick = async (v) => { await b.eval(`(() => { const s = document.getElementById("stWin"); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`); await new Promise((ok) => setTimeout(ok, 500)); return read(); };
    const all = await read();
    if (all.val !== "all" || !/^All time · 11 drafts · 99 decks/.test(all.note)) fails.push(`${tag}: should open on All time with a note (${JSON.stringify(all)})`);
    if (all.selH < 44 || !all.right || all.wide) fails.push(`${tag}: the window menu should be 44px tall and fit beside the switch (${JSON.stringify(all)})`);
    const ch = await pick("change");
    // the newest cube change (Jun 10, 2025) has no draft after it yet: a friendly empty state in every view, with buttons to the other windows
    const empty = await b.eval(`(async () => { const out = {}; for (const r of ["all", "main", "support", "tech", "focus"]) { document.querySelector('#st-types [data-st-role="' + r + '"]').click(); await new Promise(z => setTimeout(z, 250));
      const e = document.querySelector("#st-types .st-winempty"); out[r] = { msg: e?.textContent.trim().replace(/\\s+/g, " ") || "", btns: [...(e?.querySelectorAll("[data-st-win]") || [])].map(x => Math.round(x.getBoundingClientRect().height)), bands: document.querySelectorAll("#st-types .st-tl").length,
        trend: !!document.querySelector("#stTrend svg"), shade: !!document.querySelector("#stTrend rect.fut") }; }
      document.querySelector('#st-types [data-st-role="main"]').click(); await new Promise(z => setTimeout(z, 250)); return out; })()`);
    if (!/^Since \w{3} \d+, \d{4} \(.+\) · (no drafts yet|\d+ drafts? · \d+ decks)/.test(ch.note)) fails.push(`${tag}: Since the last cube change should name the newest change and its date (${JSON.stringify(ch)})`);
    for (const [r, v] of Object.entries(empty)) if (ch.decks === 0 && (!/^No drafts since \w{3} \d+, \d{4} \(.+\) yet\. Pick All time or Last 5 drafts\./.test(v.msg) || v.bands || v.btns.length !== 2 || v.btns.some((h) => h < 44) || (r === "main" && (!v.trend || v.shade))))
      fails.push(`${tag} ${r}: a window with no drafts should show one friendly line and two 44px buttons, no tier bands (Main keeps the trend, unshaded) (${JSON.stringify(v)})`);
    if (ch.decks === 0) { await b.eval(`document.querySelector('#st-types [data-st-win="last5"]').click()`); await new Promise((ok) => setTimeout(ok, 400));
      const btn = await b.eval(`({ val: document.getElementById("stWin").value, saved: localStorage.getItem("fc-st-window") })`);
      if (btn.val !== "last5" || btn.saved !== '"last5"') fails.push(`${tag}: the empty state's Last 5 drafts button should switch the window (${JSON.stringify(btn)})`); }
    const l5 = await pick("last5");
    if (!(l5.decks < all.decks && l5.decks > ch.decks) || !/^Last 5 drafts: .* · \d+ decks/.test(l5.note)) fails.push(`${tag}: Last 5 drafts should count between the two (${JSON.stringify(l5)})`);
    const views = await b.eval(`(async () => { const out = {}; for (const r of ["all", "support", "tech", "focus"]) { document.querySelector('#st-types [data-st-role="' + r + '"]').click(); await new Promise(z => setTimeout(z, 250));
      out[r] = { note: document.getElementById("stWinNote")?.textContent || "", tiles: [...document.querySelectorAll("#st-types .st-ty")].map(x => x.dataset.t).filter(Boolean) }; }
      document.querySelector('#st-types [data-st-role="main"]').click(); return out; })()`);
    for (const [r, v] of Object.entries(views)) if (!/^Last 5 drafts/.test(v.note) || v.tiles.includes("dragon") || v.tiles.includes("fairy")) fails.push(`${tag} ${r}: the window should apply (and leave retired types out) (${JSON.stringify(v)})`);
    await b.goto(base + "?win2=" + w + "#stats/cards", 2200);
    const kept = await b.eval(`({ val: document.getElementById("stWin")?.value, saved: localStorage.getItem("fc-st-window"), note: document.getElementById("stWinNote")?.textContent || "" })`);
    if (kept.val !== "last5" || kept.saved !== '"last5"' || !/^Last 5 drafts/.test(kept.note)) fails.push(`${tag}: the window should be remembered in fc-st-window (${JSON.stringify(kept)})`);
    await pick("all");
    const tr = await b.eval(`(async () => { const svg = document.querySelector("#stTrend svg"); if (!svg) return { svg: false };
      const lines = [...svg.querySelectorAll("g.tl .lhit")].map(x => x.dataset.stTline), marks = svg.querySelectorAll(".chm").length, labels = [...svg.querySelectorAll(".chl")].map(x => x.textContent);
      const few = svg.querySelectorAll(".ln.few, .dt.few").length, sw = svg.getBoundingClientRect(), chips = [...document.querySelectorAll("#stTrendLeg .st-trchip")].map(c => Math.round(c.getBoundingClientRect().height));
      const dragon = FC.EVENTS.length, dLast = [...svg.querySelectorAll('g.tl[data-t="dragon"] circle')].map(c => +c.getAttribute("cx"));
      document.querySelector('[data-toggle-table="stTrendBlock"]').click(); await new Promise(z => setTimeout(z, 200));
      const tv = document.querySelector("#stTrendBlock .table-view"), rows = tv && !tv.hidden ? tv.querySelectorAll("tbody tr").length : 0, chg = tv ? tv.querySelectorAll(".st-trch li").length : 0;
      document.querySelector('[data-toggle-table="stTrendBlock"]').click(); await new Promise(z => setTimeout(z, 200));
      return { svg: true, lines, marks, labels, few, fitW: sw.right <= innerWidth + 1, chips, rows, chg, redrawn: !!document.querySelector("#stTrend svg"), dEnd: dLast.length ? Math.max(...dLast) : null, xMax: Math.max(...[...svg.querySelectorAll("circle")].map(c => +c.getAttribute("cx"))) }; })()`);
    if (!tr.svg || tr.lines.length < 9 || !tr.lines.includes("fire") || tr.marks < 5 || !tr.labels.includes("Fairy removed") || !tr.labels.includes("Dragon removed") || !tr.few)
      fails.push(`${tag} trend: expected a line per type, cube-change markers with the Fairy and Dragon removals labelled, and muted small samples (${JSON.stringify(tr)})`);
    if (tr.dEnd != null && !(tr.dEnd < tr.xMax)) fails.push(`${tag} trend: Dragon's line should stop at its removal (${JSON.stringify(tr)})`);
    if (tr.rows !== tr.lines.length || tr.chg < tr.marks || !tr.redrawn) fails.push(`${tag} trend: "Show as a table" should list every type and the cube changes, and the chart should come back (${JSON.stringify(tr)})`);
    if (!tr.fitW || tr.chips.some((x) => x < 44)) fails.push(`${tag} trend: the chart should fit and legend chips should be 44px (${JSON.stringify(tr)})`);
    await b.eval(`localStorage.removeItem("fc-st-window"); localStorage.removeItem("fc-st-role")`);
  }
  // One type rule everywhere: FC.deckTypes gives a deck's points-rule Main types (Thane C. 2024-08-18 → Psychic; Tom F.
  // → Water + Colorless), a deck without a list falls back to its recorded types, and the draft page's icons follow it.
  {
    await b.viewport(1280, 900, false);
    await b.goto("about:blank", 200);
    await b.goto(base + "?dt=1#draft/2024-08-18", 2000);
    const r = await b.eval(`(() => { const ev = FC.EVENTS.find(e => e.date === "2024-08-18"), s = who => ev.standings.find(x => x.player === who);
      const row = who => [...document.querySelectorAll("#screen-drafts tr, .screen:not([hidden]) tr")].find(tr => tr.textContent.includes(who) && tr.querySelector(".dk"));
      return { thane: FC.deckTypes(s("Thane C.")), tom: FC.deckTypes(s("Tom F.")), none: FC.deckTypes({ cards: [], types: ["fire"] }), noMon: FC.deckTypes({ cards: [{ id: "nest-ball" }], types: ["metal"] }),
        tomIcons: [...(row("Tom F.")?.querySelectorAll(".dk svg.ti title") || [])].map(x => x.textContent) }; })()`);
    if (r.thane.join() !== "psychic" || r.tom.join() !== "water,colorless") fails.push(`deck types: Thane C. 2024-08-18 should be Psychic and Tom F. Water + Colorless (${JSON.stringify(r)})`);
    if (r.none.join() !== "fire" || r.noMon.join() !== "metal") fails.push(`deck types: a deck without a list (or without Pokémon) should fall back to its recorded types (${JSON.stringify(r)})`);
    if (r.tomIcons.join() !== "Water,Colorless") fails.push(`deck types: the standings table should show Tom F.'s Main types (${JSON.stringify(r.tomIcons)})`);
    // Record form: without a list the type buttons work (with a labelled guess); once a list is in, they give way to its
    // Main types, read-only, "From the deck list"
    await b.goto("about:blank", 200);
    await b.goto(base + "#record", 1500);
    await b.eval(`localStorage.removeItem("fc-draft-new")`);
    await b.goto(base + "?rc=1#record", 1800);
    const rc = await b.eval(`(async () => { const wait = ms => new Promise(z => setTimeout(z, ms)); document.querySelector("[data-add]").click(); await wait(400);
      const row = () => document.querySelector(".rc-row"), deck = row().querySelector('input[name="deck"]'); deck.value = "Water/Dark"; deck.dispatchEvent(new Event("input", { bubbles: true })); await wait(300);
      const before = { btns: row().querySelectorAll(".rc-type").length, note: row().querySelector("[data-derived]")?.textContent || "" };
      const ta = row().querySelector('textarea[name="paste"]'); ta.closest("details").open = true; ta.value = "4 Joltik SCR 150\\n2 Dedenne FFI 34\\n10 Lightning Energy"; row().querySelector("[data-paste]").click(); await wait(500);
      const box = row().querySelector("[data-tybox]");
      return { before, btns: box.querySelectorAll(".rc-type").length, chips: [...box.querySelectorAll(".rc-tylist .tchip")].map(x => x.textContent.trim()), note: box.textContent }; })()`);
    if (!(rc.before.btns > 5) || !/guess from the deck name/.test(rc.before.note)) fails.push(`record types: without a list the type buttons should show, with a labelled guess (${JSON.stringify(rc.before)})`);
    if (rc.btns || !rc.chips.length || !/From the deck list/.test(rc.note)) fails.push(`record types: with a list, the buttons should give way to its Main types, read-only (${JSON.stringify(rc)})`);
    await b.eval(`window.confirm = () => true; for (let k = 0; k < 5 && document.querySelector(".rc-row [data-remove]"); k++) document.querySelector(".rc-row [data-remove]").click(); localStorage.removeItem("fc-draft-new")`);
  }
  // Draft page role line: an open deck lists its Main / Support / Tech types by the points rule (Tom F. 2024-08-18:
  // Water and Colorless 4-3-1 · 13 pts Main, Lightning Tech; Adam K.: Water Main, Lightning 2-2-1 · 9 pts Support), in
  // the list and Cards views, wrapping inside its box with no sideways scroll; the ⓘ links to the explainer on Stats.
  for (const [w, h, mobile] of SIZES) {
    await b.viewport(w, h, mobile);
    for (const view of ["list", "tiles"]) {
      await b.goto("about:blank", 200);
      await b.goto(base + "#drafts", 1000);
      await b.eval(`localStorage.setItem("fc-deck-view", ${JSON.stringify(JSON.stringify(view))})`);
      await b.goto(base + `?v=${view}${w}#draft/2024-08-18/tom-f`, 2200);
      const r = await b.eval(`(() => { const ev = FC.EVENTS.find(e => e.date === "2024-08-18"), slug = who => ev.standings.find(s => s.player === who)?.slug;
        const line = who => { const d = document.getElementById("dr-deck-" + slug(who)); if(!d) return null; d.open = true; const rl = d.querySelector(".dr-rl"); if(!rl) return null;
          const box = rl.getBoundingClientRect();
          return { groups: Object.fromEntries([...rl.querySelectorAll(".dr-rlg")].map(g => [g.querySelector(".tr-role").textContent, [...g.querySelectorAll(".dr-rlt")].map(t => t.getAttribute("aria-label"))])),
            inside: [...rl.querySelectorAll("*")].every(x => { const q = x.getBoundingClientRect(); return !q.width || q.right <= box.right + 1 && q.left >= box.left - 1; }),
            how: rl.querySelector("a.dr-rlhow")?.getAttribute("href"), above: rl.compareDocumentPosition(d.querySelector(".dr-list-view")) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false }; };
        const tom = line("Tom F."), adam = line("Adam K."), photoOnly = [...document.querySelectorAll("details.dr-deck")].filter(d => !d.querySelector(".dr-list-view") && d.querySelector(".dr-rl")).length;
        return { tom, adam, photoOnly, wide: document.documentElement.scrollWidth > innerWidth + 1 }; })()`);
      const tag = `draft role line @${w} ${view}`;
      const has = (g, role, re) => (g?.[role] || []).some((x) => re.test(x));
      if (!r.tom || !has(r.tom.groups, "Main", /^Water \(Main\)/) || !has(r.tom.groups, "Main", /^Colorless \(Main\): 4 Basics, 3 Stage 1, 1 Stage 2 · 13 points/) || !has(r.tom.groups, "Tech", /^Lightning \(Tech\)/) || r.tom.groups.Support)
        fails.push(`${tag}: Tom F. should be Water + Colorless Main, Lightning Tech, no Support (${JSON.stringify(r.tom?.groups)})`);
      if (!r.adam || !has(r.adam.groups, "Main", /^Water \(Main\)/) || !has(r.adam.groups, "Support", /^Lightning \(Support\): 2 Basics, 2 Stage 1, 1 Stage 2 · 9 points/))
        fails.push(`${tag}: Adam K. should be Water Main, Lightning Support 2-2-1 · 9 points (${JSON.stringify(r.adam?.groups)})`);
      if (!r.tom?.inside || !r.adam?.inside || r.wide) fails.push(`${tag}: the role line should wrap inside its box with no sideways scroll`);
      if (r.tom?.how !== "#stats/cards" || !r.tom?.above) fails.push(`${tag}: the role line should sit above the list and link to the explainer (${JSON.stringify(r.tom)})`);
      if (r.photoOnly) fails.push(`${tag}: decks without a list shouldn't get a role line`);
    }
  }
} finally {
  if (b.errors.length) fails.push(...[...new Set(b.errors)].map((e) => "console: " + e));
  await b.close(); server.close();
}
console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : `OK: ${ROUTES.length} routes × ${SIZES.length} sizes × 2 themes, plus the pack grid, "Reveal all" scroll check, the Stats card popup, the Honours Trophy Case and drought demerit, the threat cards, the Cube filter panel (one type selector, BREAK / LV.X under Rule box, Radiant / Prism Star without retired cards, Ability and Retreat cost chips and search), the Drafts search and filters (search hits, keys, deep link, hash round trip, chips and Clear all, the phone sheet and Back), the town page decks (default view, deck links, photo popup, Cards in List order), the Type Tier List switch (All / Main / Support / Tech / Focused, Main by default, retired types left out, top tech cards, saved choice, plain tab tops, best-finish photo buttons) the type time window (counts, note, saved choice), the type trend chart (lines, change markers, table), deck types (points-rule Main, no-list fallback) and the draft page role line (Main / Support / Tech)`);
process.exit(fails.length ? 1 : 0);

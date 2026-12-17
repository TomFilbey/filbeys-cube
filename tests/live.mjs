// Live draft (solo practice) checks: the engine is a pure function of { seed, settings, pool, picks }, 8 players × 5 packs
// × 18 deal the whole 720-card cube once, passing alternates by round, the mulligan works once and only on a fresh pack,
// the timer autopicks, the three computer levels (Trainer, Gym Leader, Champion) replay and stay balanced, My picks counts
// Pokémon by stage, a draft runs to the deck builder, it survives a reload, a share link reopens the same deck, and the
// real data (every other fc- key) is never touched. With a folder, it also saves screenshots of each stage at phone and
// desktop sizes, day and night.
//   node tests/live.mjs [screenshot folder]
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [], ok = (c, msg) => { if (!c) fails.push(msg); };
let v = 0;
// leaving the page mid-pick pauses the clock (and a reload comes back paused); keepPause leaves it paused, otherwise it resumes
const load = async (hash, wait = 2500, keepPause = false) => { await b.goto(`${base}?v=${++v}${hash}`, wait); await b.eval(`FC.ld.fast = true; ${keepPause ? "" : `if(FC.ld.paused) document.querySelector("#screen-live .ld-cover")?.click();`}`); };
const until = async (expr, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await b.eval(expr)) return true; await sleep(50); } return false; };
// screenshots wait until the card scans on screen have loaded (the fast autoplay queues a lot of them)
const settle = () => until(`[...document.querySelectorAll("#screen-live img[data-cimg], #sheet img[data-cimg]")].filter(i => { const r = i.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight; }).every(i => i.complete)`, 15000);
// the TCG list order (organiser): every card's [section, type, stage] never goes backwards, and the section headings
// follow Pokémon · Supporters · Items · Pokémon Tools · Stadiums · Special Energy · Free Energy
const orderOf = (scope) => b.eval(`(() => { const L = FC.ld, root = document.querySelector(${JSON.stringify(scope)}); if(!root) return null;
  const ids = [...root.querySelectorAll(".ld-sec:not(.ld-sec-basic) a.ld-mini, .ld-minis:not(.ld-enlist) > li > a.ld-mini")].filter((a, i, all) => all.indexOf(a) === i).map(a => decodeURIComponent(a.getAttribute("href").slice(6)));
  const key = id => { const s = L.sections.indexOf(L.section(id)); return s === 0 ? [0, L.types.indexOf(L.typeKey(id)), L.stageRank(id)] : [s, 0, 0]; };
  const bad = []; for(let i = 1; i < ids.length; i++){ const a = key(ids[i - 1]), b = key(ids[i]); if((a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0) bad.push(ids[i - 1] + " > " + ids[i]); }
  const heads = [...root.querySelectorAll(".ld-sech")].map(h => h.textContent.replace(/\\s+/g, " ").trim());
  const want = ["Pokémon", "Supporters", "Items", "Pokémon Tools", "Stadiums", "Special Energy", "Free Energy"], names = heads.map(h => h.split(" · ")[0]);
  const inOrder = names.every((n, i) => want.includes(n) && (i === 0 || want.indexOf(names[i - 1]) < want.indexOf(n)));
  const counted = heads.every(h => / · \\d+$/.test(h));
  return { n: ids.length, bad, heads, inOrder, counted }; })()`);
// every Pick button in a row of the pack shares the same top (long names and pull badges mustn't push one down)
const pickRows = () => b.eval(`(() => { const rows = new Map(); document.querySelectorAll("#screen-live .pk-slot").forEach(li => { const q = li.querySelector(".ld-qpick"); if(!q) return;
  const k = Math.round(li.querySelector(".pk-card").getBoundingClientRect().top); if(!rows.has(k)) rows.set(k, []); rows.get(k).push(q.getBoundingClientRect().top); });
  return [...rows.values()].map(r => +(Math.max(...r) - Math.min(...r)).toFixed(1)); })()`);
// pick (or flip, then pick) until the condition holds; quick-pick buttons only, so every pick goes through the page
const playUntil = (cond, max = 800) => b.eval(`(async () => { const w = ms => new Promise(r => setTimeout(r, ms));
  for(let k = 0; k < ${max} && !(${cond}); k++){
    if(FC.ld.paused) document.querySelector("#screen-live .ld-cover")?.click();   // leaving the page mid-pick pauses the clock
    const q = document.querySelector("#screen-live .ld-qpick"), f = document.querySelector("#screen-live [data-ld-flip]");
    if(q) q.click(); else if(f) f.click(); await w(15);
  } return ${cond}; })()`);
// start a draft from the setup form (timer, players …) and wait for the first pack
async function startDraft(seed, { timer = 30, players = 8 } = {}) {
  await load("#live");
  await b.eval(`localStorage.removeItem("fc-live-draft"); localStorage.removeItem("fc-live-settings")`);
  await load("#live");
  await b.eval(`(() => { const s = document.getElementById("ldTimer"); s.value = "${timer}"; s.dispatchEvent(new Event("change", { bubbles:true }));
    document.getElementById("ldSeed").value = "${seed}"; })()`);
  for (let p = await b.eval(`+document.getElementById("ldV-players").textContent`); p !== players; p += p < players ? 1 : -1)
    await b.eval(`document.querySelector('[data-ld-step="players"][data-d="${p < players ? 1 : -1}"]').click()`);
  await b.eval(`document.querySelector("[data-ld-start]").click()`);
  await sleep(600); await b.eval(`FC.ld.fast = true`);
}

try {
  await b.viewport(390, 844, true);
  await b.goto(base + "#stats", 6000);   // first load warms the cache
  const otherKeys = await b.eval(`Object.keys(localStorage).filter(k => !k.startsWith("fc-"))`);
  const realKeys = await b.eval(`JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith("fc-") && !/^fc-live-|^fc-ld-|^fc-theme$/.test(k)).sort().map(k => [k, localStorage.getItem(k)]))`);
  await b.eval(`localStorage.removeItem("fc-ld-pack-sort"); localStorage.removeItem("fc-ld-picks-sort")`);

  // 1. the engine: determinism, the whole cube dealt once, passing direction, the mulligan rules
  let r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), st = L.clean({}), base = { seed:"det42", st, pool };
    const auto = S => ({ card: L.auto(L.held(S, 0)), auto:true });
    const a = L.run(base, auto), b2 = L.run({ seed:"det42", st, pool: pool.slice().reverse() }, auto), c = L.run({ ...base, seed:"det43" }, auto);
    const sig = S => JSON.stringify([S.picked, S.trashed, S.mullUsed, S.finished]);
    const again = L.replay(base, a.picks), d = L.deal(base), all = [...d.rounds.flat(2), ...d.mull.flat()];
    return { st, same: sig(a.S) === sig(b2.S) && JSON.stringify(a.picks) === JSON.stringify(b2.picks), replay: sig(again) === sig(a.S) && !again.errors.length,
      differs: sig(a.S) !== sig(c.S), n: all.length, uniq: new Set(all).size, pool: pool.length, inPool: all.every(id => pool.includes(id)),
      sizes: [...new Set([...d.rounds.flat(), ...d.mull].map(p => p.length))], picks: a.picks.length, mine: a.S.picked[0].length }; })()`);
  ok(r.st.players === 8 && r.st.packs === 4 && r.st.size === 18 && r.st.mull && r.st.pass === "alt" && r.st.timer === 30 && r.st.level === "gym", `house-rule defaults: ${JSON.stringify(r.st)}`);
  ok(r.same && r.replay, `same seed + settings + picks should give the same draft (run ${r.same}, replay ${r.replay})`);
  ok(r.differs, "a different seed should give a different draft");
  ok(r.pool === 720 && r.n === 720 && r.uniq === 720 && r.inPool && r.sizes.join() === "18", `8 × 5 × 18 should deal the 720-card cube exactly once: ${JSON.stringify(r)}`);
  ok(r.mine === 72, `seat 1 should draft 4 × 18 = 72 cards (got ${r.mine})`);
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), st = L.clean({ players:4, packs:3, size:6, mull:false }), base = { seed:"dir1", st, pool };
    const S = L.replay(base), dirs = [], from = [];
    for(let rd = 0; rd < 3; rd++){
      dirs.push(S.dir); const opened = [0,1,2,3].map(s => L.held(S, s).slice());
      for(let s = 0; s < 4; s++) L.apply(S, L.record(S, s, L.held(S, s)[0]));
      // after one pick, seat 2 (index 1) holds what's left of seat 1's pack (passing left) or seat 3's (passing right)
      from.push(opened.findIndex(p => p.slice(1).join() === L.held(S, 1).join()));
      while(S.r === rd && !S.finished) for(let s = 0; s < 4; s++) if(S.need.has(s) && !S.done.has(s)) L.apply(S, L.record(S, s, L.held(S, s)[0]));
    }
    const left = L.replay({ ...base, st: L.clean({ ...st, pass:"left" }) }).dir, right = L.replay({ ...base, st: L.clean({ ...st, pass:"right" }) }).dir;
    return { dirs, from, left, right, done: S.finished }; })()`);
  ok(r.dirs.join() === "1,-1,1" && r.from.join() === "0,2,0" && r.done, `alternating passing: left, right, left (dirs ${r.dirs}, seat 2 got seat ${r.from.map(x => x + 1)}'s pack)`);
  ok(r.left === 1 && r.right === -1, `always left / always right: ${r.left}, ${r.right}`);
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), st = L.clean({}), S = L.replay({ seed:"mul7", st, pool });
    const out = {}, fresh = L.held(S, 0).slice(), spare = S.deal.mull[0];
    out.ok1 = L.apply(S, L.record(S, 0, "MULLIGAN"));
    out.swapped = L.held(S, 0).join() === spare.join() && S.trashed[0].ids.join() === fresh.join();
    out.again = L.apply(S, L.record(S, 0, "MULLIGAN"));
    L.apply(S, L.record(S, 1, L.held(S, 1)[0]));
    out.afterPick = L.apply(S, L.record(S, 1, "MULLIGAN"));
    for(let s = 0; s < 8; s++) if(!S.done.has(s)) L.apply(S, L.record(S, s, L.held(S, s)[0]));
    out.step = S.i; out.secondPick = L.apply(S, L.record(S, 2, "MULLIGAN"));
    while(S.r === 0) for(let s = 0; s < 8; s++) if(S.need.has(s) && !S.done.has(s)) L.apply(S, L.record(S, s, L.held(S, s)[0]));
    out.round2 = L.apply(S, L.record(S, 0, "MULLIGAN")); out.round2other = L.apply(S, L.record(S, 3, "MULLIGAN"));
    out.trashed = S.trashed.length; return out; })()`);
  ok(r.ok1 === null && r.swapped, `a fresh pack can be trashed for the mulligan pack: ${JSON.stringify(r)}`);
  ok(r.again && r.afterPick && r.secondPick && r.step === 1, `no second mulligan, and none after the first pick from a pack: ${JSON.stringify(r)}`);
  ok(r.round2 && r.round2other === null && r.trashed === 2, `the mulligan is once per draft, but any seat can use theirs on a fresh pack later: ${JSON.stringify(r)}`);
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow().slice(0, 100), st = L.clean({ players:6, packs:4, size:10 });
    const run = L.run({ seed:"tiny", st, pool }, S => ({ card: L.auto(L.held(S, 0)) }));
    return { done: run?.S.finished, picked: run ? run.S.picked.flat().length + run.S.trashed.reduce((a, t) => a + t.ids.length, 0) : -1 }; })()`);
  ok(r.done && r.picked <= 100 && r.picked > 80, `a pool too small for the settings still drafts to the end with short packs: ${JSON.stringify(r)}`);

  // 1b. computer player levels: in the settings code, deterministic per level, different from each other, and balanced
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), out = {};
    out.codes = ["trainer", "gym", "champion"].map(level => L.setCode(L.clean({ level })));
    out.parsed = out.codes.map(c => L.parseSet(c).level);
    out.old = L.parseSet("8-4-18-1-a-30").level; out.oldCode = L.setCode(L.parseSet("8-4-18-1-a-30")); out.bad = L.parseSet("8-4-18-1-a-30-z").level;
    const sig = r => JSON.stringify([r.picks, r.S.picked, r.S.trashed]), runs = {};
    for(const level of ["classic", "trainer", "gym", "champion"]){
      const base = { seed:"lvl9", st: L.clean({ level }), pool }, a = L.run(base, S => ({ card: L.bot(S, 0) })), b2 = L.run({ ...base, pool: pool.slice().reverse() }, S => ({ card: L.bot(S, 0) }));
      runs[level] = sig(a); out[level] = { same: !!a && sig(a) === sig(b2), done: !!a?.S.finished, replay: !!a && JSON.stringify(L.replay(base, a.picks).picked) === JSON.stringify(a.S.picked) };
    }
    out.distinct = new Set(Object.values(runs)).size;
    return out; })()`);
  ok(r.codes.join() === "8-4-18-1-a-30-t,8-4-18-1-a-30-g,8-4-18-1-a-30-c" && r.parsed.join() === "trainer,gym,champion", `the level is the last part of the settings code: ${JSON.stringify(r.codes)} → ${r.parsed}`);
  ok(r.old === "classic" && r.oldCode === "8-4-18-1-a-30" && r.bad === "gym", `a code from before levels keeps the original computer players (and stays the same code); an unknown letter means Gym Leader: ${JSON.stringify([r.old, r.oldCode, r.bad])}`);
  for (const lv of ["classic", "trainer", "gym", "champion"]) ok(r[lv].same && r[lv].done && r[lv].replay, `${lv}: the same seed and settings give the same computer picks, and they replay: ${JSON.stringify(r[lv])}`);
  ok(r.distinct === 4, `each level drafts differently (${r.distinct} distinct drafts of 4)`);
  // balance (tools/live-balance.mjs runs hundreds): a Champion pool builds a deck that looks clearly more like a top-3 deck than
  // a Trainer pool does, Gym Leader sits between, and Champions mulligan the most
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), out = {};
    for(const level of ["trainer", "gym", "champion"]){ const st = L.clean({ level }); let like = 0, mull = 0, on = 0, n = 0;
      for(let k = 0; k < 12; k++){ const run = L.run({ seed:"bal" + k, st, pool }, S => ({ card: L.bot(S, 0) })); mull += run.picks.filter(p => p.card === "MULLIGAN").length;
        for(const ids of run.S.picked){ like += L.likeness(ids).score; const d = L.autoDeck(ids), mons = ids.map(L.info).filter(o => o.mon); on += mons.filter(o => o.type === d.main || o.type === "colorless").length / mons.length; n++; } }
      out[level] = { like: Math.round(like / n), mull: +(mull / 12).toFixed(2), on: Math.round(100 * on / n) }; }
    return out; })()`);
  ok(r.champion.like >= r.trainer.like + 40 && r.gym.like >= r.trainer.like + 30, `top-3 likeness: Champion and Gym Leader pools clearly ahead of Trainer: ${JSON.stringify(r)}`);
  ok(r.champion.on >= 55 && r.gym.on >= 55 && r.trainer.on < r.gym.on, `Gym Leader and Champion stay on type: ${JSON.stringify(r)}`);
  ok(r.trainer.mull < r.champion.mull && r.gym.mull < r.champion.mull && r.trainer.mull >= 1.5 && r.champion.mull >= 5, `mulligans per draft rise with the level: ${JSON.stringify(r)}`);
  // the human seat: a greedy stand-in (always the highest win score) gets fewer of the cube's top 50 cards the higher the level
  r = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), rank = pool.slice().sort((a, c) => L.info(c).ws - L.info(a).ws || (a < c ? -1 : 1)), T50 = new Set(rank.slice(0, 50)), out = {};
    for(const level of ["trainer", "gym", "champion"]){ const st = L.clean({ level }); let got = 0, dealt = 0;
      for(let k = 0; k < 16; k++){ const base = { seed:"hum" + k, st, pool }, run = L.run(base, S => ({ card: L.auto(L.held(S, 0)) })), d = new Set(L.deal(base).rounds.flat(2)), mine = new Set(run.S.picked[0]);
        for(const id of T50) if(d.has(id)){ dealt++; if(mine.has(id)) got++; } }
      out[level] = +(100 * got / dealt).toFixed(1); }
    return out; })()`);
  ok(r.champion < r.gym && r.gym < r.trainer && r.champion <= 14, `a greedy human gets fewer top-50 cards at Champion than Gym Leader than Trainer (% of those dealt): ${JSON.stringify(r)}`);
  // pick time: a Champion pick stays far under a frame even with the CPU slowed 4× (a rough phone)
  await b.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  r = await b.eval(`(() => { const L = FC.ld, ms = []; L.run({ seed:"time1", st: L.clean({ level:"champion" }), pool: L.poolNow() }, S => { const t = performance.now(), c = L.bot(S, 0); ms.push(performance.now() - t); return { card:c }; });
    ms.sort((a, b) => a - b); return { max: ms[ms.length - 1], mean: ms.reduce((a, b) => a + b, 0) / ms.length }; })()`);
  await b.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  ok(r.max < 16, `a Champion pick takes under 16 ms with the CPU slowed 4× (mean ${r.mean.toFixed(2)} ms, max ${r.max.toFixed(2)} ms)`);
  // the setup form: Gym Leader is the default; choosing Champion is saved and goes into the draft's link
  await load("#live");
  await b.eval(`localStorage.removeItem("fc-live-draft"); localStorage.removeItem("fc-live-settings")`);
  await load("#live");
  r = await b.eval(`({ radios: [...document.querySelectorAll('input[name="ldLevel"]')].map(i => i.value + (i.checked ? "*" : "")).join(), note: document.getElementById("ldLvNote")?.textContent })`);
  ok(r.radios === "trainer,gym*,champion" && /regular/.test(r.note), `the Computer players setting offers three levels, Gym Leader by default: ${JSON.stringify(r)}`);
  await b.eval(`(() => { const i = document.querySelector('input[name="ldLevel"][value="champion"]'); i.click(); })()`); await sleep(100);
  r = await b.eval(`({ saved: JSON.parse(localStorage.getItem("fc-live-settings")).level, note: document.getElementById("ldLvNote").textContent })`);
  ok(r.saved === "champion" && /strongest/.test(r.note), `choosing Champion is saved and its note shows: ${JSON.stringify(r)}`);
  await b.eval(`document.getElementById("ldSeed").value = "lvc1"; document.querySelector("[data-ld-start]").click()`); await sleep(600); await b.eval(`FC.ld.fast = true`);
  r = await b.eval(`({ hash: location.hash, level: FC.ld.draft?.st.level, line: document.querySelector("#screen-live")?.innerText.includes("Champion computers") })`);
  ok(r.hash === "#live/lvc1/8-4-18-1-a-30-c" && r.level === "champion", `the draft's link carries the level: ${JSON.stringify(r)}`);
  // a share link carries the level: a Champion draft's deck reopens with Champion computers, the same picks and deck
  ok(await playUntil(`FC.ld.state.finished`), "a Champion draft runs to the end");
  const lvDeck = await b.eval(`(() => { FC.ld.draft.deck = [0, 2, 4, 6]; return JSON.stringify(FC.ld.state.picked[0]); })()`);
  const lvCode = await b.eval(`FC.ld.shareCode()`);
  ok(/^lvc1\.8-4-18-1-a-30-c\./.test(lvCode || ""), `the share code includes the level: ${lvCode?.slice(0, 30)}`);
  await b.eval(`localStorage.removeItem("fc-live-draft")`);
  await load(`#live/deck/${lvCode}`, 2500);
  r = await b.eval(`({ level: FC.ld.draft?.st.level, same: JSON.stringify(FC.ld.state.picked[0]) === ${JSON.stringify(lvDeck)}, deck: FC.ld.draft?.deck.join() })`);
  ok(r.level === "champion" && r.same && r.deck === "0,2,4,6", `the share link round-trips with the level: ${JSON.stringify(r)}`);

  // 2. the page: set up, a fresh face-down pack with the mulligan offer, the mulligan, Reveal all, the popup's Pick button
  await startDraft("ui8x", { timer: 10 });
  r = await b.eval(`({ hash: location.hash, down: document.querySelectorAll("#screen-live .pk-card[data-ld-flip]").length, mull: !!document.querySelector("[data-ld-mull]"),
    bar: !!document.getElementById("ldBar"), timer: !!document.getElementById("ldTimer"), note: /Practice draft, doesn't count/.test(document.getElementById("screen-live").innerText),
    st: FC.ld.draft?.st, tab: document.querySelector('.tab[data-tab="live"]').getAttribute("aria-current") })`);
  ok(await b.eval(`[...document.querySelectorAll(".tabs a.tab")].map(a => a.dataset.tab).join()`) === "stats,drafts,cube,packs,live,rules", "tab order: Stats · Drafts · Cube · Packs · Live draft · Rules");
  ok(r.hash === "#live/ui8x/8-4-18-1-a-10-g" && r.down === 18 && r.mull && r.bar && r.timer && r.note && r.tab === "page", `a fresh pack: 18 face down, the mulligan offer, timer and practice note: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("[data-ld-mull]").click()`); await sleep(100);
  await b.eval(`document.querySelector("[data-ld-mull-yes]").click()`);
  await until(`!!document.querySelector("#screen-live .pk-card[data-ld-flip]") && !document.querySelector(".ld-trash")`);
  r = await b.eval(`({ used: FC.ld.state.mullUsed[0], held: FC.ld.held(FC.ld.state, 0).join() === FC.ld.state.deal.mull[0].join(), offer: !!document.querySelector("[data-ld-mull]"),
    down: document.querySelectorAll("#screen-live .pk-card[data-ld-flip]").length, rec: FC.ld.draft.picks.find(p => p.seat === 1) })`);
  ok(r.used && r.held && !r.offer && r.down === 18 && r.rec?.card === "MULLIGAN" && r.rec.round === 1 && r.rec.pick === 1, `after the mulligan: the mulligan pack, face down, no second offer: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector('#screen-live [data-ld-flip="2"]').click()`); await sleep(200);
  await b.eval(`scrollTo(0, 200)`); await sleep(200);
  const y0 = await b.eval("scrollY");
  await b.eval(`document.querySelector("[data-ld-reveal]").click()`); await sleep(1400);
  r = await b.eval(`({ y: scrollY, down: document.querySelectorAll("#screen-live .pk-card[data-ld-flip]").length, picks: document.querySelectorAll("#screen-live .ld-qpick").length })`);
  ok(y0 > 0 && r.y === y0 && r.down === 0 && r.picks === 18, `"Reveal all" flips every card without moving the page (scrollY ${y0} → ${r.y}, ${JSON.stringify(r)})`);
  for (const [w, h, mobile] of [[390, 844, true], [1280, 900, false], [390, 844, true]]) {
    await b.viewport(w, h, mobile); await sleep(400);
    const rows = await pickRows();
    ok(rows.length >= 2 && rows.every((d) => d <= 1), `@${w}: every Pick button in a row lines up (spread per row: ${rows.join(", ")} px)`);
  }
  r = await b.eval(`(() => { const t = document.querySelector("#screen-live .ld-top"), st = t?.querySelector(".pk-status"), seats = t?.querySelector("#ldSeats"), cards = document.querySelector("#screen-live .pk-cards");
    return { top: !!t, inTop: !!st && !!seats, above: !!seats && seats.getBoundingClientRect().bottom <= cards.getBoundingClientRect().top + 1, below: !!document.querySelector("#screen-live .ld-pack ~ #ldSeats") }; })()`);
  ok(r.top && r.inTop && r.above && !r.below, `the seat chips sit with the status line, above the cards: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelectorAll("#screen-live [data-ld-pop]")[3].click()`); await sleep(700);
  const want = await b.eval(`document.querySelector("#sheet [data-ld-pick]")?.dataset.ldPick || null`);
  ok(!!want && await b.eval(`location.hash === "#live/ui8x/8-4-18-1-a-10-g"`), "tapping a card opens the card popup with a Pick button, in place");
  await b.eval(`document.querySelector("#sheet [data-ld-pick]").click()`);
  await until(`FC.ld.state.i === 1`); await sleep(500);   // the popup's close animation
  r = await b.eval(`({ mine: FC.ld.state.picked[0].slice(), i: FC.ld.state.i, sheet: document.getElementById("sheetBack").hidden, up: document.querySelectorAll("#screen-live .pk-card[data-ld-pop]").length })`);
  ok(r.mine[0] === want && r.i === 1 && r.sheet && r.up === 17, `Pick in the popup takes the card; the next (passed) pack is face up: ${JSON.stringify(r)}`);

  // 3. the timer: at zero it picks the highest win score for you and marks it auto
  const best = await b.eval(`FC.ld.auto(FC.ld.held(FC.ld.state, 0))`);
  await b.eval(`FC.ld.expire()`);
  await until(`FC.ld.state.picked[0].length === 2`);
  r = await b.eval(`FC.ld.draft.picks.filter(p => p.seat === 1).pop()`);
  ok(r?.card === best && r.auto === true && r.pick === 2, `the timer autopicks the highest win score and marks it auto: ${JSON.stringify(r)} (best ${best})`);

  // 4. My picks: a count that's always there, and a grouped popup
  await b.eval(`document.querySelector("[data-ld-mine]").click()`); await sleep(500);
  r = await b.eval(`({ title: document.getElementById("sheetTitle")?.textContent, n: document.querySelectorAll("#sheet .ld-mini").length, groups: document.querySelectorAll("#sheet .ld-grp").length })`);
  ok(r.title === "My picks (2)" && r.n === 2 && r.groups >= 1, `My picks lists the picks so far: ${JSON.stringify(r)}`);
  // the Pokémon stage line, kept up to date while the popup is open (a pick made behind it refreshes it)
  const stages = (scope) => b.eval(`(() => { const root = document.querySelector(${JSON.stringify(scope)}), line = root?.querySelector(".ld-sec-pokemon [data-ld-stages]");
    const ids = [...(root?.querySelectorAll(".ld-sec-pokemon a.ld-mini") || [])].map(a => decodeURIComponent(a.getAttribute("href").slice(6)));
    const want = { Basic: 0, "Stage 1": 0, "Stage 2": 0 }; ids.forEach(id => { const k = FC.ld.stageRank(id); if(k < 3) want[["Basic", "Stage 1", "Stage 2"][k]]++; });
    return { line: line?.textContent.replace(/\\s+/g, " ").trim() || null, want: Object.entries(want).map(([k, v]) => v + " " + k).join(" · "), mons: ids.length }; })()`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
  await playUntil(`FC.ld.state.picked[0].filter(id => FC.ld.section(id) === "pokemon").length >= 1 && FC.ld.state.picked[0].length >= 4`, 40);
  await b.eval(`document.querySelector("[data-ld-mine]").click()`); await sleep(500);
  let st1 = await stages("#sheet");
  ok(st1.line && st1.line.startsWith(st1.want), `My picks shows the Pokémon at each stage ("${st1.line}", expected "${st1.want}")`);
  const nBefore = await b.eval(`FC.ld.state.picked[0].length`);
  await b.eval(`FC.ld.expire()`);   // the timer picks behind the open popup
  await until(`FC.ld.state.picked[0].length > ${nBefore}`); await sleep(200);
  r = await b.eval(`({ title: document.getElementById("sheetTitle")?.textContent, n: FC.ld.state.picked[0].length, open: !document.getElementById("sheetBack").hidden })`);
  st1 = await stages("#sheet");
  ok(r.open && r.title === `My picks (${r.n})` && st1.line && st1.line.startsWith(st1.want), `an open My picks updates as picks come in: ${JSON.stringify({ ...r, ...st1 })}`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);

  // 4b. phones: My picks in the bottom dock; My picks' big bottom button closes it (right thumb), and so does Back
  const myTurn = `FC.ld.state.need.has(0) && !FC.ld.state.done.has(0) && !!document.querySelector("#screen-live .ld-qpick")`;
  await until(myTurn);
  r = await b.eval(`(() => { const top = document.querySelector("#ldBar .ld-mine"), dock = document.querySelector("#screen-live .ld-dock .ld-mine-dock"), d = dock?.getBoundingClientRect();
    return { top: top && getComputedStyle(top).display, h: d?.height, inView: !!d && d.bottom <= innerHeight && d.top > innerHeight / 2, right: !!d && d.right > innerWidth / 2 }; })()`);
  ok(r.top === "none" && r.h >= 44 && r.inView && r.right, `phones: My picks sits in the bottom dock, in thumb reach (top bar copy hidden): ${JSON.stringify(r)}`);
  const openMine = () => b.eval(`document.querySelector("#screen-live .ld-dock .ld-mine-dock").click()`);
  await openMine(); await sleep(600);
  r = await b.eval(`(() => { const x = document.querySelector("#sheet .ld-sheetbar .ld-back"), q = x?.getBoundingClientRect();
    return { label: x?.textContent, h: q?.height, inView: !!q && q.bottom <= innerHeight + 1 && q.top > innerHeight * .75, right: !!q && q.right > innerWidth * .8,
      x: !!document.querySelector("#sheet .sheet-head [data-close]"), clock: document.querySelector("#sheet .ld-tmirror")?.textContent || "" }; })()`);
  ok(r.label === "Back to the pack" && r.h >= 48 && r.inView && r.right && r.x && /\d+s to pick/.test(r.clock), `My picks: a 48px "Back to the pack" at the bottom right, the ✕ kept, and the clock: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("#sheet .ld-back").click()`); await sleep(700);
  ok(await b.eval(`document.getElementById("sheetBack").hidden`), "the bottom bar's Back to the pack closes My picks");
  await openMine(); await sleep(600);
  await b.eval(`history.back()`); await sleep(800);
  r = await b.eval(`({ hidden: document.getElementById("sheetBack").hidden, hash: location.hash, screen: document.body.dataset.screen })`);
  ok(r.hidden && r.hash === "#live/ui8x/8-4-18-1-a-10-g" && r.screen === "live", `Back (the phone's back swipe) closes My picks and stays in the draft: ${JSON.stringify(r)}`);

  // 4c. My picks: a summary (types most first, staples) and three sorts, By type first; the choice is remembered (fc-ld-picks-sort)
  await openMine(); await sleep(600);
  r = await b.eval(`(() => { const L = FC.ld, cnt = {}; L.state.picked[0].filter(id => L.section(id) === "pokemon").forEach(id => { const t = L.typeKey(id); cnt[t] = (cnt[t] || 0) + 1; });
    const subs = [...document.querySelectorAll("#sheet .ld-sec-pokemon .ld-grp h4")].map(h => +h.textContent.match(/· (\\d+)/)[1]);
    const rows = document.querySelectorAll("#sheet .ld-psum .ld-chips"), chips = [...rows[0].querySelectorAll(".chip b")].map(x => +x.textContent);
    return { pressed: [...document.querySelectorAll('#sheet [data-ld-ssort][aria-pressed="true"]')].map(x => x.dataset.ldSsort).join(), subs, chips, max: Math.max(0, ...Object.values(cnt)),
      staples: [...rows[1].children].map(x => x.textContent.trim()).join(" "), first: document.querySelector("#sheet .ld-psum") === document.querySelector("#sheet .ld-sheet > *") }; })()`);
  const desc = (a) => a.length > 0 && a.every((n, i) => !i || a[i - 1] >= n);
  ok(r.pressed === "type" && desc(r.subs) && r.subs[0] === r.max && desc(r.chips) && r.chips[0] === r.max && /^Staples Search \d+ Draw \d+ Gust \d+ Switch \d+ Energy accel \d+$/.test(r.staples) && r.first,
    `My picks opens By type: the most-picked type first, a type and staples summary on top: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector('#sheet [data-ld-ssort="order"]').click()`); await sleep(200);
  r = await b.eval(`({ ids: [...document.querySelectorAll("#sheet .ld-order a.ld-mini")].map(a => decodeURIComponent(a.getAttribute("href").slice(6))), nums: [...document.querySelectorAll("#sheet .ld-order .ld-pno")].map(x => +x.textContent),
    mine: FC.ld.state.picked[0], saved: localStorage.getItem("fc-ld-picks-sort"), focus: document.activeElement?.dataset.ldSsort, pressed: document.querySelector('#sheet [data-ld-ssort="order"]').getAttribute("aria-pressed"),
    stages: !!document.querySelector("#sheet .ld-psum [data-ld-stages]") })`);
  ok(r.ids.join() === r.mine.join() && r.nums.join() === r.mine.map((_, i) => i + 1).join() && r.saved === '"order"' && r.focus === "order" && r.pressed === "true" && r.stages,
    `Pick order lists every pick in the order taken, numbered, and is remembered: ${JSON.stringify({ ...r, ids: r.ids.length, mine: r.mine.length })}`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(600);
  await openMine(); await sleep(600);
  ok(await b.eval(`document.querySelector('#sheet [data-ld-ssort][aria-pressed="true"]')?.dataset.ldSsort === "order" && !!document.querySelector("#sheet .ld-order")`), "My picks reopens with the remembered sort");
  await b.eval(`document.querySelector('#sheet [data-ld-ssort="kind"]').click()`); await sleep(200);
  r = await orderOf("#sheet");
  ok(r && !r.bad.length && r.inOrder && /^Pokémon · \d+$/.test(r.heads[0]), `Card kind is the deck-list order (ldGroups): ${JSON.stringify({ ...r, bad: r?.bad.slice(0, 3) })}`);
  await b.eval(`document.querySelector('#sheet [data-ld-ssort="type"]').click()`); await sleep(100);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(600);

  // 4d. pause (solo): the clock stops, the pack hides, nothing can be picked (not even by the timer); a reload stays paused;
  // P resumes; hiding the page pauses and waits for a tap
  await until(myTurn);
  const humanN = () => b.eval(`FC.ld.draft.picks.filter(p => p.seat === 1).length`);
  const h0 = await humanN();
  await b.eval(`document.querySelector("#ldBar [data-ld-pause]").click()`); await sleep(150);
  const t0 = await b.eval(`document.querySelector("#ldTimer .ld-tnum").textContent`);
  await sleep(1600); await b.eval(`FC.ld.expire(); document.querySelector("#screen-live .ld-qpick")?.click()`); await sleep(300);
  r = await b.eval(`({ t: document.querySelector("#ldTimer .ld-tnum").textContent, paused: FC.ld.paused, pressed: document.querySelector("#ldBar [data-ld-pause]").getAttribute("aria-pressed"),
    table: getComputedStyle(document.querySelector("#screen-live .pk-table")).visibility, cover: document.querySelector("#screen-live .ld-cover")?.textContent.replace(/\\s+/g, " ").trim(),
    live: document.getElementById("ldLive")?.textContent, saved: JSON.parse(localStorage.getItem("fc-live-draft")).pause, focus: document.activeElement?.className })`);
  ok(r.paused && r.t === t0 && r.pressed === "true" && r.table === "hidden" && r.cover === "Paused – tap to resume" && /paused/i.test(r.live) && r.saved?.left > 0 && await humanN() === h0,
    `Pause freezes the clock, hides the pack, announces it, and blocks picks: ${JSON.stringify(r)}`);
  await load("#live/ui8x/8-4-18-1-a-10-g", 2500, true);
  r = await b.eval(`({ paused: FC.ld.paused, cover: !!document.querySelector("#screen-live .ld-cover"), t: document.querySelector("#ldTimer .ld-tnum")?.textContent })`);
  ok(r.paused && r.cover && r.t === t0, `a reload while paused stays paused with the same time left: ${JSON.stringify(r)} (was ${t0})`);
  await b.eval(`document.activeElement?.blur()`);
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "p", code: "KeyP", windowsVirtualKeyCode: 80, text: "p" });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "p", code: "KeyP", windowsVirtualKeyCode: 80 });
  await sleep(1300);
  r = await b.eval(`({ paused: FC.ld.paused, cover: !!document.querySelector("#screen-live .ld-cover"), t: +document.querySelector("#ldTimer .ld-tnum").textContent, saved: JSON.parse(localStorage.getItem("fc-live-draft")).pause || null,
    table: getComputedStyle(document.querySelector("#screen-live .pk-table")).visibility })`);
  ok(!r.paused && !r.cover && r.t < +t0 && !r.saved && r.table === "visible", `P resumes: the clock runs on from where it was and the pack shows again: ${JSON.stringify(r)} (was ${t0})`);
  await b.eval(`Object.defineProperty(document, "hidden", { configurable:true, get: () => true }); document.dispatchEvent(new Event("visibilitychange"))`); await sleep(200);
  r = await b.eval(`({ paused: FC.ld.paused, live: document.getElementById("ldLive")?.textContent })`);
  await b.eval(`delete document.hidden; document.dispatchEvent(new Event("visibilitychange"))`); await sleep(400);
  const still = await b.eval(`FC.ld.paused && !!document.querySelector("#screen-live .ld-cover")`);
  ok(r.paused && /hidden/.test(r.live) && still, `hiding the page pauses the clock, and it stays paused (cover up) until a tap: ${JSON.stringify(r)}, still ${still}`);
  await b.eval(`document.querySelector("#screen-live .ld-cover").click()`); await sleep(200);
  ok(await b.eval(`!FC.ld.paused && !!document.querySelector("#screen-live .ld-qpick")`), "tapping the cover resumes");

  // keyboard: Enter on a Pick button takes the card, and focus stays in the pack (Esc already closed the popup above)
  const kbN = await b.eval(`FC.ld.state.picked[0].length`);
  await until(`!!document.querySelector("#screen-live .ld-qpick")`);
  await b.eval(`document.querySelector("#screen-live .ld-qpick").focus()`);
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await until(`FC.ld.state.picked[0].length === ${kbN + 1}`); await sleep(300);
  r = await b.eval(`({ n: FC.ld.state.picked[0].length, focus: !!document.activeElement?.closest("#screen-live"), sheet: document.getElementById("sheetBack").hidden })`);
  ok(r.n === kbN + 1 && r.focus && r.sheet, `keyboard: Enter on Pick takes the card and focus stays in the pack: ${JSON.stringify(r)}`);

  // 5. reload: the draft carries on where it was
  await playUntil(`FC.ld.state.r === 1 && FC.ld.state.i === 2`);
  const before = await b.eval(`JSON.stringify({ p: FC.ld.draft.picks, r: FC.ld.state.r, i: FC.ld.state.i, mine: FC.ld.state.picked[0] })`);
  await load("#live/ui8x/8-4-18-1-a-10-g", 2500);
  r = await b.eval(`JSON.stringify({ p: FC.ld.draft.picks, r: FC.ld.state.r, i: FC.ld.state.i, mine: FC.ld.state.picked[0] })`);
  ok(r === before, "a reload continues the same draft (same picks, round and pick)");
  r = await b.eval(`({ dir: document.querySelector(".ld-pass")?.textContent.trim(), round: document.querySelector(".ld-where b")?.textContent })`);
  ok(/right/.test(r.dir) && /Round 2/.test(r.round), `round 2 passes right: ${JSON.stringify(r)}`);
  await load("#live", 2500);
  ok(await b.eval(`/Continue the draft/.test(document.querySelector(".ld-resume")?.innerText || "")`), "the Live draft tab offers to continue the draft in progress");
  ok(await b.eval(`getComputedStyle(document.querySelector(".ld-resume")).position === "static"`), "the setup screen's draft-in-progress panel keeps its layout (the pause cover's CSS stays in the pack)");

  // 6. to the end: the summary, every mulligan pack, the computer pools, then the deck builder
  await load("#live/ui8x/8-4-18-1-a-10-g", 2500);
  ok(await playUntil(`FC.ld.state.finished`), "the draft runs to the end");
  await until(`!!document.querySelector("[data-ld-mulls]")`);
  r = await b.eval(`({ mine: FC.ld.state.picked[0].length, errors: FC.ld.state.errors.length, seats: document.querySelectorAll("[data-ld-pool]").length, txt: document.querySelector(".ld-end")?.innerText })`);
  ok(r.mine === 72 && !r.errors && r.seats === 7, `the end screen: 72 picks, 7 computer pools: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector(".ld-end [data-ld-mine]").click()`); await sleep(600);
  r = await b.eval(`({ bar: document.querySelector("#sheet .ld-back")?.textContent, clock: !!document.querySelector("#sheet .ld-tmirror") })`);
  ok(r.bar === "Close" && !r.clock, `after the draft, the sheet's bottom button just closes (no clock): ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector('#sheet [data-ld-ssort="kind"]').click()`); await sleep(200);
  r = await orderOf("#sheet");
  ok(r && r.n === 72 && !r.bad.length && r.inOrder && r.counted && /^Pokémon · \d+$/.test(r.heads[0]), `My picks in deck-list order with counted headings: ${JSON.stringify({ ...r, bad: r?.bad.slice(0, 3) })}`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
  await b.eval(`document.querySelector("[data-ld-mulls]").click()`); await sleep(500);
  r = await b.eval(`({ cards: document.querySelectorAll("#sheet .ld-mini").length, trashedByMe: /Trashed by you/.test(document.getElementById("sheet").innerText),
    pickedOrDealt: FC.ld.state.picked.flat().length })`);
  ok(r.cards === 144 && r.trashedByMe && r.cards + r.pickedOrDealt === 720, `"View mulligan packs" shows every trashed and unused mulligan pack (144 cards + 576 picks = 720): ${JSON.stringify(r)}`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
  await b.eval(`document.querySelector('[data-ld-view="deck"]').click()`); await sleep(400);
  await b.eval(`document.querySelector('[data-ld-all="1"]').click()`); await sleep(200);
  for (let k = 0; k < 6; k++) { await b.eval(`[...document.querySelectorAll('[data-ld-move]')].find(x => x.textContent === "Sideboard").click()`); await sleep(60); }
  for (let k = 0; k < 3; k++) { await b.eval(`document.querySelector('[data-ld-en="fire"][data-d="1"]').click()`); await sleep(60); }
  r = await b.eval(`({ ctr: document.querySelector(".ld-ctr b").textContent, deck: FC.ld.draft.deck.length, fire: FC.ld.draft.energy.fire, issues: document.querySelectorAll(".ld-issues li").length,
    chips: document.querySelectorAll(".ld-cats .chip").length })`);
  for (const [label, sel] of [["deck", ".ld-deckp"], ["sideboard", ".ld-sidep"]]) {
    const o = await orderOf(sel);
    ok(o && o.n === (label === "deck" ? 66 : 6) && !o.bad.length && o.inOrder && o.counted && (label === "sideboard" || o.heads[o.heads.length - 1] === "Free Energy · 3"), `the ${label} is in deck-list order${label === "deck" ? ", Free Energy last" : ""}: ${JSON.stringify({ ...o, bad: o?.bad.slice(0, 3) })}`);
  }
  r = await b.eval(`({ ctr: document.querySelector(".ld-ctr b").textContent, deck: FC.ld.draft.deck.length, fire: FC.ld.draft.energy.fire, issues: document.querySelectorAll(".ld-issues li").length,
    chips: document.querySelectorAll(".ld-cats .chip").length })`);
  for (const sel of [".ld-deckp", ".ld-sidep"]) { const x = await stages(sel); ok(!x.mons || (x.line && x.line.startsWith(x.want)), `the deck builder's ${sel === ".ld-deckp" ? "deck" : "sideboard"} shows the Pokémon at each stage ("${x.line}", expected "${x.want}")`); }
  ok(r.ctr === "69" && r.deck === 66 && r.fire === 3 && r.issues >= 1 && r.chips >= 4, `the deck builder counts picks + free Basic Energy and warns when it isn't 60: ${JSON.stringify(r)}`);
  const deckBefore = await b.eval(`JSON.stringify({ deck: FC.ld.state.picked[0].filter((_, i) => FC.ld.draft.deck.includes(i)).sort(), energy: FC.ld.draft.energy })`);
  const code = await b.eval(`FC.ld.shareCode()`);
  ok(code && code.length < 400, `a share code that fits in a link (${code?.length} characters)`);
  // reload once more: the finished deck stays
  await load("#live/ui8x/8-4-18-1-a-10-g", 2500);
  ok(await b.eval(`!!document.querySelector(".ld-ctr") && document.querySelector(".ld-ctr b").textContent === "69"`), "a reload reopens the deck builder with the same deck");

  // 6b. the deck builder doesn't jump: moving cards into the deck one by one keeps the next sideboard card where it was on
  // screen (phone: the Sideboard pane; desktop: its own scrolling column), and focus moves to it
  for (const [w, h, mobile] of [[390, 844, true], [1280, 900, false]]) {
    await b.viewport(w, h, mobile); await sleep(300);
    await b.eval(`document.querySelector('[data-ld-all="0"]').click()`); await sleep(150);
    if (mobile) { await b.eval(`document.querySelector('[data-ld-pane="side"]').click()`); await sleep(150); }
    await b.eval(`(() => { const s = document.querySelector("#screen-live .ld-sidep"), btn = s.querySelectorAll("[data-ld-move]")[12];
      if(getComputedStyle(s).overflowY === "auto"){ s.scrollIntoView({ block:"end" }); s.scrollTop = btn.offsetTop - 120; } else btn.scrollIntoView({ block:"center" }); })()`); await sleep(300);
    const drift = [];
    for (let k = 0; k < 10; k++) {
      const m = await b.eval(`(() => { const all = [...document.querySelectorAll("#screen-live .ld-sidep [data-ld-move]")], vis = all.filter(x => { const r = x.getBoundingClientRect(); return r.top > 140 && r.bottom < innerHeight - 90; });
        const btn = vis[Math.min(2, vis.length - 2)], nx = all[all.indexOf(btn) + 1]; return btn && nx ? { i: btn.dataset.ldMove, next: nx.dataset.ldMove, top: nx.getBoundingClientRect().top } : null; })()`);
      if (!m) { drift.push("none"); break; }
      await b.eval(`document.querySelector('#screen-live [data-ld-move="${m.i}"]').click()`); await sleep(80);
      const a = await b.eval(`(() => { const nx = document.querySelector('#screen-live .ld-sidep [data-ld-move="${m.next}"]'); return nx ? { top: nx.getBoundingClientRect().top, focus: document.activeElement === nx } : null; })()`);
      drift.push(a ? (a.focus ? +(a.top - m.top).toFixed(1) : "unfocused") : "gone");
    }
    ok(drift.length === 10 && drift.every((d) => typeof d === "number" && Math.abs(d) <= 3), `@${w}: moving 10 cards into the deck keeps the next sideboard card still and focused (drift px: ${drift.join(", ")})`);
    r = await b.eval(`({ deck: FC.ld.draft.deck.length, bar: (() => { const r = document.querySelector("#screen-live .ld-dbar").getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight; })() })`);
    ok(r.deck === 10 && r.bar, `@${w}: the 10 cards went in, and the deck count stays in view: ${JSON.stringify(r)}`);
  }
  await b.viewport(390, 844, true); await sleep(300);
  // the free pile: Basic Energy and the two Blend Energies, no Fairy (gone from the cube), never in the drafted pool;
  // they count toward 60, go in the deck list and survive a share link
  r = await b.eval(`({ labels: [...document.querySelectorAll("#screen-live .ld-free .pk-lab")].map(x => x.textContent.trim()), title: document.querySelector("#screen-live .ld-free h2").textContent,
    fairyPool: FC.ld.draft.pool.some(id => FC.ld.typeKey(id) === "fairy"), blendsInPool: FC.ld.draft.pool.filter(id => /blend-energy/.test(id)).length + FC.ld.poolNow().filter(id => /blend-energy/.test(id)).length })`);
  ok(/^Free Energy/.test(r.title) && r.labels.some(l => /Blend Energy WLFM/.test(l)) && r.labels.some(l => /Blend Energy GRPD/.test(l)) && r.labels.some(l => /Fire/.test(l)) && (r.fairyPool || !r.labels.some(l => /Fairy/.test(l))) && r.blendsInPool === 0, `the free pile offers Basic and Blend Energy, Fairy only with Fairy Pokémon, and Blends are never drafted: ${JSON.stringify(r)}`);
  const ctr0 = await b.eval(`+document.querySelector(".ld-ctr b").textContent`);
  for (let k = 0; k < 2; k++) { await b.eval(`document.querySelector('[data-ld-en="blend-energy-wlfm"][data-d="1"]').click()`); await sleep(60); }
  await b.eval(`document.querySelector('[data-ld-en="blend-energy-grpd"][data-d="1"]').click()`); await sleep(60);
  r = await b.eval(`({ ctr: +document.querySelector(".ld-ctr b").textContent, en: FC.ld.draft.energy, list: [...document.querySelectorAll("#screen-live .ld-deckp .ld-sec-basic li")].map(x => x.textContent.trim()),
    head: document.querySelector("#screen-live .ld-deckp .ld-sec-basic .ld-sech")?.textContent.replace(/\\s+/g, " ").trim() })`);
  ok(r.ctr === ctr0 + 3 && r.en["blend-energy-wlfm"] === 2 && r.en["blend-energy-grpd"] === 1 && r.list.some(l => /2 Blend Energy WLFM$/.test(l)) && r.head === "Free Energy · 6", `Blend Energy counts toward 60 and is listed with the free Energy: ${JSON.stringify(r)}`);
  // basic Energy shows as its real card scan (our own copy, never pkmncards): the deck's Free Energy group with a ×count, the
  // picker, the card popup, and outside the Live draft the draft page's deck lists and free pile
  r = await b.eval(`({ tiles: [...document.querySelectorAll("#screen-live .ld-deckp .ld-sec-basic li")].map(li => [li.querySelector("img")?.getAttribute("src") || "", li.querySelector(".ld-ecnt")?.textContent]),
    picker: [...document.querySelectorAll("#screen-live .ld-free .ethumb img")].map(i => i.getAttribute("src")) })`);
  ok(r.tiles.some(([src, n]) => src === "img/cards/s/basic-energy-fire.webp" && n === "×3") && r.picker.length === 8 && r.picker.every(src => /^img\/cards\/s\/basic-energy-[a-z]+\.webp$/.test(src)), `basic Energy shows its own scan with a count in the deck, and small in the picker: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("#screen-live .ld-sec-basic a.ld-mini").click()`); await sleep(700);
  r = await b.eval(`({ title: document.getElementById("sheetTitle")?.textContent, img: document.querySelector("#sheet .cpop-scan img")?.getAttribute("src"), win: !!document.querySelector("#sheet .cb-vbrow"), page: !!document.querySelector("#sheet .cpop-go") })`);
  ok(r.title === "Fire Energy" && r.img === "img/cards/l/basic-energy-fire.webp" && !r.win && !r.page, `tapping a basic Energy opens the card popup with its scan, no win score and no card page: ${JSON.stringify(r)}`);
  await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
  const blendCode = await b.eval(`FC.ld.shareCode()`);
  await load(`#live/deck/${blendCode}`, 2500);
  r = await b.eval(`({ en: FC.ld.draft.energy, ctr: +document.querySelector(".ld-ctr b").textContent })`);
  ok(r.en["blend-energy-wlfm"] === 2 && r.en["blend-energy-grpd"] === 1 && r.en.fire === 3 && r.ctr === ctr0 + 3, `a share link keeps the Blend Energy: ${JSON.stringify(r)}`);

  // 7. the share link reopens the same deck in a fresh browser profile (no saved draft)
  await b.eval(`localStorage.removeItem("fc-live-draft")`);
  await load(`#live/deck/${code}`, 2500);
  r = await b.eval(`JSON.stringify({ deck: FC.ld.state.picked[0].filter((_, i) => FC.ld.draft.deck.includes(i)).sort(), energy: FC.ld.draft.energy })`);
  ok(r === deckBefore, "the share link reopens the same picks and deck");
  ok(await b.eval(`FC.ld.draft.shared && localStorage.getItem("fc-live-draft") === null && document.querySelector(".ld-ctr b").textContent === "69"`), "a shared deck opens without saving over your own draft");

  // the draft page: Basic Energy lines and free pile chips show the type icon and link to the scan; the image view shows the scans
  await load("#draft/2024-12-08", 3000);
  r = await b.eval(`({ lines: [...document.querySelectorAll(".dr-deck .dr-grp li")].filter(li => li.querySelector("svg.ti") && li.querySelector("a.cl[data-card^='basic-energy-']") && !li.querySelector(".ethumb")).length, tiles: [...document.querySelectorAll(".dr-deck .dr-cards a[href^='#card/basic-energy-'] img")].length,
    chips: [...document.querySelectorAll(".dr-free .chip")].filter(c => c.querySelector("svg.ti") && c.querySelector("a.cl[data-card^='basic-energy-']")).length, remote: [...document.querySelectorAll("img")].filter(i => /basic-energy|energy\.jpg/i.test(i.getAttribute("src") || "") && /pkmncards/.test(i.getAttribute("src") || "")).length })`);
  ok(r.lines > 0 && r.tiles > 0 && r.chips > 0 && r.remote === 0, `the draft page links basic Energy to its scan in deck lists and the free pile (with the type icon) and shows the scans in tiles, all local: ${JSON.stringify(r)}`);

  // 7b. sorting the pack (remembered in fc-ld-pack-sort): a fresh pack keeps its order while cards are face down, then sorts;
  // Strongest first puts the timer's autopick first; a pick is still the card tapped (by id); and the draft, its replay and its
  // share link are the same whatever the sort. Pause also hides the mulligan offer.
  await startDraft("srt5", { timer: 30 });
  await b.eval(`localStorage.setItem("fc-ld-pack-sort", '"strong"')`);
  await load("#live/srt5/8-4-18-1-a-30-g", 2500);
  await b.eval(`document.querySelector("#ldBar [data-ld-pause]").click()`); await sleep(150);
  r = await b.eval(`({ mull: getComputedStyle(document.getElementById("ldMull")).visibility, sort: getComputedStyle(document.querySelector("#screen-live .ld-psort")).visibility, reveal: document.querySelector("[data-ld-reveal]").disabled })`);
  ok(r.mull === "hidden" && r.sort === "hidden" && r.reveal, `pausing on a fresh pack hides the mulligan offer too: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("#ldBar [data-ld-pause]").click()`); await sleep(150);
  r = await b.eval(`({ order: [...document.querySelectorAll("#screen-live [data-ld-flip]")].map(x => +x.dataset.ldFlip), note: !!document.querySelector("#screen-live .ld-sortnote"),
    pressed: document.querySelector('[data-ld-psort][aria-pressed="true"]')?.dataset.ldPsort })`);
  ok(r.pressed === "strong" && r.note && r.order.length === 18 && r.order.every((x, i) => x === i), `face-down cards keep the pack order under a sort: ${JSON.stringify(r)}`);
  const revealAt = await b.eval(`scrollY`);
  await b.eval(`document.querySelector("[data-ld-reveal]").click()`); await sleep(2400);
  r = await b.eval(`(() => { const L = FC.ld, ids = [...document.querySelectorAll("#screen-live .ld-qpick")].map(x => x.dataset.ldPick), held = L.held(L.state, 0);
    return { ids, n: ids.length, first: ids[0] === L.auto(held), desc: ids.every((id, i) => !i || L.power(ids[i - 1]) >= L.power(id)), same: ids.slice().sort().join() === held.slice().sort().join(), y: scrollY }; })()`);
  ok(r.n === 18 && r.first && r.desc && r.same && r.y === revealAt, `after Reveal all the pack sorts strongest first (the autopick first), same cards, page still: ${JSON.stringify({ ...r, ids: undefined })}`);
  const third = await b.eval(`document.querySelectorAll("#screen-live .ld-qpick")[2].dataset.ldPick`);
  await b.eval(`document.querySelectorAll("#screen-live .ld-qpick")[2].click()`); await until(`FC.ld.state.picked[0].length === 1`);
  r = await b.eval(`({ rec: FC.ld.draft.picks.find(p => p.seat === 1).card, mine: FC.ld.state.picked[0][0] })`);
  ok(r.rec === third && r.mine === third, `a pick from a sorted pack takes the card tapped (by id): ${JSON.stringify(r)} (tapped ${third})`);
  await playUntil(`FC.ld.state.picked[0].filter(id => FC.ld.section(id) === "pokemon").length >= 4`, 60);
  await until(myTurn);
  await b.eval(`document.querySelector('[data-ld-psort="mine"]').click()`); await sleep(300);
  r = await b.eval(`(() => { const L = FC.ld, cnt = {}; L.state.picked[0].forEach(id => { const o = L.info(id); if(o.mon){ const t = L.typeKey(id); cnt[t] = (cnt[t] || 0) + 1; } });
    const fit = id => { const o = L.info(id); return Math.max(0, ...(o.mon ? o.types : o.ttypes).map(t => cnt[t] || 0)); };
    const ids = [...document.querySelectorAll("#screen-live .ld-qpick")].map(x => x.dataset.ldPick), f = ids.map(fit);
    return { f, desc: f.every((x, i) => !i || f[i - 1] >= x), saved: localStorage.getItem("fc-ld-pack-sort"), chips: document.querySelectorAll("#screen-live .ld-mytypes .chip").length,
      focus: document.activeElement?.dataset.ldPsort }; })()`);
  ok(r.desc && r.saved === '"mine"' && r.chips >= 1 && r.focus === "mine", `My types first: cards of the types you've picked most come first; your top types show as chips: ${JSON.stringify(r)}`);
  ok(await playUntil(`FC.ld.state.finished`), "a draft with the pack sorted runs to the end");
  r = await b.eval(`(() => { const L = FC.ld, d = L.draft, base = { seed:d.seed, st:d.st, pool:d.pool }, again = L.replay(base, d.picks), mine = d.picks.filter(p => p.seat === 1).map(p => p.card).join();
    const dec = L.decode(base, L.encode(base, d.picks));
    return { replay: JSON.stringify(again.picked) === JSON.stringify(L.state.picked) && !again.errors.length, decode: !!dec && dec.picks.filter(p => p.seat === 1).map(p => p.card).join() === mine, code: L.shareCode() }; })()`);
  ok(r.replay && r.decode, `with sorting on, the picks replay to the same draft and the share code decodes to the same picks: ${JSON.stringify({ ...r, code: undefined })}`);
  const sortCode = r.code, sortMine = await b.eval(`JSON.stringify(FC.ld.state.picked[0])`);
  await b.eval(`localStorage.setItem("fc-ld-pack-sort", '"pack"')`);
  await load("#live/srt5/8-4-18-1-a-30-g", 2500);
  ok(await b.eval(`FC.ld.shareCode()`) === sortCode, "the share link is the same whatever the pack sort");
  await b.eval(`localStorage.removeItem("fc-live-draft")`);
  await load(`#live/deck/${sortCode}`, 2500);
  ok(await b.eval(`JSON.stringify(FC.ld.state.picked[0])`) === sortMine, "the share link from a sorted draft reopens the same picks");
  await b.eval(`localStorage.removeItem("fc-ld-pack-sort"); localStorage.removeItem("fc-ld-picks-sort")`);

  // 8. abandon (with a confirm), and the real data is untouched
  await startDraft("gone1");
  await b.eval(`document.querySelector("[data-ld-abandon]").click()`); await sleep(100);
  ok(await b.eval(`localStorage.getItem("fc-live-draft") !== null && !!document.querySelector("[data-ld-abandon-yes]")`), "Abandon asks first");
  await b.eval(`document.querySelector("[data-ld-abandon-yes]").click()`); await sleep(500);
  ok(await b.eval(`localStorage.getItem("fc-live-draft") === null && location.hash === "#live"`), "Abandon deletes the draft");
  const realAfter = await b.eval(`JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith("fc-") && !/^fc-live-|^fc-ld-|^fc-theme$/.test(k)).sort().map(k => [k, localStorage.getItem(k)]))`);
  ok(realAfter === realKeys, `practice only: no other fc- key changed (${realKeys} → ${realAfter})`);
  ok(await b.eval(`Object.keys(localStorage).filter(k => /^fc-live-|^fc-ld-/.test(k)).every(k => ["fc-live-draft", "fc-live-settings", "fc-ld-pack-sort", "fc-ld-picks-sort"].includes(k))`), "only fc-live-draft, fc-live-settings and the two sort choices are used");
  ok(await b.eval(`Object.keys(localStorage).every(k => k.startsWith("fc-") || ${JSON.stringify(otherKeys)}.includes(k))`), "the live draft writes nothing without the fc- prefix");

  // 9. screenshots: setup, the mulligan offer, a pack mid-draft, My picks, the end with the mulligan packs, the deck builder
  if (shots) {
    for (const [w, h, mobile] of [[390, 844, true], [1280, 900, false]]) for (const theme of ["day", "night"]) {
      await b.viewport(w, h, mobile);
      await b.goto(base + `?v=${++v}#stats`, 1500);
      await b.eval(`localStorage.setItem("fc-theme", ${JSON.stringify(JSON.stringify(theme))})`);
      const tag = (s) => join(shots, `${s}-${w}-${theme}.png`);
      await startDraft("shot42");
      await load("#live", 2000); await b.eval(`scrollTo(0, 0)`); await settle(); await b.shot(tag("1-setup"));
      await load("#live/shot42/8-4-18-1-a-30-g", 2500);
      for (const i of [0, 4, 7]) await b.eval(`document.querySelector('#screen-live [data-ld-flip="${i}"]')?.click()`);
      await sleep(1500); await settle(); await b.shot(tag("2-mulligan-offer"), false);
      await b.eval(`document.querySelector("[data-ld-mull]").click()`); await sleep(150); await settle(); await b.shot(tag("3-mulligan-confirm"), false);
      await b.eval(`FC.ld.fast = false; document.querySelector("[data-ld-mull-yes]").click()`); await sleep(500); await b.shot(tag("4-mulligan-trash"), false);
      await b.eval(`FC.ld.fast = true`); await sleep(2000);
      await playUntil(`FC.ld.state.r === 1 && FC.ld.state.i === 3`);
      await b.eval(`FC.ld.fast = false`); await sleep(1200); await b.eval(`scrollTo(0, 0)`); await settle(); await b.shot(tag("5-pack-mid-draft"), false);
      await b.eval(`document.querySelectorAll("#screen-live .ld-qpick")[2]?.click()`); await sleep(250); await settle(); await b.shot(tag("6-waiting"), false);
      await sleep(2500);
      await b.eval(`document.querySelectorAll("#screen-live [data-ld-pop]")[1]?.click()`); await sleep(900); await settle(); await b.shot(tag("7-popup-pick"), false);
      await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
      await b.eval(`document.querySelector("[data-ld-mine]").click()`); await sleep(900); await settle(); await b.shot(tag("8-my-picks"), false);
      await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
      await b.eval(`FC.ld.fast = true`); await playUntil(`FC.ld.state.finished`); await sleep(400);
      await b.eval(`scrollTo(0, 0)`); await settle(); await b.shot(tag("9-end"), false);
      await b.eval(`document.querySelector("[data-ld-mulls]").click()`); await sleep(900); await settle(); await b.shot(tag("10-mulligan-packs"), false);
      await b.eval(`document.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true }))`); await sleep(500);
      await b.eval(`document.querySelector('[data-ld-view="deck"]').click()`); await sleep(300);
      // a 44-pick deck with 6 Fire and 4 Water (set directly, then one more Fire through the page so it redraws)
      await b.eval(`(() => { const d = FC.ld.draft; d.deck = FC.ld.state.picked[0].map((_, i) => i).filter(i => i % 3 !== 1).slice(0, 44); d.energy = { fire: 6, water: 4 }; document.querySelector('[data-ld-en="fire"][data-d="1"]').click(); })()`);
      await sleep(1200); await b.eval(`scrollTo(0, 0)`); await settle(); await b.shot(tag("11-deck-builder"), false);
      await b.eval(`scrollTo(0, 900)`); await sleep(800); await settle(); await b.shot(tag("12-deck-builder-lists"), false);
    }
  }
} finally {
  if (b.errors.length) fails.push(...[...new Set(b.errors)].map((e) => "console: " + e));
  await b.close(); server.close();
}
console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : "OK: live draft engine (determinism, 720-card deal, passing, mulligan rules, short pools), computer player levels (settings code, determinism, balance, what reaches a greedy human, pick time, the setting, the share link), the page (mulligan, Reveal all, Pick alignment, seat chips, Pick, keyboard, timer autopick, My picks with the stage line kept live, its bottom close bar, Back, summary and three remembered sorts, pause with a hidden pack, P, reload and page-hidden), pack sorting (face-down order, strongest first, my types first, picks by id, replay and share links unchanged), deck-list order, reload, the end screen and mulligan packs, the deck builder (no jumping, Deck / Sideboard panes, free Basic and Blend Energy, basic Energy scans here and on the draft page), the share link, abandon and practice-only storage");
process.exit(fails.length ? 1 : 0);

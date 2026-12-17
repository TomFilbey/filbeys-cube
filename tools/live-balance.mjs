// Live draft balance harness: plays seeded practice drafts headless, every seat a computer player of one level, and reports
// per level: mulligans per draft, Pokémon taken, how on-type the pool is, whole evolution lines, ACE SPECs, and the
// "looks like a top-3 deck" score, and staples (pools with 2+ Pokémon-search Trainers, a draw-engine Pokémon of its type,
// an acceleration Pokémon of its type, OP cards per pool) (0 = the average deck outside the top 3 in our drafts, 100 = the average top-3 deck),
// plus the time each computer pick takes (desktop, and with the CPU slowed 4× as a rough phone).
//   node tools/live-balance.mjs [drafts per level, default 200] [players-packs-size-mull-pass-timer, default 8-4-18-1-a-30]
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { serve, browser } from "../tests/driver.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const N = +process.argv[2] || 200, SET = process.argv[3] || "8-4-18-1-a-30";
const port = 10000 + Math.floor(Math.random() * 5000);
const server = await serve(root, port);
const b = await browser();
try {
  await b.goto(`http://127.0.0.1:${port}/#live`, 6000);
  const run = (level, from, count) => b.eval(`(() => {
    const L = FC.ld, pool = L.poolNow(), st = L.parseSet(${JSON.stringify(SET)} + "-" + ${JSON.stringify({ trainer: "t", gym: "g", champion: "c" }[level])});
    const out = [];
    for(let k = ${from}; k < ${from + count}; k++){
      const base = { seed: "bal" + k, st, pool }, r = L.run(base, S => ({ card: L.bot(S, 0) }));
      if(!r) { out.push(null); continue; }
      const mull = r.picks.filter(p => p.card === "MULLIGAN").length, seats = [];
      for(const ids of r.S.picked){
        const os = ids.map(L.info), mons = os.filter(o => o.mon), deck = L.autoDeck(ids), like = L.likeness(ids);
        const on = mons.filter(o => o.type === deck.main || o.type === "colorless").length;
        const names = new Set(mons.map(o => o.name)), has = (st, t) => mons.some(x => x.stage === st && x.type === t), candy = os.some(o => o.candy);
        const s2 = deck.mons.filter(o => o.stage === "stage2").length;
        // whole Stage 2 lines in the pool, in its main type: the Stage 2, a Stage 1 it can evolve from and a Basic under that
        const whole = mons.filter(o => o.stage === "stage2" && o.type === deck.main && has("basic", o.type) && (has("stage1", o.type) || names.has(o.from) || candy)).length;
        // evolutions the pool can never play (no Pokémon of its type or name to evolve from)
        const orphans = mons.filter(o => o.stage !== "basic" && !names.has(o.from) && !(o.stage === "stage1" ? has("basic", o.type) : has("stage1", o.type) || (candy && has("basic", o.type)))).length;
        seats.push({ mons: mons.length, on: mons.length ? on / mons.length : 0, deckMons: deck.mons.length, s2, whole, orphans, ace: os.filter(o => o.ace).length,
          like: like.score, search: os.filter(o => o.role === "search").length, op: os.filter(o => o.role === "op").length,
          engine: mons.some(o => o.role === "draw" && (o.type === deck.main || o.type === "colorless")), accel: mons.some(o => o.role === "accel" && o.type === deck.main), ws: deck.mons.concat(deck.others).reduce((a, o) => a + o.ws, 0) / (deck.mons.length + deck.others.length), types: like.f.types });
      }
      out.push({ mull, seats });
    }
    return out; })()`);
  const levels = ["trainer", "gym", "champion"], res = {};
  for (const lv of levels) { res[lv] = []; for (let k = 0; k < N; k += 25) res[lv].push(...await run(lv, k, Math.min(25, N - k))); }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const pct = (a) => ((100 * a.length) / (res.trainer.filter(Boolean)[0].seats.length * N)).toFixed(0) + "%";
  const rows = [["", "Mulligans/draft", "Pokémon in pool", "On-type %", "Deck Pokémon", "Stage 2 in deck", "Main-type Stage 2 lines", "Unplayable evolutions", "ACE SPECs", "Types (2+ Pokémon)", "Deck win score", "Top-3 likeness", "2+ search", "Draw engine", "Search + engine", "On-type accel", "OP cards"]];
  for (const lv of levels) {
    const d = res[lv].filter(Boolean), seats = d.flatMap((x) => x.seats), m = (k) => mean(seats.map((s) => s[k]));
    rows.push([lv, mean(d.map((x) => x.mull)).toFixed(2), m("mons").toFixed(1), (100 * m("on")).toFixed(0) + "%", m("deckMons").toFixed(1), m("s2").toFixed(2), m("whole").toFixed(2), m("orphans").toFixed(1), m("ace").toFixed(2), m("types").toFixed(2), m("ws").toFixed(1), m("like").toFixed(0),
      pct(seats.filter((s) => s.search >= 2)), pct(seats.filter((s) => s.engine)), pct(seats.filter((s) => s.search >= 2 && s.engine)), pct(seats.filter((s) => s.accel)), m("op").toFixed(2)]);
    if (d.length < res[lv].length) console.log(`${lv}: ${res[lv].length - d.length} drafts failed`);
  }
  console.log(`${N} drafts per level, settings ${SET}, all ${SET.split("-")[0]} seats computer players`);
  for (const r of rows) console.log(r.map((x, i) => String(x).padStart(i ? 9 : 9)).join(" | "));
  // the human seat: seat 1 is a stand-in human ("greedy": always the highest win score; "owner": the best card for its deck,
  // as today's Gym Leader values it, no luck, no mulligan) and the other seats are computers of one level. How much power
  // reaches seat 1: its share of the cube's top 50 and top 100 cards by win score (of those dealt; 12.5% is a fair share at
  // 8 seats), its deck's win score and top-3 likeness, and how often a top-20 card is still in a pack after pick 4
  const human = (level, who, from, count) => b.eval(`(() => {
    const L = FC.ld, pool = L.poolNow(), st = L.parseSet(${JSON.stringify(SET)} + "-" + ${JSON.stringify({ trainer: "t", gym: "g", champion: "c" }[level])});
    const rank = pool.slice().sort((a, c) => L.info(c).ws - L.info(a).ws || (a < c ? -1 : 1)), top = n => new Set(rank.slice(0, n)), T20 = top(20), T50 = top(50), T100 = top(100);
    const pick0 = ${JSON.stringify(who)} === "greedy" ? S => ({ card: L.auto(L.held(S, 0)) }) : S => ({ card: L.ownerPick(S, 0) });
    // staples you're short of that reach you: picks whose pack holds Pokémon search (you have under 2), hand refresh (under 3),
    // a draw engine (none yet) or an OP card (under 2)
    let chances = 0;
    const pick = S => { const held = L.held(S, 0), mine = S.picked[0].map(L.info), c = r => mine.filter(o => o.role === r).length;
      const short = new Set([c("search") < 2 && "search", c("refresh") < 3 && "refresh", c("draw") < 1 && "draw", c("op") < 2 && "op"].filter(Boolean));
      if(held.some(id => short.has(L.info(id).role))) chances++; return pick0(S); };
    const out = [];
    for(let k = ${from}; k < ${from + count}; k++){
      chances = 0; const base = { seed: "hum" + k, st, pool }, r = L.run(base, pick); if(!r){ out.push(null); continue; }
      const dealt = new Set(L.deal(base).rounds.flat(2)), mine = new Set(r.S.picked[0]);
      const share = T => { const d = [...T].filter(id => dealt.has(id)); return d.length ? d.filter(id => mine.has(id)).length / d.length : 0; };
      const at = new Map(r.picks.filter(p => p.card !== "MULLIGAN").map(p => [p.card, p.pick]));
      const t20 = [...T20].filter(id => at.has(id)), late = t20.filter(id => at.get(id) > 4).length;
      const trashed = r.S.trashed.flatMap(t => t.ids).filter(id => T50.has(id)).length;
      const d = L.autoDeck(r.S.picked[0]), op = [...dealt].filter(id => L.info(id).role === "op");
      const fin = r.S.picked[0].map(L.info);
      out.push({ chances, s2: fin.filter(o => o.role === "search").length >= 2 ? 1 : 0, eng: fin.some(o => o.role === "draw") ? 1 : 0, op: r.S.picked[0].filter(id => L.info(id).role === "op").length, opShare: op.length ? op.filter(id => mine.has(id)).length / op.length : 0, s50: share(T50), s100: share(T100), ws: d.mons.concat(d.others).reduce((a, o) => a + o.ws, 0) / (d.mons.length + d.others.length),
        like: L.likeness(r.S.picked[0]).score, late: t20.length ? late / t20.length : 0, trashed });
    }
    return out; })()`);
  const H = Math.max(40, Math.round(N / 2)), hrows = [];
  for (const who of ["greedy", "owner"]) for (const lv of levels) {
    const a = []; for (let k = 0; k < H; k += 20) a.push(...(await human(lv, who, k, Math.min(20, H - k))).filter(Boolean));
    const m = (k) => mean(a.map((x) => x[k]));
    hrows.push([who, lv, (100 * m("s50")).toFixed(1) + "%", (100 * m("s100")).toFixed(1) + "%", m("ws").toFixed(1), m("like").toFixed(0), (100 * m("late")).toFixed(0) + "%", m("trashed").toFixed(2), m("op").toFixed(2), (100 * m("opShare")).toFixed(1) + "%", m("chances").toFixed(1), (100 * m("s2")).toFixed(0) + "%", (100 * m("eng")).toFixed(0) + "%"]);
  }
  console.log(`\nthe human seat (${H} drafts each): seat 1 a stand-in human, 7 computer seats of the level`);
  console.log(["human", "level", "top 50 to seat 1", "top 100 to seat 1", "deck win score", "likeness", "top 20 taken after pick 4", "top 50 trashed by mulligans", "OP cards to seat 1", "OP share to seat 1", "picks offered a staple you're short of", "you end with 2+ search", "you end with a draw engine"].join(" | "));
  for (const r of hrows) console.log(r.join(" | "));
  // head to head: seat 1 plays one level while the other seats play another (the level is swapped for seat 1's picks only)
  const mixed = await b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), out = [], code = { trainer:"t", gym:"g", champion:"c" };
    const as = (S, lv) => ({ ...S, base: { ...S.base, st: { ...S.base.st, level: lv } } });
    for(const table of ["trainer", "gym", "champion"]) for(const me of ["trainer", "gym", "champion"]){
      const st = L.parseSet(${JSON.stringify(SET)} + "-" + code[table]), like = [], ws = [];
      for(let k = 0; k < ${Math.max(20, Math.round(N / 4))}; k++){ const r = L.run({ seed: "mx" + k, st, pool }, S => ({ card: L.bot(as(S, me), 0) })), ids = r.S.picked[0], d = L.autoDeck(ids);
        like.push(L.likeness(ids).score); ws.push(d.mons.concat(d.others).reduce((a, o) => a + o.ws, 0) / (d.mons.length + d.others.length)); }
      out.push([me, table, like.reduce((a, b) => a + b) / like.length, ws.reduce((a, b) => a + b) / ws.length]); }
    return out; })()`);
  console.log("\nhead to head (seat 1's deck): level vs table → top-3 likeness, deck win score");
  for (const [me, table, like, ws] of mixed) console.log(`  ${me.padEnd(8)} among ${table.padEnd(8)} → likeness ${like.toFixed(0).padStart(4)}, win score ${ws.toFixed(1)}`);
  // pick timing: one Champion draft on a fresh page, every computer pick timed; then again with the CPU slowed 4×
  const time = () => b.eval(`(() => { const L = FC.ld, pool = L.poolNow(), out = {};
    for(const lv of ["t", "g", "c"]){ const st = L.parseSet(${JSON.stringify(SET)} + "-" + lv); const ms = [];
      for(let k = 0; k < 3; k++) L.run({ seed: "time" + k, st, pool }, S => { const t0 = performance.now(); const c = L.bot(S, 0); ms.push(performance.now() - t0); return { card: c }; });
      ms.sort((a, b) => a - b); out[lv] = { mean: ms.reduce((a, b) => a + b, 0) / ms.length, p95: ms[Math.floor(ms.length * .95)], max: ms[ms.length - 1] }; }
    return out; })()`);
  const fmt = (o) => Object.entries(o).map(([k, v]) => `${k}: mean ${v.mean.toFixed(2)} ms, p95 ${v.p95.toFixed(2)} ms, max ${v.max.toFixed(2)} ms`).join(" · ");
  console.log("time per pick (desktop):  " + fmt(await time()));
  await b.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  console.log("time per pick (CPU ÷4):   " + fmt(await time()));
  await b.send("Emulation.setCPUThrottlingRate", { rate: 1 });
} finally { await b.close(); server.close(); }
process.exit(0);

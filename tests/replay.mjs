// Replay + region map checks: INDEPENDENT per-section cursors (Victory Road = FC.replay, which "?at=k" sets; the Hall of
// Fame and Rise and Fall have their own), one section animating while the others stay put, the Town spotlight picked on
// the map, touch tooltips that stay, and the hand-made route map with fake drafts (index.html?fakeN=N).
//   node tests/replay.mjs [screenshot folder]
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
try {
  // 1. "?at=3" sets Victory Road's cursor only; every section has its own controls; no global banner, no bottom bar
  await b.viewport(360, 740, true);
  await b.goto(base + "#stats?at=3", 2200);
  const lbl = (id) => `(document.querySelector("#${id} [data-rp-lbl]")?.textContent || "")`;
  const ks = `({ road: FC.replay.k, rise: FC.replays.get("st-rise").k, N: FC.replay.N, playing: [...FC.replays.values()].filter(r => r.playing).map(r => r.id) })`;
  let r = await b.eval(`({ ...${ks}, ids: [...document.querySelectorAll("[data-rp-ctl]")].map(c => c.dataset.rp).join(","), hash: location.hash,
    road: ${lbl("st-road")}, banner: !!document.getElementById("replayPast"), noBar: !document.getElementById("replayBar") })`);
  const k0 = await b.eval(ks);
  ok(k0.road === 3, `?at=3 should set Victory Road's cursor (got ${k0.road})`);
  ok(k0.rise === k0.N, `?at=3 must not move Rise and Fall: ${JSON.stringify(k0)}`);
  ok(r.ids === "main,st-rise", `one set of controls per section, each its own cursor: ${r.ids}`);
  ok(!r.banner && r.noBar, "no global 'showing the past' banner and no bottom bar");
  ok(/Draft 3 of/.test(r.road), `recap line: road "${r.road}"`);
  // 2. stepping Victory Road moves only Victory Road; the URL follows it; Latest clears it
  await b.eval(`document.querySelector('#st-road [data-rp-step="1"]').click()`); await sleep(300);
  r = await b.eval(`({ ...${ks}, hash: location.hash })`);
  ok(r.road === 4 && /at=4/.test(r.hash) && r.rise === r.N, `step Victory Road: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("#st-road [data-replay-latest]").click()`); await sleep(300);
  r = await b.eval(`({ ...${ks}, hash: location.hash })`);
  ok(r.road === r.N && !/at=/.test(r.hash), `latest: ${JSON.stringify(r)}`);
  // 3. Rise and Fall's Replay plays in place (the button stays put) and animates only Rise and Fall
  await b.eval(`location.hash = "#stats/ratings"`); await sleep(900);
  await b.eval(`document.getElementById("st-rise").scrollIntoView(); window.__y = document.querySelector("#st-rise [data-replay]").getBoundingClientRect().top`); await sleep(400);
  const hofBefore = await b.eval(`document.getElementById("stHof").innerHTML.length`);
  await b.eval(`document.querySelector("#st-rise [data-replay]").click()`); await sleep(200);
  r = await b.eval(`({ ...${ks}, moved: Math.abs(document.querySelector("#st-rise [data-replay]").getBoundingClientRect().top - window.__y), lbl: ${lbl("st-rise")}, roadL: ${lbl("st-road")} })`);
  ok(r.rise === 1 && r.playing.join() === "st-rise" && r.moved < 5 && /Draft 1 of/.test(r.lbl), `Rise and Fall replay: ${JSON.stringify(r)}`);
  await sleep(1800);
  r = await b.eval(`({ ...${ks}, hofLen: document.getElementById("stHof").innerHTML.length, roadL: ${lbl("st-road")} })`);
  ok(r.rise === 2 && r.road === r.N && /latest/.test(r.roadL) && r.hofLen === hofBefore, `the others stay on the latest while Rise and Fall plays: ${JSON.stringify(r)}`);
  await b.eval(`document.querySelector("#st-rise [data-replay]").click()`); await sleep(100);
  ok(!(await b.eval(`FC.replays.get("st-rise").playing`)), "Rise and Fall pauses");
  const ms = await b.eval(`(() => { const t = performance.now(); for (let i = 2; i <= 6; i++) FC.replay.set(i); return (performance.now() - t) / 5; })()`);
  console.log(`  one replay step: ${ms.toFixed(0)} ms main thread (unthrottled)`);
  if (shots) await b.shot(join(shots, "replay-rise-360.png"), false);
  // 3b. the Hall of Fame has no replay of its own (Victory Road shows the change over time)
  await b.eval(`FC.replay.latest(); FC.replays.get("st-rise").latest()`); await sleep(300);
  ok(!(await b.eval(`!!document.querySelector("#st-hof [data-rp-ctl]") || FC.replays.has("st-hof")`)), "the Hall of Fame has no replay controls");
  // 3c. the Town spotlight: tapping a town on the map shows it in place (no navigation), highlights it, and moves no section cursor
  await b.eval(`location.hash = "#stats"`); await sleep(900);
  await b.eval(`document.querySelector('#heroArt a.rm-town[data-n="7"]').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))`); await sleep(300);
  r = await b.eval(`({ ...${ks}, h: document.getElementById("stSpotH").textContent, sel: document.querySelector("#heroArt a.st-sel")?.dataset.n, pressed: document.querySelector('#heroArt a.rm-town[data-n="7"]').getAttribute("aria-pressed"), role: document.querySelector('#heroArt a.rm-town[data-n="7"]').getAttribute("role"), screen: document.body.dataset.screen, hash: location.hash, open: document.querySelector("#heroArt .st-mopen")?.getAttribute("href") })`);
  ok(/^Town 7 · /.test(r.h) && r.sel === "7" && r.pressed === "true" && r.role === "button" && r.screen === "stats" && r.hash === "#stats", `town spotlight: ${JSON.stringify(r)}`);
  ok(/^#draft\//.test(r.open || ""), `the selected town has an "Open" link to its draft page: ${r.open}`);
  r = await b.eval(`({ ...${ks}, pod: document.querySelectorAll("#st-spot .st-lpod li").length, inBanner: !!document.querySelector("#banner #st-spot"), buttons: document.querySelectorAll("#st-spot button").length })`);
  ok(r.pod === 3 && r.inBanner && !r.buttons && r.road === r.N && r.rise === r.N && !r.playing.length, `the spotlight sits in the banner, podium only, and moves no cursor: ${JSON.stringify(r)}`);
  if (shots) await b.shot(join(shots, "spotlight-360.png"), false);
  // 4. touch tooltip on the Rise and Fall stays after the finger lifts
  await b.eval(`FC.replays.get("st-rise").latest()`); await sleep(300);
  const pt = await b.eval(`(() => { const h = document.querySelector("#stRise .hit"); h.scrollIntoView({ block: "center" }); const q = h.getBoundingClientRect(); return { x: q.left + q.width * .6, y: q.top + q.height / 2 }; })()`);
  await sleep(900);
  for (const type of ["touchStart", "touchEnd"]) await b.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: pt.x, y: pt.y }] });
  await sleep(400);
  r = await b.eval(`getComputedStyle(document.getElementById("stRiseTip")).opacity`);
  ok(+r > 0.5, `touch tooltip should stay after the tap (opacity ${r})`);
  if (shots) await b.shot(join(shots, "touch-tip-360.png"), false);
  // 5. route map at N = 1, 12, 20, 40: towns, gold latest, links, no sideways scroll
  for (const n of [1, 11, 12, 14, 20, 25, 40]) for (const [w, h, mobile] of [[360, 740, true], [1280, 900, false]]) for (const theme of ["day", "night"]) {
    await b.viewport(w, h, mobile);
    await b.goto(`${base}?fakeN=${n}#stats`, 1500);
    await b.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    r = await b.eval(`(() => { const s = document.querySelector("#heroArt svg"); const towns = s.querySelectorAll("a.rm-town[data-n]"); const tr = s.querySelector(".rm-trail");
      return { towns: towns.length, last: towns[towns.length - 1]?.getAttribute("href"), trail: tr ? tr.textContent : "", wide: document.documentElement.scrollWidth > innerWidth + 1, h: Math.round(s.getBoundingClientRect().height) }; })()`);
    const cap = 20, expect = n > cap ? cap : n;   // hand-made maps: 20 waypoints, older towns fold into the trailhead
    ok(r.towns === expect, `fakeN=${n} @${w}: ${r.towns} towns (expected ${expect})`);
    ok(!r.wide, `fakeN=${n} @${w}: sideways scroll`);
    ok((n > cap) === !!r.trail, `fakeN=${n} @${w}: trailhead ${r.trail}`);
    if (shots) await b.eval(`document.getElementById("banner").scrollIntoView()`), await b.shot(join(shots, `routemap-N${n}-${w}-${theme}.png`), false);
  }
} finally {
  if (b.errors.length) fails.push(...[...new Set(b.errors)].map((e) => "console: " + e));
  await b.close(); server.close();
}
console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : "OK: independent section replays, town spotlight, touch tooltip, route map at N = 1, 11, 12, 14, 20, 25, 40");
process.exit(fails.length ? 1 : 0);

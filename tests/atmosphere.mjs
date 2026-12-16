// Atmosphere and page chrome: the particles toggle (remembered as fc-particles, off under reduced motion), the
// collapsing top bar, the skip link, the journey land following the zones, and only the active screen in the DOM.
//   node tests/atmosphere.mjs
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { serve, browser } from "./driver.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = 10000 + Math.floor(Math.random() * 5000);
const server = await serve(root, port);
const b = await browser();
const base = `http://127.0.0.1:${port}/`;
// every goto uses a new ?v= so it is a real page load, not a same-document hash change
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [], ok = (c, msg) => { if (!c) fails.push(msg); };
try {
  await b.viewport(1280, 900, false);
  await b.goto(base + "?v=1#stats", 2000);
  await b.eval(`localStorage.removeItem("fc-particles")`);
  await b.goto(base + "?v=2#stats", 2000);
  // 1. particles: on by default, the button turns them off, and that is remembered after a reload
  let r = await b.eval(`({ pressed: document.getElementById("fxBtn").getAttribute("aria-pressed"), shown: !document.getElementById("fxBtn").hidden, running: FC.fx.running, data: document.getElementById("jParticles").dataset.running })`);
  ok(r.shown && r.pressed === "true" && r.running && r.data === "1", `particles on by default: ${JSON.stringify(r)}`);
  await b.eval(`document.getElementById("fxBtn").click()`); await sleep(200);
  r = await b.eval(`({ pressed: document.getElementById("fxBtn").getAttribute("aria-pressed"), running: FC.fx.running, saved: localStorage.getItem("fc-particles") })`);
  ok(r.pressed === "false" && !r.running && r.saved === '"off"', `toggle off: ${JSON.stringify(r)}`);
  await b.goto(base + "?v=3#drafts", 1800);
  r = await b.eval(`({ pressed: document.getElementById("fxBtn").getAttribute("aria-pressed"), running: FC.fx.running })`);
  ok(r.pressed === "false" && !r.running, `off is remembered: ${JSON.stringify(r)}`);
  await b.eval(`document.getElementById("fxBtn").click()`); await sleep(200);
  r = await b.eval(`({ running: FC.fx.running, saved: localStorage.getItem("fc-particles") })`);
  ok(r.running && r.saved === '"on"', `toggle back on: ${JSON.stringify(r)}`);
  // 2. reduced motion: no particles and no button
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await b.goto(base + "?v=4#stats", 1800);
  r = await b.eval(`({ hidden: document.getElementById("fxBtn").hidden, running: FC.fx.running })`);
  ok(r.hidden && !r.running, `reduced motion: ${JSON.stringify(r)}`);
  await b.send("Emulation.setEmulatedMedia", { features: [] });
  // 3. collapsing chrome: hides on a scroll down, comes back on a scroll up; --chrome-top follows
  await b.goto(base + "?v=5#stats", 1800);
  await b.eval(`scrollTo(0, 1200)`); await sleep(150); await b.eval(`scrollTo(0, 1600)`); await sleep(500);
  r = await b.eval(`({ hidden: document.body.classList.contains("fc-chrome-hidden"), top: getComputedStyle(document.documentElement).getPropertyValue("--chrome-top").trim(), barTop: Math.round(document.getElementById("topbar").getBoundingClientRect().bottom) })`);
  ok(!r.hidden && r.top !== "0px" && r.barTop >= -1, `scroll down keeps the bar in view (organiser): ${JSON.stringify(r)}`);
  await b.eval(`scrollTo(0, 1400)`); await sleep(500);
  r = await b.eval(`({ hidden: document.body.classList.contains("fc-chrome-hidden"), top: getComputedStyle(document.documentElement).getPropertyValue("--chrome-top").trim(), barTop: Math.round(document.getElementById("topbar").getBoundingClientRect().top) })`);
  ok(!r.hidden && r.top !== "0px" && r.barTop >= -1, `scroll up shows the bar: ${JSON.stringify(r)}`);
  // 4. skip link: first in the tab order, focuses <main> without changing the route
  r = await b.eval(`(() => { const a = document.querySelector("a.skip"); const first = document.querySelector("a[href], button"); a.click(); return { first: first === a, focus: document.activeElement.id, hash: location.hash }; })()`);
  ok(r.first && r.focus === "main" && r.hash.startsWith("#stats"), `skip link: ${JSON.stringify(r)}`);   // the Stats address follows the section in view
  // 5. journey: the land shows the zone under the middle of the screen
  await b.goto(base + "?v=6#rules", 1800);
  r = await b.eval(`FC.journey.zone`);
  ok(r === "crossroads", `rules is the crossroads (got ${r})`);
  await b.goto(base + "?v=7#drafts", 1800);
  r = await b.eval(`FC.journey.zone`);
  ok(r === "town", `drafts is a town (got ${r})`);
  // 6. only the active screen keeps its DOM (the static disclaimer stays)
  await b.goto(base + "?v=8#stats", 1500);
  for (const h of ["#cube", "#drafts", "#rules", "#stats"]) { await b.eval(`location.hash = ${JSON.stringify(h)}`); await sleep(500); }
  r = await b.eval(`[...document.querySelectorAll(".screen")].filter(s => s.hidden && s.firstElementChild && !s.hasAttribute("data-static")).map(s => s.id)`);
  ok(r.length === 0, `hidden screens should be empty: ${r.join(", ")}`);
  r = await b.eval(`document.querySelectorAll("*").length`);
  console.log(`  elements on #stats: ${r}`);
  r = await b.eval(`!!document.querySelector("#screen-disclaimer #disclaimer")`);
  ok(r, "the static disclaimer stays in the page");
  // 7. footer: one Disclaimer link, no public Record link, harbour drawn
  r = await b.eval(`({ disc: document.querySelectorAll('footer a[href="#disclaimer"]').length, rec: document.querySelectorAll('footer a[href="#record"]').length, harbour: !!document.querySelector("#harbour svg") })`);
  ok(r.disc === 1 && r.rec === 0 && r.harbour, `footer: ${JSON.stringify(r)}`);
  // 8. short page: the footer reaches the bottom of the window (no empty band)
  await b.goto(base + "?v=9#disclaimer", 1500);
  await b.viewport(1280, 2400, false); await sleep(400);
  r = await b.eval(`Math.round(innerHeight - document.querySelector("footer.site").getBoundingClientRect().bottom)`);
  ok(Math.abs(r) <= 2, `footer should end at the bottom of a short page (gap ${r}px)`);
} finally {
  // (a page load cut short by the next one can abort the icon request; that is the test, not the app)
  const errs = b.errors.filter((e) => !/ERR_FAILED .*icons\//.test(e));
  if (errs.length) fails.push(...[...new Set(errs)].map((e) => "console: " + e));
  await b.close(); server.close();
}
console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : "OK: particles toggle, reduced motion, top bar stays in view, skip link, journey zones, active screen only, footer");
process.exit(fails.length ? 1 : 0);

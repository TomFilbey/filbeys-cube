// Google Sheet connector tests: the real google-sheet/Code.gs runs inside Node's vm against a fake
// SpreadsheetApp / PropertiesService / ContentService / LockService / Utilities, so the sheet logic is
// tested without Google. Then (unless --no-browser) the page itself is driven in headless Edge against
// that same fake, served as a local "web app": loading from the sheet, the offline copy, and saving a
// recorded draft with the passphrase.
//   node tests/sheet.mjs [--no-browser]
import vm from "node:vm";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, dirname, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CODE = readFileSync(resolve(root, "google-sheet/Code.gs"), "utf8");
const REPO_EVENTS = JSON.parse(readFileSync(resolve(root, "data/events.json"), "utf8")).events;
const PASS = "test-only-not-a-real-passphrase";

// ---------------------------------------------------------------- fake Apps Script
function fakeSheet(name) {
  const sh = { name, values: [], frozen: 0 };
  sh.getDataRange = () => ({ getValues: () => sh.values.map((r) => r.slice()) });
  sh.clearContents = () => { sh.values = []; };
  sh.getRange = (r, c, nr, nc) => ({
    setValues(v) {
      for (let i = 0; i < nr; i++) { sh.values[r - 1 + i] ??= []; for (let j = 0; j < nc; j++) sh.values[r - 1 + i][c - 1 + j] = v[i][j]; }
      // pad ragged rows the way a real grid would read back
      const w = Math.max(...sh.values.map((x) => x.length));
      sh.values = sh.values.map((x) => { const y = x.slice(); while (y.length < w) y.push(""); return y.map((v) => v ?? ""); });
      return this;
    },
    setFontWeight() { return this; },
  });
  sh.setFrozenRows = (n) => { sh.frozen = n; };
  return sh;
}
// apply what Google Sheets does to a typed value: a leading apostrophe means "text", and the cell shows
// the text without it; numbers and booleans stay as they are
const stored = (v) => (typeof v === "string" && v.startsWith("'") ? v.slice(1) : v);
function makeEnv(props = {}) {
  const tabs = new Map();
  const ss = { getSheetByName: (n) => tabs.get(n) || null, insertSheet: (n) => { const s = fakeSheet(n); tabs.set(n, s); return s; } };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() { for (const s of tabs.values()) s.values = s.values.map((r) => r.map(stored)); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s) => ({ body: s, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      DigestAlgorithm: { MD5: "md5" },
      computeDigest: (alg, s) => [...createHash(alg).update(s, "utf8").digest()].map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b + 256) % 256)).toString("base64"),
      formatDate: (d) => d.toISOString().slice(0, 10),
    },
    Session: { getScriptTimeZone: () => "UTC" },
    Date,
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx, { filename: "Code.gs" });
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } }).body);
  return { ctx, tabs, post, props };
}

// ---------------------------------------------------------------- tiny test runner
const fails = []; let passed = 0;
function t(name, fn) { try { fn(); passed++; } catch (e) { fails.push(`${name}: ${e.message}`); } }
async function ta(name, fn) { try { await fn(); passed++; } catch (e) { fails.push(`${name}: ${e.message}`); } }
const eq = (a, b, msg = "") => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${msg} expected ${y.slice(0, 300)} got ${x.slice(0, 300)}`); };
const ok = (v, msg) => { if (!v) throw new Error(msg || "expected true"); };

// what the sheet keeps of an event (the page merges the repo-only fields back in)
const KEEP_S = ["place", "player", "wins", "losses", "ties", "dropped", "recordEstimated", "deck", "types", "cards", "trophy", "photoFile", "basicEnergy"];
function sheetShape(ev) {
  const o = { id: ev.id || ev.date, date: ev.date };
  for (const k of ["packs", "packSize", "deckSize", "rounds", "post", "note"]) if (ev[k] != null && ev[k] !== "") o[k] = ev[k];
  o.standings = ev.standings.slice().sort((a, b) => a.place - b.place).map((s) => {
    const r = {};
    for (const k of KEEP_S) {
      if (k === "types" || k === "cards") { r[k] = s[k] || []; continue; }
      if (k === "deck") { r.deck = s.deck || ""; continue; }
      if (s[k] == null || s[k] === false || s[k] === "") continue;
      r[k] = s[k];
    }
    if (r.wins != null) r.ties = r.ties || 0;
    return r;
  });
  return o;
}
const canon = (evs) => evs.map((e) => { const o = sheetShape(e); o.standings = o.standings.map((s) => Object.fromEntries(Object.entries(s).sort())); return Object.fromEntries(Object.entries(o).sort()); });

// ---------------------------------------------------------------- Code.gs tests
t("doGet says hello", () => { const { ctx } = makeEnv({ PASSPHRASE: PASS }); ok(JSON.parse(ctx.doGet().body).ok); });
t("setup: no passphrase configured", () => { const { post } = makeEnv({}); eq(post({ action: "read" }).error, "setup"); });
t("bad-request: not JSON", () => { const { post } = makeEnv({ PASSPHRASE: PASS }); eq(post("{nope").error, "bad-request"); });
t("bad-request: unknown action", () => { const { post } = makeEnv({ PASSPHRASE: PASS }); eq(post({ action: "delete", key: PASS }).error, "bad-request"); });
t("read: empty sheet", () => { const { post } = makeEnv({ PASSPHRASE: PASS }); const r = post({ action: "read" }); ok(r.ok); eq(r.events, []); ok(r.version, "has a version"); });
t("check: passphrase right and wrong", () => {
  const { post } = makeEnv({ PASSPHRASE: PASS });
  ok(post({ action: "check", key: PASS }).ok); eq(post({ action: "check", key: "nope" }).error, "passphrase"); eq(post({ action: "check" }).error, "passphrase");
});
t("PRIVATE_READS needs the passphrase to read", () => {
  const { post } = makeEnv({ PASSPHRASE: PASS, PRIVATE_READS: "TRUE" });
  eq(post({ action: "read" }).error, "passphrase"); ok(post({ action: "read", key: PASS }).ok);
});

t("write: every repo draft round-trips", () => {
  const { post, tabs } = makeEnv({ PASSPHRASE: PASS });
  const v0 = post({ action: "read" }).version;
  const w = post({ action: "write", key: PASS, events: REPO_EVENTS, baseVersion: v0 });
  ok(w.ok, w.message); eq(w.events, REPO_EVENTS.length);
  const r = post({ action: "read" });
  eq(r.warnings, [], "no warnings");
  eq(canon(r.events), canon(REPO_EVENTS));
  eq(r.version, w.version, "version after write = version read");
  ok(tabs.get("Results").values[0].includes("Cards"), "Results has a Cards column");
  const cell = tabs.get("Results").values.slice(1).map((x) => x[10]).find((c) => /~l/.test(c));
  ok(cell && /^[a-z0-9-]+(×\d+)?(~[ml])?(\|[a-z0-9-]+(×\d+)?(~[ml])?)*$/.test(cell), "cards cell uses id×count~conf joined by |");
});
t("write: wrong passphrase is refused and nothing changes", () => {
  const { post } = makeEnv({ PASSPHRASE: PASS });
  const v0 = post({ action: "read" }).version;
  eq(post({ action: "write", key: "guess", events: REPO_EVENTS, baseVersion: v0 }).error, "passphrase");
  eq(post({ action: "read" }).events, []);
});
t("conflict: stale baseVersion is refused; force overwrites", () => {
  const { post } = makeEnv({ PASSPHRASE: PASS });
  const v0 = post({ action: "read" }).version;
  ok(post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 3), baseVersion: v0 }).ok);
  const c = post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 2), baseVersion: v0 });
  eq(c.error, "conflict"); ok(c.version && c.version !== v0, "conflict reports the sheet's version");
  eq(post({ action: "read" }).events.length, 3, "sheet unchanged after a conflict");
  ok(post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 2), baseVersion: v0, force: true }).ok);
  eq(post({ action: "read" }).events.length, 2);
});
t("conflict: a hand edit changes the version", () => {
  const { post, tabs } = makeEnv({ PASSPHRASE: PASS });
  const w = post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 2), baseVersion: post({ action: "read" }).version });
  const res = tabs.get("Results").values; const deckCol = res[0].indexOf("Deck"); res[1][deckCol] = "Renamed by hand";
  const r = post({ action: "read" }); ok(r.version !== w.version, "version changed"); eq(r.events[0].standings[0].deck, "Renamed by hand");
  eq(post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 2), baseVersion: w.version }).error, "conflict");
});
const one = () => JSON.parse(JSON.stringify(REPO_EVENTS[1]));
const invalid = (name, mut) => t(`invalid: ${name}`, () => {
  const { post } = makeEnv({ PASSPHRASE: PASS }); const ev = one(); mut(ev);
  const r = post({ action: "write", key: PASS, events: [ev], baseVersion: post({ action: "read" }).version });
  eq(r.error, "invalid", r.message); ok(r.message, "has a message"); eq(post({ action: "read" }).events, [], "nothing written");
});
invalid("not a list", (ev) => { for (const k in ev) delete ev[k]; ev.date = "2024-13"; });
invalid("tied places", (ev) => { ev.standings[1].place = 1; });
invalid("place out of range", (ev) => { ev.standings[0].place = 99; });
invalid("one player", (ev) => { ev.standings = ev.standings.slice(0, 1); });
invalid("same player twice", (ev) => { ev.standings[1].player = ev.standings[0].player; });
invalid("record as text", (ev) => { ev.standings[0].wins = "3"; });
invalid("unknown type", (ev) => { ev.standings[0].types = ["shadow"]; });
invalid("bad card id", (ev) => { ev.standings[0].cards = [{ id: "Nest Ball!" }]; });
invalid("bad confidence", (ev) => { ev.standings[0].cards = [{ id: "nest-ball", c: "x" }]; });
invalid("unknown trophy", (ev) => { ev.standings[0].trophy = "4th"; });
invalid("photo outside photos/", (ev) => { ev.standings[0].photoFile = "../secret.txt"; });
invalid("post not a link", (ev) => { ev.post = "javascript:alert(1)"; });
invalid("id not a date", (ev) => { ev.id = "x"; });
t("invalid: same draft twice", () => {
  const { post } = makeEnv({ PASSPHRASE: PASS });
  eq(post({ action: "write", key: PASS, events: [one(), one()], baseVersion: post({ action: "read" }).version }).error, "invalid");
});

t("columns are found by header (moved, renamed loosely, Date cells)", () => {
  const { post, tabs } = makeEnv({ PASSPHRASE: PASS });
  ok(post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 2), baseVersion: post({ action: "read" }).version }).ok);
  const before = post({ action: "read" }).events;
  for (const name of ["Drafts", "Results"]) {
    const sh = tabs.get(name); const n = sh.values[0].length; const order = [...Array(n).keys()].reverse();
    sh.values = sh.values.map((r) => order.map((i) => r[i]));
  }
  const d = tabs.get("Drafts").values; d[0] = d[0].map((h) => (h === "Pack size" ? "packSize" : h === "ID" ? "id" : h));
  d[1][d[0].indexOf("Date")] = new Date(REPO_EVENTS[0].date + "T00:00:00Z");
  eq(post({ action: "read" }).events, before);
});
t("read: messy hand-entered rows give warnings, not errors", () => {
  const { post, tabs, ctx } = makeEnv({ PASSPHRASE: PASS });
  post({ action: "read" });   // creates the tabs
  ctx.putTab_("Drafts", ["ID", "Date"], [["2025-01-05", "2025-01-05"], ["", ""]]);
  ctx.putTab_("Results", ["Draft ID", "Place", "Player", "Wins", "Losses", "Types", "Cards", "Dropped", "Trophy"], [
    ["2025-01-05", 2, "Ann B.", 1, 2, "Water, Dark", "nest-ball|zoroark×2~l|??bad", "yes", "2nd"],
    ["2025-01-05", 2, "Cal D.", "", "", "steel, shadow", "", "", ""],
    ["2025-02-02", 1, "Ann B.", 3, 0, "", "", "", ""],
    ["2025-02-02", 2, "", 0, 3, "", "", "", ""],
    ["2025-02-02", 3, "Cal D.", 0, 3, "", "", "", ""],
  ]);
  tabs.get("Drafts").values = tabs.get("Drafts").values.map((r) => r.map(stored));
  const r = post({ action: "read" });
  ok(r.ok); eq(r.events.length, 2);
  const a = r.events[0].standings.find((s) => s.player === "Ann B.");
  eq(a.types, ["water", "darkness"]); eq(a.cards, [{ id: "nest-ball" }, { id: "zoroark", n: 2, c: "l" }]); eq(a.dropped, true); eq(a.trophy, "2nd");
  eq(r.events[0].standings.map((s) => s.place), [1, 2], "tied places renumbered");
  const c = r.events[0].standings.find((s) => s.player === "Cal D.");
  eq(c.types, ["metal"]); ok(c.wins === undefined, "blank record stays blank");
  ok(r.warnings.some((w) => /shadow/.test(w)) && r.warnings.some((w) => /\?\?bad/.test(w)) && r.warnings.some((w) => /no player name/.test(w))
    && r.warnings.some((w) => /isn't on the Drafts tab/.test(w)) && r.warnings.some((w) => /no ties/.test(w)), "warnings: " + r.warnings.join(" / "));
});
t("repo never holds a passphrase", () => {
  const cfg = JSON.parse(readFileSync(resolve(root, "data/sheet.json"), "utf8"));
  eq(Object.keys(cfg), ["url"]);
  ok(!/PASSPHRASE\s*[:=]\s*["'][^"']+["']/.test(CODE), "Code.gs has no hard-coded passphrase");
});

// ---------------------------------------------------------------- the page against the fake sheet
if (!process.argv.includes("--no-browser")) {
  const { browser } = await import("./driver.mjs");
  const env = makeEnv({ PASSPHRASE: PASS });
  let down = false, writes = 0;
  const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".webmanifest": "application/manifest+json" };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/exec") {
      if (down) { req.socket.destroy(); return; }
      let body = ""; for await (const ch of req) body += ch;
      if (req.method !== "POST") { res.writeHead(200, { "Content-Type": "application/json" }); res.end(env.ctx.doGet().body); return; }
      const out = env.ctx.doPost({ postData: { contents: body } }).body;
      if (/"action":"write"/.test(body)) writes++;
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }); res.end(out); return;
    }
    let path = decodeURIComponent(url.pathname); if (path.endsWith("/")) path += "index.html";
    const file = resolve(root, "." + path);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
    try { const b = await readFile(file); res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" }); res.end(b); }
    catch { res.writeHead(404); res.end(); }
  });
  const port = 10000 + Math.floor(Math.random() * 5000);
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const base = `http://127.0.0.1:${port}/`, sheetUrl = base + "exec";
  // seed the sheet with the repo drafts, minus the last one
  env.post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, -1), baseVersion: env.post({ action: "read" }).version });
  const b = await browser();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = async (expr, ms = 8000) => { for (let i = 0; i < ms / 100; i++) { if (await b.eval(expr).catch(() => false)) return true; await sleep(100); } throw new Error("timed out waiting for " + expr); };
  try {
    await b.viewport(360, 740, true);
    await b.goto(base + "#record", 800);
    await b.eval(`localStorage.setItem("fc-sheet", ${JSON.stringify(JSON.stringify({ url: sheetUrl }))}); location.reload()`);
    await wait(`window.FC && FC.DATA.source === "sheet"`);
    await ta("page: loads results from the sheet", async () => { eq(await b.eval(`FC.EVENTS.length`), REPO_EVENTS.length - 1); });
    await ta("page: sheet results keep the repo's photos and energy", async () => {
      ok(await b.eval(`FC.EVENTS[1].standings.every(s => s.photoFile) && FC.EVENTS.some(e => e.standings.some(s => s.basicEnergy))`));
    });
    down = true;
    await b.eval(`location.reload()`);
    await wait(`window.FC && FC.DATA.source === "offline"`);
    await ta("page: offline uses the last sheet read with a 📴 banner", async () => { ok(await b.eval(`/📴/.test(document.getElementById("dataNotice").textContent)`)); eq(await b.eval(`FC.EVENTS.length`), REPO_EVENTS.length - 1); });
    down = false;
    await b.eval(`location.hash = "#record"; location.reload()`);
    await wait(`window.FC && FC.DATA.source === "sheet" && document.querySelector("#screen-record form")`);
    // fill the form: date, two known players, then Check → Save → passphrase
    // record the held-back last draft's date with players the sheet already knows
    const last = { date: REPO_EVENTS[REPO_EVENTS.length - 1].date, standings: REPO_EVENTS[REPO_EVENTS.length - 2].standings };
    await b.eval(`(() => { const f = document.querySelector("#screen-record form"); const d = f.querySelector('[name="date"]'); d.value = ${JSON.stringify(last.date)}; d.dispatchEvent(new Event("input", { bubbles:true })); d.dispatchEvent(new Event("change", { bubbles:true })); })()`);
    for (const s of last.standings.slice(0, 3)) await b.eval(`[...document.querySelectorAll("#screen-record [data-known]")].find(x => x.dataset.known === ${JSON.stringify(s.player)}).click()`);
    await b.eval(`(() => { const r = document.querySelectorAll("#screen-record .rc-row"); const n = r[0].querySelector('[name="deck"]'); n.value = "Test Deck"; n.dispatchEvent(new Event("input", { bubbles:true })); })()`);
    await b.eval(`document.querySelector("#screen-record [data-check]").click()`);
    await wait(`!document.getElementById("sheetBack").hidden && document.querySelector("#sheet [data-confirm]")`);
    await ta("page: the check sheet lists every player", async () => { eq(await b.eval(`document.querySelectorAll("#sheet .rc-ck-row").length`), 3); });
    await b.eval(`document.querySelector("#sheet [data-confirm]").click()`);
    await wait(`document.querySelector(".rc-pass input")`);
    // a wrong passphrase first: kept in this browser, honestly
    await b.eval(`(() => { const i = document.querySelector(".rc-pass input"); i.value = "wrong"; document.querySelector(".rc-pass form").requestSubmit(); })()`);
    await wait(`window.FC && FC.DATA.source === "sheet" && /in this browser only/i.test(document.getElementById("dataNotice").textContent)`);
    await ta("page: a wrong passphrase keeps the draft in this browser only", async () => {
      eq(writes, 1); eq(env.post({ action: "read" }).events.length, REPO_EVENTS.length - 1);
      eq(await b.eval(`FC.EVENTS.length`), REPO_EVENTS.length, "the draft still shows from the working copy");
    });
    // save from the banner with the right passphrase
    await b.eval(`document.querySelector("#dataNotice [data-rc-save]").click()`);
    await wait(`document.querySelector(".rc-pass input")`);
    await b.eval(`(() => { const i = document.querySelector(".rc-pass input"); i.value = ${JSON.stringify(PASS)}; document.querySelector(".rc-pass form").requestSubmit(); })()`);
    await wait(`window.FC && FC.DATA.source === "sheet" && FC.EVENTS.length === ${REPO_EVENTS.length} && !/in this browser only/i.test(document.getElementById("dataNotice").textContent)`);
    await ta("page: saving with the passphrase writes the sheet", async () => {
      const r = env.post({ action: "read" }); eq(r.events.length, REPO_EVENTS.length);
      const ev = r.events.find((e) => e.date === last.date); eq(ev.standings.map((s) => s.player), last.standings.slice(0, 3).map((s) => s.player)); eq(ev.standings[0].deck, "Test Deck");
      ok(await b.eval(`localStorage.getItem("fc-working-copy") === null`), "working copy cleared");
    });
    // conflict: someone else saves meanwhile, then this browser saves an edit
    env.post({ action: "write", key: PASS, events: REPO_EVENTS.slice(0, 4), baseVersion: env.post({ action: "read" }).version });
    await b.eval(`location.hash = "#record"`); await sleep(300);
    await b.eval(`(() => { const f = document.querySelector("#screen-record form"); const d = f.querySelector('[name="date"]'); d.value = "2025-03-01"; d.dispatchEvent(new Event("input", { bubbles:true })); d.dispatchEvent(new Event("change", { bubbles:true })); })()`);
    for (const s of last.standings.slice(3, 5)) await b.eval(`[...document.querySelectorAll("#screen-record [data-known]")].find(x => x.dataset.known === ${JSON.stringify(s.player)}).click()`);
    await b.eval(`document.querySelector("#screen-record [data-check]").click()`);
    await wait(`document.querySelector("#sheet [data-confirm]")`);
    await b.eval(`document.querySelector("#sheet [data-confirm]").click()`);
    await wait(`window.FC && /sheet changed/i.test(document.getElementById("dataNotice").textContent)`);
    await ta("page: a conflict shows the banner and keeps the draft", async () => {
      eq(env.post({ action: "read" }).events.length, 4, "sheet untouched");
      ok(await b.eval(`!!document.querySelector("#dataNotice [data-rc-force]") && !!document.querySelector("#dataNotice [data-rc-drop]")`));
    });
    await b.eval(`window.confirm = () => true; document.querySelector("#dataNotice [data-rc-force]").click()`);
    await wait(`window.FC && FC.DATA.source === "sheet" && !/sheet changed/i.test(document.getElementById("dataNotice").textContent)`);
    await ta("page: 'overwrite the sheet with mine' adds this browser's draft to the sheet's latest version", async () => {
      const r = env.post({ action: "read" }); ok(r.events.some((e) => e.date === "2025-03-01"), "new draft saved"); eq(r.events.length, 5, "the other person's 4 drafts + mine");
    });
  } catch (e) { fails.push("page flow stopped: " + e.message); }
  finally { fails.push(...[...new Set(b.errors)].filter((e) => !/ERR_EMPTY_RESPONSE \S+\/exec/.test(e)).map((e) => "console: " + e)); await b.close(); server.close(); }   // the "offline" step drops the connection on purpose
}

console.log(fails.length ? fails.map((f) => "FAIL " + f).join("\n") : `OK: ${passed} sheet tests`);
process.exit(fails.length ? 1 : 0);

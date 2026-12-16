// Tiny headless-Edge driver over the DevTools protocol (Node's built-in WebSocket; no Playwright).
// Each run gets its own temporary profile and a debug port picked from 10000–15000, so parallel runs
// don't collide. Used by tests/*.mjs.
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";

const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".webmanifest": "application/manifest+json" };

export function serve(root0, port) {
  const root = resolve(root0);
  const server = createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = resolve(root, "." + path);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
    try { const body = await readFile(file); res.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" }); res.end(body); }
    catch { res.writeHead(404); res.end("Not found"); }
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r(server)));
}

export async function browser() {
  if (!EDGE) throw new Error("Microsoft Edge wasn't found.");
  const port = 10000 + Math.floor(Math.random() * 5000);
  const profile = mkdtempSync(join(tmpdir(), "fc-test-"));
  const proc = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
  if (!target) { proc.kill(); throw new Error("Edge didn't start."); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0; const waiting = new Map(); const listeners = [];
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else if (m.method) listeners.forEach((f) => f(m)); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const errors = [];
  listeners.push((m) => {
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    // a card scan whose load was cancelled (the screen redrew or the route changed) isn't an error; a missing one (404) still is
    const cancelledScan = /\/img\/cards\//.test(m.params?.entry?.url || "") && /net::ERR_(FAILED|ABORTED)/.test(m.params?.entry?.text || "");
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && !cancelledScan && !/favicon|pkmncards|wp\.com/.test(m.params.entry.url || "")) errors.push(`${m.params.entry.text} ${m.params.entry.url || ""}`);
  });
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  const api = {
    errors, send,
    async viewport(width, height, mobile = false) { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile }); await send("Emulation.setTouchEmulationEnabled", { enabled: mobile }); },
    async goto(url, wait = 1500) { await send("Page.navigate", { url }); await sleep(wait); },
    async eval(expr) { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || "eval failed"); return r.result.result.value; },
    async shot(file, full = true) {
      let clip;
      if (full) { const m = await send("Page.getLayoutMetrics"); const s = m.result.cssContentSize || m.result.contentSize; clip = { x: 0, y: 0, width: s.width, height: Math.min(s.height, 12000), scale: 1 }; }
      const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip, captureBeyondViewport: true } : {}) });
      writeFileSync(file, Buffer.from(r.result.data, "base64"));
    },
    async close() { try { await send("Browser.close"); } catch {} ws.close(); proc.kill(); },
  };
  return api;
}

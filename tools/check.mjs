// Checks the data and the app before a commit. No installs needed, just Node 22+.
//   node tools/check.mjs
// Exit code 1 if there is a PROBLEM (blocks the commit); warnings are printed but don't fail.
//
//   1. data/*.json are valid and follow the README data model (events, standings, cards, trophies)
//   2. every inline script compiles, wrapped so a top-level name declared twice (e.g. after merging two
//      branches) is an error, as it is in the real page
//   3. the Google Sheet config holds only a url (never a passphrase), and Code.gs compiles
//   4. manifest, icons, and every file the service worker precaches exist
//   5. shared-domain safety: no localStorage.clear(), storage keys start with "fc-", and the service
//      worker only deletes its own "fc-" caches

import vm from "node:vm";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const problems = [], warnings = [];

// ---- 1. data -------------------------------------------------------------------
let cube, events, trophies;
try { cube = json("data/cube.json"); } catch (e) { problems.push(`data/cube.json: ${e.message}`); }
try { events = json("data/events.json").events; } catch (e) { problems.push(`data/events.json: ${e.message}`); }
try { trophies = json("data/trophies.json"); } catch (e) { problems.push(`data/trophies.json: ${e.message}`); }
const CATS = new Set(["pokemon", "supporter", "item", "stadium", "tool", "special-energy", "ace-spec"]);
const TYPES = new Set(["grass", "fire", "water", "lightning", "psychic", "fighting", "darkness", "metal", "colorless", "dragon", "fairy"]);
const cardIds = new Set();
if (cube) {
  for (const c of cube.cards || []) {
    if (!c.id || !c.name) problems.push(`cube card without id/name: ${JSON.stringify(c).slice(0, 80)}`);
    if (cardIds.has(c.id)) problems.push(`cube card id "${c.id}" is used twice.`);
    cardIds.add(c.id);
    if (!CATS.has(c.category)) problems.push(`card ${c.id}: unknown category "${c.category}".`);
    if (c.category === "pokemon" && c.type && !TYPES.has(c.type)) problems.push(`card ${c.id}: unknown type "${c.type}".`);
  }
  for (const c of cube.retired || []) {
    if (cardIds.has(c.id)) problems.push(`retired card id "${c.id}" clashes with another card.`);
    cardIds.add(c.id);
  }
  (cube.changes || []).forEach((ch) => { if (!Number.isInteger(ch.afterEvent)) warnings.push(`change "${ch.title}" has no afterEvent, so it is ignored when rebuilding past pools.`); });
  if (!Array.isArray(cube.ban) || !Array.isArray(cube.watch)) problems.push("data/cube.json needs ban[] and watch[].");
}
if (trophies) for (const t of trophies.cards || []) cardIds.add(t.id);
let nStandings = 0, nCards = 0;
if (events) {
  const dates = new Set();
  events.forEach((e, i) => {
    const at = `event ${i + 1} (${e.date})`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || "")) problems.push(`${at}: date must be YYYY-MM-DD.`);
    if (dates.has(e.date)) problems.push(`${at}: two drafts on the same date.`);
    dates.add(e.date);
    const st = e.standings || [];
    if (st.length < 2) problems.push(`${at}: needs at least 2 players.`);
    const places = st.map((s) => s.place).sort((a, b) => a - b);
    places.forEach((p, k) => { if (p !== k + 1) problems.push(`${at}: places must be 1…${st.length} with no gaps or ties (got ${places.join(",")}).`); });
    const names = new Set();
    st.forEach((s) => {
      nStandings++;
      if (!s.player) problems.push(`${at}: a standing has no player.`);
      if (names.has(s.player)) problems.push(`${at}: ${s.player} appears twice.`);
      names.add(s.player);
      if (/\s\S+\s/.test(s.player || "") || / [A-Z][a-z]+$/.test(s.player || "")) warnings.push(`${at}: "${s.player}" looks like a full name; public data uses first name + last initial.`);
      if (s.wins != null && (!Number.isInteger(s.wins) || !Number.isInteger(s.losses))) problems.push(`${at}: ${s.player}'s record must be whole numbers.`);
      (s.types || []).forEach((t) => { if (!TYPES.has(t)) problems.push(`${at}: ${s.player} has unknown type "${t}".`); });
      (s.cards || []).forEach((c) => { nCards++; if (!cardIds.has(c.id)) problems.push(`${at}: ${s.player}'s deck has unknown card id "${c.id}".`); });
      if (s.photoFile && !existsSync(resolve(root, s.photoFile))) warnings.push(`${at}: photo ${s.photoFile} is missing.`);
    });
  });
}
const lists = existsSync(resolve(root, "data/decklists")) ? readdirSync(resolve(root, "data/decklists")).filter((f) => f.endsWith(".json")) : [];
lists.forEach((f) => { try { json("data/decklists/" + f); } catch (e) { problems.push(`data/decklists/${f}: ${e.message}`); } });
// printed card text (built by tools/fetch_card_text.py). Missing text is only a warning.
let cardtextNote = "";
if (existsSync(resolve(root, "data/cardtext.json"))) {
  try {
    const ct = json("data/cardtext.json").cards || {};
    for (const [id, r] of Object.entries(ct)) if (!cardIds.has(id)) warnings.push(`data/cardtext.json has text for unknown card id "${id}".`); else if (!r || !r.name) problems.push(`data/cardtext.json: entry "${id}" has no name.`);
    const missing = (cube?.cards || []).filter((c) => !ct[c.id]).map((c) => c.id);
    const partial = (cube?.cards || []).filter((c) => ct[c.id]?.status === "partial").map((c) => c.id);
    if (missing.length) warnings.push(`${missing.length} current card(s) have no printed text in data/cardtext.json: ${missing.join(", ")}`);
    if (partial.length) warnings.push(`${partial.length} current card(s) have only partial printed text: ${partial.join(", ")}`);
    cardtextNote = `, card text for ${Object.keys(ct).length} cards`;
  } catch (e) { problems.push(`data/cardtext.json: ${e.message}`); }
}

// ---- 2. scripts compile ----------------------------------------------------------
const html = read("index.html");
const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
const scripts = [...withoutComments.matchAll(/<script(?![^>]*type="application\/json")([^>]*)>([\s\S]*?)<\/script>/g)].map((x) => ({ module: /type="module"/.test(x[1]), src: x[2] }));
scripts.forEach(({ module, src }, i) => {
  // modules may use top-level await; the inner block makes declarations block-scoped as at a module's top
  // level, so a name declared twice is caught here too
  const code = module ? `(async () => { "use strict"; {\n${src}\n} })` : src;
  try { new vm.Script(code, { filename: `inline-script-${i + 1}.js` }); }
  catch (e) { problems.push(`Inline script ${i + 1} doesn't compile: ${e.message}`); }
});
const sw = read("sw.js");
try { new vm.Script(sw, { filename: "sw.js" }); } catch (e) { problems.push(`sw.js doesn't compile: ${e.message}`); }
// screen regions must not be left unclosed after a merge
for (const r of ["STATS", "DRAFTS", "CUBE", "PACKS", "LIVE DRAFT", "RECORD", "CINEMATICS"])
  if (!html.includes(`/* ===== /${r} ===== */`)) problems.push(`index.html: the end marker for the ${r} region is missing.`);

// ---- 3. Google Sheet pieces -------------------------------------------------------
try {
  const cfg = json("data/sheet.json");
  if (typeof cfg.url !== "string") problems.push('data/sheet.json needs a "url" (use "" for no sheet).');
  else if (cfg.url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(cfg.url)) problems.push("data/sheet.json: the url should look like https://script.google.com/macros/s/…/exec");
  if (Object.keys(cfg).some((k) => k !== "url")) problems.push('data/sheet.json may only contain "url" (never a passphrase: the repo is public).');
} catch (e) { problems.push(`data/sheet.json is missing or not valid JSON: ${e.message}`); }
if (existsSync(resolve(root, "google-sheet", "Code.gs"))) {
  try { new vm.Script(read("google-sheet/Code.gs"), { filename: "Code.gs" }); } catch (e) { problems.push(`google-sheet/Code.gs doesn't compile: ${e.message}`); }
}

// ---- 4. manifest, icons, precache ---------------------------------------------------
try {
  const m = json("manifest.webmanifest");
  for (const k of ["name", "short_name", "start_url", "scope", "display", "icons"]) if (!m[k]) problems.push(`manifest.webmanifest: missing "${k}".`);
  (m.icons || []).forEach((ic) => { if (!existsSync(resolve(root, ic.src))) problems.push(`manifest.webmanifest: icon ${ic.src} doesn't exist.`); });
} catch (e) { problems.push(`manifest.webmanifest is not valid JSON: ${e.message}`); }
const core = [...sw.matchAll(/^\s*"([^"]+)",?\s*$/gm)].map((x) => x[1]).filter((p) => p !== "./");
core.forEach((p) => { if (!existsSync(resolve(root, p))) problems.push(`sw.js precaches ${p}, which doesn't exist.`); });

// ---- 5. shared-domain safety -------------------------------------------------------
const code = withoutComments.replace(/\/\*[\s\S]*?\*\//g, "") + "\n" + sw.replace(/\/\/.*$/gm, "");
if (/localStorage\.clear\s*\(/.test(code)) problems.push("localStorage.clear() would wipe the other apps on this domain. Remove keys one by one.");
for (const m of code.matchAll(/(?:local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*([^,)]+)/g)) {
  const arg = m[1].trim();
  if (!/^["'`]fc-/.test(arg)) problems.push(`Storage key ${arg} doesn't start with "fc-". Use the store helper.`);
}
if (!/k\.startsWith\(PREFIX\)/.test(sw) || !/const PREFIX = "fc-"/.test(sw)) problems.push('sw.js must only delete caches that start with "fc-".');
if (!/serviceWorker\.register\("sw\.js"/.test(html)) problems.push('index.html should register the service worker with the relative path "sw.js".');

// ---- report -------------------------------------------------------------------------
console.log(`Checked the data and the app files`);
console.log(`  ${events?.length ?? 0} drafts, ${nStandings} standings, ${nCards} deck-list entries, ${cardIds.size} card ids, ${lists.length} deck-list files, ${scripts.length} inline scripts${cardtextNote}`);
warnings.forEach((w) => console.log(`  warning: ${w}`));
if (problems.length) { problems.forEach((p) => console.log(`  PROBLEM: ${p}`)); process.exit(1); }
console.log("  OK");

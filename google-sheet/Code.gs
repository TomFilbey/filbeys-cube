/**
 * Filbey's Cube · Google Sheet connector (results store for the website)
 *
 * SETUP (once, by the organiser)
 *   1. Make a new Google Sheet (it stays private; nobody needs access to it but you).
 *   2. Extensions → Apps Script. Delete what's there, paste this whole file, and save.
 *   3. Project Settings (the gear) → Script properties → Add script property:
 *        PASSPHRASE     the group's passphrase for saving. Pick something long. Share it in person or in
 *                       the group chat, NEVER in the repo, data/sheet.json, a GitHub issue or a commit.
 *        PRIVATE_READS  optional: "true" makes reading need the passphrase too (the site is public anyway,
 *                       so the default is open reads).
 *   4. Deploy → New deployment → type "Web app". Execute as: Me. Who has access: Anyone. Deploy, allow the
 *      permissions it asks for, and copy the web app link (https://script.google.com/macros/s/…/exec).
 *   5. Put that link in data/sheet.json as {"url": "https://script.google.com/macros/s/…/exec"} and commit it.
 *      The link is not a secret: without the passphrase it can only read.
 *   6. The first save from the website copies every draft into the sheet (the tabs are created for you).
 *   After editing this file later: Deploy → Manage deployments → ✏ → Version: New version → Deploy
 *   (the link stays the same).
 *
 * TABS (you can also edit them by hand; columns are found by their header, so they can be moved, and
 * headers match loosely: "Pack size", "packSize" and "pack size" are the same column)
 *   Drafts:  one row per draft. ID, Date, Packs, Pack size, Deck size, Rounds, Post, Note.
 *            ID is the draft's date (YYYY-MM-DD).
 *   Results: one row per player per draft. Draft ID, Place, Player, Wins, Losses, Ties, Dropped,
 *            Record estimated, Deck, Types, Cards, Trophy, Photo, Basic energy.
 *     - Types:  comma-separated energy types ("water, darkness").
 *     - Cards:  the deck list as card ids joined by "|". A count over 1 is "×2", a medium or low
 *               confidence read from a photo is "~m" or "~l": "nest-ball|zoroark-blw-71~l|rare-candy-old×2".
 *     - Trophy: which Filbey's Cube Trophy the deck played: 1st, 2nd, 3rd, unknown, or blank.
 *     - Photo:  the deck photo's path in the repo (photos/…jpg). Photos themselves can't go in the sheet.
 *     - Basic energy: "fire×13|darkness×6". A type without a count ("grass") means a stack that
 *               wasn't counted.
 *     - Dropped and Record estimated are TRUE or blank (yes, 1 and ✓ also read as true).
 *   Saving rewrites both tabs from the website's copy (new columns would be dropped, so add notes elsewhere).
 *
 * REQUESTS: the website POSTs a plain-text JSON body { action, key, ... } and gets JSON back.
 *   read   → { ok, events, version, warnings }          (needs the key only with PRIVATE_READS)
 *   check  → { ok }                                      (tests the passphrase)
 *   write  → { ok, version, events } replaces the tabs with req.events. req.baseVersion must equal the
 *            version the page loaded, or the write is refused with "conflict" (someone else saved, or the
 *            sheet was edited by hand) unless req.force is true.
 *   Errors: { ok:false, error, message } with error one of
 *            bad-request · setup · passphrase · invalid · conflict · server
 *
 * Only structural checks happen here (types, sizes, known values), so a broken page can't write junk.
 * The draft rules (records, deck sizes, cards in the cube) are checked by the page and tools/check.mjs.
 * Tests: node tests/sheet.mjs runs this file against a fake spreadsheet.
 */

var DRAFTS_TAB = "Drafts";
var RESULTS_TAB = "Results";
var DRAFT_COLS = ["ID", "Date", "Packs", "Pack size", "Deck size", "Rounds", "Post", "Note"];
var RESULT_COLS = ["Draft ID", "Place", "Player", "Wins", "Losses", "Ties", "Dropped", "Record estimated",
                   "Deck", "Types", "Cards", "Trophy", "Photo", "Basic energy"];
var TYPES = ["grass", "fire", "water", "lightning", "psychic", "fighting", "darkness", "metal", "colorless", "dragon", "fairy"];
var TROPHIES = ["1st", "2nd", "3rd", "unknown"];
var MAX_EVENTS = 500, MAX_PLAYERS = 32, MAX_CARDS = 120, MAX_TEXT = 500, MAX_NAME = 60;
var CARD_ID = /^[a-z0-9][a-z0-9-]{0,150}$/;
var DATE = /^\d{4}-\d{2}-\d{2}$/;

// Opening the link in a browser just says hello.
function doGet() {
  return reply_({ ok: true, app: "filbeys-cube", message: "The Filbey's Cube sheet connector is running. Use it from the website." });
}

function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || ""); }
  catch (err) { return reply_({ ok: false, error: "bad-request", message: "The request wasn't valid JSON." }); }
  if (!req || typeof req !== "object" || Array.isArray(req)) return reply_({ ok: false, error: "bad-request", message: "The request wasn't a JSON object." });

  var props = PropertiesService.getScriptProperties();
  var pass = props.getProperty("PASSPHRASE");
  if (!pass) return reply_({ ok: false, error: "setup", message: "The script has no PASSPHRASE yet. Add one under Project Settings → Script properties." });

  var action = String(req.action || "");
  if (["read", "check", "write"].indexOf(action) < 0) return reply_({ ok: false, error: "bad-request", message: "Unknown action \"" + action + "\"." });
  var privateReads = String(props.getProperty("PRIVATE_READS") || "").toLowerCase() === "true";
  var needsKey = action !== "read" || privateReads;
  if (needsKey && String(req.key || "") !== pass) return reply_({ ok: false, error: "passphrase", message: "That passphrase isn't right." });

  try {
    if (action === "read") return reply_(withOk_(readEvents_()));
    if (action === "check") return reply_({ ok: true, message: "Passphrase accepted." });
    return reply_(writeEvents_(req));
  } catch (err) {
    return reply_({ ok: false, error: "server", message: String(err && err.message || err) });
  }
}

// ---------- reading ----------
// Returns { events, version, warnings }: events in the README's events.json shape (without n and players,
// which the page works out), in date order, standings in place order.
function readEvents_() {
  var warnings = [];
  var dRows = tabRows_(DRAFTS_TAB), rRows = tabRows_(RESULTS_TAB);
  var byId = {}, order = [];
  dRows.forEach(function (row, i) {
    var L = "Drafts row " + (i + 2) + ": ";
    var id = dateOf_(row["id"]) || dateOf_(row["date"]);
    if (!id) { if (hasAny_(row)) warnings.push(L + "no ID or date, skipped."); return; }
    if (!DATE.test(id)) { warnings.push(L + "the ID \"" + id + "\" isn't a YYYY-MM-DD date, skipped."); return; }
    if (byId[id]) { warnings.push(L + "draft " + id + " is listed twice, skipped."); return; }
    var ev = { id: id, date: dateOf_(row["date"]) || id };
    if (!DATE.test(ev.date)) { warnings.push(L + "the date isn't YYYY-MM-DD, used the ID."); ev.date = id; }
    var packs = toInt_(row["packs"]); if (packs !== null) ev.packs = packs;
    var packSize = toInt_(row["packsize"]); if (packSize !== null) ev.packSize = packSize;
    var deckSize = toInt_(row["decksize"]); if (deckSize !== null) ev.deckSize = deckSize;
    var rounds = toInt_(row["rounds"]); if (rounds !== null) ev.rounds = rounds;
    var post = textOf_(row["post"]); if (post) ev.post = post;
    var note = textOf_(row["note"]); if (note) ev.note = note;
    ev.standings = [];
    byId[id] = ev; order.push(id);
  });
  rRows.forEach(function (row, i) {
    var L = "Results row " + (i + 2) + ": ";
    var id = dateOf_(row["draftid"]);
    if (!id) { if (hasAny_(row)) warnings.push(L + "no draft ID, skipped."); return; }
    if (!byId[id]) {
      if (!DATE.test(id)) { warnings.push(L + "the draft ID \"" + id + "\" isn't a date, skipped."); return; }
      warnings.push(L + "draft " + id + " isn't on the Drafts tab, added it.");
      byId[id] = { id: id, date: id, standings: [] }; order.push(id);
    }
    var player = textOf_(row["player"]);
    if (!player) { warnings.push(L + "no player name, skipped."); return; }
    var s = { place: toInt_(row["place"]), player: player };
    var w = toInt_(row["wins"]), l = toInt_(row["losses"]), t = toInt_(row["ties"]);
    if (w !== null || l !== null) { s.wins = w || 0; s.losses = l || 0; s.ties = t || 0; }
    if (boolOf_(row["dropped"])) s.dropped = true;
    if (boolOf_(row["recordestimated"])) s.recordEstimated = true;
    s.deck = textOf_(row["deck"]);
    s.types = [];
    splitList_(row["types"], ",").forEach(function (x) {
      var k = typeOf_(x);
      if (k && s.types.indexOf(k) < 0) s.types.push(k);
      else if (!k) warnings.push(L + "unknown type \"" + x + "\", left out.");
    });
    s.cards = cardsOf_(row["cards"], L, warnings);
    var trophy = textOf_(row["trophy"]).toLowerCase();
    if (trophy) { if (TROPHIES.indexOf(trophy) >= 0) s.trophy = trophy; else warnings.push(L + "unknown trophy \"" + trophy + "\", left out."); }
    var photo = textOf_(row["photo"]); if (photo) s.photoFile = photo;
    var energy = energyOf_(row["basicenergy"], L, warnings); if (energy) s.basicEnergy = energy;
    byId[id].standings.push({ at: i, s: s });
  });
  order.sort();
  var events = [];
  order.forEach(function (id) {
    var ev = byId[id], rows = ev.standings;
    if (!rows.length) { warnings.push("Draft " + id + " has no players on the Results tab, skipped."); return; }
    rows.sort(function (a, b) {
      var pa = a.s.place === null ? Infinity : a.s.place, pb = b.s.place === null ? Infinity : b.s.place;
      return pa !== pb ? pa - pb : a.at - b.at;
    });
    // places are strict 1…N; fix gaps, blanks and ties by row order, and say so
    var fixed = false;
    rows.forEach(function (x, k) { if (x.s.place !== k + 1) { x.s.place = k + 1; fixed = true; } });
    if (fixed) warnings.push("Draft " + id + ": places weren't 1…" + rows.length + " with no ties; numbered them in row order.");
    ev.standings = rows.map(function (x) { return x.s; });
    events.push(ev);
  });
  return { events: events, version: versionOf_(events), warnings: warnings };
}

// ---------- writing ----------
function writeEvents_(req) {
  var events = req.events;
  var problem = checkEvents_(events);
  if (problem) return { ok: false, error: "invalid", message: problem };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var current = readEvents_();
    if (!req.force && String(req.baseVersion || "") !== current.version)
      return { ok: false, error: "conflict", message: "The sheet changed since this page loaded (someone else saved, or it was edited by hand).", version: current.version };
    var sorted = events.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var dOut = [], rOut = [];
    sorted.forEach(function (ev) {
      var id = ev.id || ev.date;
      dOut.push([txt_(id), txt_(ev.date), num_(ev.packs), num_(ev.packSize), num_(ev.deckSize), num_(ev.rounds), txt_(ev.post), txt_(ev.note)]);
      ev.standings.slice().sort(function (a, b) { return a.place - b.place; }).forEach(function (s) {
        var rec = s.wins != null || s.losses != null;
        rOut.push([txt_(id), s.place, txt_(s.player), rec ? (s.wins || 0) : "", rec ? (s.losses || 0) : "", rec ? (s.ties || 0) : "",
                   s.dropped ? true : "", s.recordEstimated ? true : "", txt_(s.deck), txt_((s.types || []).join(", ")),
                   txt_(cardsText_(s.cards)), txt_(s.trophy), txt_(s.photoFile), txt_(energyText_(s.basicEnergy))]);
      });
    });
    putTab_(DRAFTS_TAB, DRAFT_COLS, dOut);
    putTab_(RESULTS_TAB, RESULT_COLS, rOut);
    SpreadsheetApp.flush();
    var after = readEvents_();
    return { ok: true, version: after.version, events: after.events.length };
  } finally {
    lock.releaseLock();
  }
}

// Structural checks only (types, sizes, known values).
function checkEvents_(events) {
  if (!Array.isArray(events)) return "Expected a list of drafts.";
  if (events.length > MAX_EVENTS) return "Too many drafts.";
  var ids = {};
  for (var i = 0; i < events.length; i++) {
    var ev = events[i], L = "Draft " + (i + 1) + ": ";
    if (!ev || typeof ev !== "object" || Array.isArray(ev)) return L + "isn't a draft.";
    if (typeof ev.date !== "string" || !DATE.test(ev.date)) return L + "the date must be YYYY-MM-DD.";
    L = "Draft " + ev.date + ": ";
    var id = ev.id == null ? ev.date : ev.id;
    if (typeof id !== "string" || !DATE.test(id)) return L + "the ID must be a YYYY-MM-DD date.";
    if (ids[id]) return L + "is in the list twice.";
    ids[id] = true;
    if (!isIntIn_(ev.packs, 1, 20) || !isIntIn_(ev.packSize, 1, 60) || !isIntIn_(ev.deckSize, 1, 200) || !isIntIn_(ev.rounds, 0, 30))
      return L + "packs, pack size, deck size and rounds must be whole numbers in range.";
    if (!isText_(ev.post, MAX_TEXT) || !isText_(ev.note, MAX_TEXT)) return L + "the post link or note is too long or not text.";
    if (ev.post && !/^https?:\/\//.test(ev.post)) return L + "the post link must start with http:// or https://.";
    if (!Array.isArray(ev.standings) || ev.standings.length < 2) return L + "needs at least 2 players.";
    if (ev.standings.length > MAX_PLAYERS) return L + "has too many players.";
    var places = {}, names = {};
    for (var j = 0; j < ev.standings.length; j++) {
      var s = ev.standings[j], R = L + "row " + (j + 1) + " ";
      if (!s || typeof s !== "object" || Array.isArray(s)) return R + "isn't a player.";
      if (typeof s.player !== "string" || !s.player.trim() || s.player.length > MAX_NAME) return R + "needs a player name (up to " + MAX_NAME + " characters).";
      R = L + s.player + " ";
      if (names[s.player.toLowerCase()]) return R + "is listed twice.";
      names[s.player.toLowerCase()] = true;
      if (!isIntIn_(s.place, 1, ev.standings.length) || s.place == null) return R + "needs a place from 1 to " + ev.standings.length + ".";
      if (places[s.place]) return L + "two players share place " + s.place + " (places are 1…N with no ties).";
      places[s.place] = true;
      if (!isIntIn_(s.wins, 0, 50) || !isIntIn_(s.losses, 0, 50) || !isIntIn_(s.ties, 0, 50)) return R + "has an invalid record.";
      if (!isBoolOrNull_(s.dropped) || !isBoolOrNull_(s.recordEstimated)) return R + "dropped and record estimated must be true or false.";
      if (!isText_(s.deck, 100)) return R + "has a deck name that's too long or not text.";
      if (s.types != null) {
        if (!Array.isArray(s.types) || s.types.length > TYPES.length) return R + "has invalid types.";
        for (var t = 0; t < s.types.length; t++) if (TYPES.indexOf(s.types[t]) < 0) return R + "has an unknown type \"" + String(s.types[t]).slice(0, 20) + "\".";
      }
      if (s.cards != null) {
        if (!Array.isArray(s.cards) || s.cards.length > MAX_CARDS) return R + "has an invalid deck list.";
        for (var c = 0; c < s.cards.length; c++) {
          var cd = s.cards[c];
          if (!cd || typeof cd !== "object" || typeof cd.id !== "string" || !CARD_ID.test(cd.id)) return R + "has a deck-list entry without a valid card id.";
          if (cd.n != null && !isIntIn_(cd.n, 1, 60)) return R + "has an invalid card count.";
          if (cd.c != null && cd.c !== "m" && cd.c !== "l") return R + "has an invalid card confidence.";
        }
      }
      if (s.trophy != null && TROPHIES.indexOf(s.trophy) < 0) return R + "has an unknown trophy.";
      if (s.photoFile != null && (!isText_(s.photoFile, 200) || (s.photoFile && !/^photos\/[\w.\-]+$/.test(s.photoFile)))) return R + "has an invalid photo path.";
      if (s.basicEnergy != null) {
        if (typeof s.basicEnergy !== "object" || Array.isArray(s.basicEnergy)) return R + "has invalid basic energy.";
        for (var k in s.basicEnergy) if (TYPES.indexOf(k) < 0 || (s.basicEnergy[k] !== "stack" && (!isIntIn_(s.basicEnergy[k], 0, 60) || s.basicEnergy[k] == null))) return R + "has invalid basic energy.";
      }
    }
  }
  return "";
}

// ---------- cell formats ----------
// [{id:"nest-ball"},{id:"x",n:2,c:"l"}] ↔ "nest-ball|x×2~l"
function cardsText_(cards) {
  return (cards || []).map(function (c) { return c.id + (c.n > 1 ? "×" + c.n : "") + (c.c === "m" || c.c === "l" ? "~" + c.c : ""); }).join("|");
}
function cardsOf_(v, L, warnings) {
  var out = [];
  splitList_(v, "|").forEach(function (part) {
    var m = /^([a-z0-9][a-z0-9-]*)\s*(?:[×x\*]\s*(\d+))?\s*(?:~\s*([hml]))?$/i.exec(part);
    if (!m) { warnings.push(L + "couldn't read the card \"" + part.slice(0, 60) + "\", left out."); return; }
    var c = { id: m[1].toLowerCase() };
    if (m[2] && Number(m[2]) > 1) c.n = Number(m[2]);
    if (m[3] && m[3].toLowerCase() !== "h") c.c = m[3].toLowerCase();
    out.push(c);
  });
  return out;
}
function energyText_(e) {
  if (!e || typeof e !== "object") return "";
  return Object.keys(e).filter(function (k) { return e[k] === "stack" || e[k] > 0; })
    .map(function (k) { return e[k] === "stack" ? k : k + "×" + e[k]; }).join("|");
}
function energyOf_(v, L, warnings) {
  var out = null;
  splitList_(v, "|").forEach(function (part) {
    var m = /^([a-z]+)(?:\s*[×x\*:]\s*(\d+))?$/i.exec(part), k = m && typeOf_(m[1]);
    if (!k) { warnings.push(L + "couldn't read the basic energy \"" + part.slice(0, 40) + "\", left out."); return; }
    out = out || {};
    out[k] = m[2] == null || out[k] === "stack" ? "stack" : (out[k] || 0) + Number(m[2]);
  });
  return out;
}
var TYPE_WORDS = { dark: "darkness", electric: "lightning", steel: "metal", normal: "colorless" };
function typeOf_(x) {
  var s = String(x || "").trim().toLowerCase();
  if (TYPES.indexOf(s) >= 0) return s;
  return TYPE_WORDS[s] || null;
}

// ---------- sheet helpers ----------
function tab_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
// header → key: lower case, letters and digits only, so "Pack size", "packSize" and "pack_size" match
function key_(h) { return String(h).toLowerCase().replace(/[^a-z0-9]/g, ""); }
// rows as objects keyed by header, so columns can be reordered by hand
function tabRows_(name) {
  var values = tab_(name).getDataRange().getValues();
  if (values.length < 2) return [];
  var head = values[0].map(key_);
  return values.slice(1).map(function (row) {
    var o = {}; head.forEach(function (h, c) { if (h && !(h in o)) o[h] = row[c]; }); return o;
  });
}
function putTab_(name, cols, rows) {
  var sh = tab_(name);
  sh.clearContents();
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold");
  if (rows.length) sh.getRange(2, 1, rows.length, cols.length).setValues(rows);
  sh.setFrozenRows(1);
}
// a leading apostrophe keeps text as text (no surprise dates, numbers or formulas)
function txt_(v) { v = v == null ? "" : String(v); return v ? "'" + v : ""; }
function num_(v) { return typeof v === "number" && isFinite(v) ? v : ""; }

// ---------- value helpers ----------
function reply_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function withOk_(o) { o.ok = true; return o; }
function hasAny_(row) { for (var k in row) if (row[k] !== "" && row[k] !== null && row[k] !== undefined) return true; return false; }
function textOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  return v == null ? "" : String(v).replace(/^'/, "").trim();
}
function dateOf_(v) { return textOf_(v); }   // a Date cell becomes yyyy-MM-dd; typed text is kept as is
function toInt_(v) {
  if (v === "" || v === null || v === undefined || typeof v === "boolean") return null;
  var s = String(v).replace(/^'/, "").trim();
  var n = typeof v === "number" ? v : Number(s);
  return s !== "" && isFinite(n) ? Math.round(n) : null;
}
function boolOf_(v) {
  if (v === true) return true;
  if (typeof v === "number") return v === 1;
  return /^(true|yes|y|1|✓|✔)$/i.test(textOf_(v));
}
function splitList_(v, sep) { return textOf_(v).split(sep).map(function (s) { return s.trim(); }).filter(String); }
function isIntIn_(v, lo, hi) { return v == null || (typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi); }
function isBoolOrNull_(v) { return v == null || typeof v === "boolean"; }
function isText_(v, max) { return v == null || (typeof v === "string" && v.length <= max); }
function versionOf_(events) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(events));
  return Utilities.base64Encode(bytes);
}

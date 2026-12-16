"""Extract Filbey's Cube data from the master spreadsheet into JSON.

Usage:  python -I tools/extract_xlsx.py "<path to Filbey's Cube Results.xlsx>" [--photos]

Writes:
  data/cube.json      current card list (+ ban list, watch list, change log)
  data/events.json    drafts with final standings (deck lists are merged in from data/decklists/)
  data/issues.json    things the extractor could not reconcile, for human review
  photos/*.jpg        deck photos, resized (only with --photos; needs Pillow)
"""
import io, json, os, re, sys, zipfile
from datetime import datetime
import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1]
issues = []

def slug(s):
    s = s.lower().replace("é", "e").replace("’", "'")
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s

def fix(s):
    # the sheet has a few mojibake characters (curly quotes / dashes stored badly)
    return (s.replace("�", "'").replace("’", "'").replace("–", "-").replace(" ", " ")
             .replace("  ", " ").strip())

HL = re.compile(r'=HYPERLINK\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)', re.I)

def cell_parts(c):
    """Returns (label, url) for a cell, from a HYPERLINK formula or a plain value + cell hyperlink."""
    v = c.value
    if v is None:
        return None, None
    v = str(v)
    m = HL.match(v)
    if m:
        return fix(m.group(2)), m.group(1)
    url = c.hyperlink.target if c.hyperlink is not None else None
    return fix(v), url

def font_status(c):
    col = c.font.color if c.font else None
    rgb = col.rgb if (col is not None and col.type == "rgb") else None
    if rgb == "FFFF00FF":
        return "considering"
    if rgb == "FFFF0000":
        return "proxied"
    return "owned"

wb = openpyxl.load_workbook(SRC)

# ---------------------------------------------------------------- cards
TYPES = ["grass", "fire", "water", "lightning", "psychic", "fighting", "darkness", "metal", "colorless"]
STAGES = ["basic", "stage1", "stage2"]
SPECIAL = {"EXs": "EX", "Breaks": "BREAK", "GXs": "GX", "Vs": "V", "exs": "ex"}

cards = []
def add(name, url, category, status, **kw):
    if not name or name.lower().startswith(("supporters", "items", "stadiums", "tools", "special energy", "ace specs")):
        return
    rec = {"id": None, "name": name, "category": category, **kw, "status": status}
    if url:
        rec["url"] = url
    cards.append(rec)

ws = wb["Pokemon"]
header = [c.value for c in ws[1]]
for col_idx, h in enumerate(header):
    if not h:
        continue
    h = str(h)
    if col_idx < 27:
        ptype, stage = TYPES[col_idx // 3], STAGES[col_idx % 3]
        extra = {"type": ptype, "stage": stage}
    else:
        key = h.split(" ")[0]
        rb = SPECIAL.get(key, key)
        # BREAK cards are their own stage (they evolve from a Stage 1/2 of the same name)
        extra = {"type": None, "stage": "break" if str(rb).upper() == "BREAK" else "basic", "rulebox": rb}
    for row in ws.iter_rows(min_row=2, min_col=col_idx + 1, max_col=col_idx + 1):
        c = row[0]
        name, url = cell_parts(c)
        if name:
            add(name, url, "pokemon", font_status(c), **extra)

ws = wb["TSSSpecial Energy"]
TSS = {"A": "supporter", "B": "supporter", "C": "item", "D": "item", "E": "stadium",
       "F": "tool", "G": "special-energy", "H": "ace-spec"}
for letter, cat in TSS.items():
    for row in ws.iter_rows(min_row=2):
        c = row[openpyxl.utils.column_index_from_string(letter) - 1]
        name, url = cell_parts(c)
        if name:
            add(name, url, cat, font_status(c))

# ids: slug of the label; disambiguate duplicates
seen = {}
for rec in cards:
    base = slug(rec["name"])
    n = seen.get(base, 0)
    seen[base] = n + 1
    rec["id"] = base if n == 0 else f"{base}-{n+1}"
    if n:
        issues.append({"kind": "duplicate-card", "card": rec["name"], "note": "listed more than once in the cube"})

# ---------------------------------------------------------------- rules sheet: ban / watch / change log
ws = wb["Cube Rules, Card Changes, and U"]
def col_values(letter, start, stop=None):
    out = []
    for r in range(start, (stop or ws.max_row) + 1):
        c = ws[f"{letter}{r}"]
        name, url = cell_parts(c)
        if name:
            out.append(name)
    return out

ban = col_values("M", 2, 18)
watch = col_values("L", 2, 18)
rules_text = [fix(str(ws[f"D{r}"].value)) for r in range(2, 18) if ws[f"D{r}"].value]

MONTHS = "January February March April May June July August September October November December".split()
def parse_date(text):
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{2,4})", text)
    if m:
        mo, d, y = map(int, m.groups())
        y = y + 2000 if y < 100 else y
        return f"{y:04d}-{mo:02d}-{d:02d}"
    return None

changes = []
for start in range(1, 23, 2):  # A,C,E,... pairs (Out, In)
    out_l = openpyxl.utils.get_column_letter(start)
    in_l = openpyxl.utils.get_column_letter(start + 1)
    title = ws[f"{out_l}19"].value
    if not title:
        continue
    title = fix(str(title))
    changes.append({
        "title": title,
        "date": parse_date(title),
        "out": col_values(out_l, 21),
        "in": col_values(in_l, 21),
    })
changes.reverse()  # oldest first
# The draft each update followed (event numbers, oldest draft = 1). Undated updates are placed by their titles:
# "first/second draft" → after 2, "Third draft (9/30/22)" → after 3, "Fourth Draft" → after 4,
# "after 5th and 6th draft" → after 6, "1/29 Draft" → after 7, "SVI, PAL, OBF" → after 8, 2024 dates by date.
AFTER_EVENT = [2, 3, 4, 6, 7, 8, 9, 9, 10, 11, 11]
for i, ch in enumerate(changes):
    ch["afterEvent"] = AFTER_EVENT[i] if i < len(AFTER_EVENT) else None
    if ch["afterEvent"] is None:
        issues.append({"kind": "change-unplaced", "change": ch["title"], "note": "add it to AFTER_EVENT in extract_xlsx.py"})

# ---------------------------------------------------------------- events
# Spreadsheet spellings -> one full name. Kept in tools/aliases.local.json, which is git-ignored, because the
# repo is public and only first name + last initial is published. Without the file, names are used as written.
_alias_file = os.path.join(ROOT, "tools", "aliases.local.json")
ALIASES = json.load(open(_alias_file, encoding="utf-8"))["aliases"] if os.path.exists(_alias_file) else {}
if not ALIASES:
    issues.append({"kind": "no-aliases", "note": "tools/aliases.local.json is missing, so player names were not merged"})
def canon(name):
    key = re.sub(r"\s+", " ", name.strip().lower())
    full = ALIASES.get(key)
    if full is None:
        full = " ".join(w[:1].upper() + w[1:].lower() for w in name.split())
    return full

def display(full):
    parts = full.split()
    return parts[0] if len(parts) == 1 else f"{parts[0]} {parts[-1][0]}."

# image anchors on the Cube Results sheet (drawing4) -> {(col, row0): media name}
z = zipfile.ZipFile(SRC)
rels = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="\.\./media/([^"]+)"', z.read("xl/drawings/_rels/drawing4.xml.rels").decode()))
anchors = {}
for a in re.findall(r"<xdr:(?:oneCellAnchor|twoCellAnchor)[^>]*>(.*?)</xdr:(?:oneCellAnchor|twoCellAnchor)>", z.read("xl/drawings/drawing4.xml").decode(), re.S):
    col = int(re.search(r"<xdr:col>(\d+)", a).group(1)); row = int(re.search(r"<xdr:row>(\d+)", a).group(1))
    rid = re.search(r'r:embed="(rId\d+)"', a)
    if rid:
        anchors[(col, row)] = rels[rid.group(1)]

LINE = re.compile(r"^(\d+)(?:st|nd|rd|th)\s*-\s*(.+?)\s*(?:\(([^)]*)\))?\s*(?:[:\-]\s*(.*))?$")
ws = wb["Cube Results"]
events = []
for col in range(1, 12):
    letter = openpyxl.utils.get_column_letter(col)
    date_txt = fix(str(ws[f"{letter}1"].value))
    date = datetime.strptime(re.sub(r"(\d)(st|nd|rd|th)", r"\1", date_txt), "%B %d, %Y").strftime("%Y-%m-%d")
    link_cell = ws[f"{letter}2"]
    _, post = cell_parts(link_cell)
    standings, standings_photo = [], None
    for r in range(3, 30, 2):
        raw = ws[f"{letter}{r}"].value
        img = anchors.get((col - 1, r))  # image sits in the row under the text
        if raw is None:
            continue
        txt = fix(str(raw))
        if txt.lower() == "results":
            standings_photo = img
            continue
        m = LINE.match(txt)
        if not m:
            issues.append({"kind": "unparsed-line", "event": date, "text": txt})
            continue
        place, who, rec, deck = m.groups()
        wins = losses = ties = None
        dropped = False
        if rec and re.search(r"\d", rec):
            nums = list(map(int, re.findall(r"\d+", rec)))
            wins, losses = nums[0], nums[1]
            ties = nums[2] if len(nums) > 2 else 0
            dropped = "drop" in rec.lower()
        elif rec:  # "(Psychic)" style: the deck is in the parentheses
            deck = rec if not deck else f"{rec} {deck}"
        full = canon(who)
        standings.append({
            "place": int(place), "player": display(full), "fullName": full,
            "wins": wins, "losses": losses, "ties": ties, **({"dropped": True} if dropped else {}),
            "deck": (deck or "").strip(), "photo": img,
        })
    events.append({"id": date, "date": date, "post": post, "standingsPhoto": standings_photo,
                   "players": len(standings), "standings": standings})
events.sort(key=lambda e: e["date"])
for i, e in enumerate(events, 1):
    e["n"] = i

# The "Cube Results" column is the master. The "Cube Result Person" / "Cube Result Type" tabs are
# hand-made summaries with known mistakes, so they are not read.

# Corrections confirmed by the organiser (2026-12-14).
RECORD_FIXES = {  # (event, display name) -> (wins, losses, ties)
    ("2022-11-11", "Stephen H."): (2, 1, 0),   # from the results screenshot
    ("2022-10-16", "Chandler B."): (2, 2, 0),  # confirmed by the Twitter post
}
# The first draft (10 players, 4 Swiss rounds) has no records. Estimated from the placings with the usual
# 4-round Swiss spread (1 × 4-0, 2 × 3-1, 4 × 2-2, 2 × 1-3, 1 × 0-4: 20 wins = 20 losses).
ESTIMATED = {"2022-07-10": [(4, 0), (3, 1), (3, 1), (2, 2), (2, 2), (2, 2), (2, 2), (1, 3), (1, 3), (0, 4)]}
# Deck names corrected by the organiser; applied only while the spreadsheet still has the old name.
DECK_FIXES = {("2022-09-16", "Tom F."): ("Water/Dark", "Grass/Dark")}
DECK_SIZE = {"2022-07-10": 40}  # the first draft used 40-card decks; every later draft uses 60
ROUNDS = {"2022-07-10": 4}

for e in events:
    e["deckSize"] = DECK_SIZE.get(e["date"], 60)
    est = ESTIMATED.get(e["date"])
    for s in e["standings"]:
        df = DECK_FIXES.get((e["date"], s["player"]))
        if df and s["deck"] == df[0]:
            s["deck"] = df[1]
        fix_rec = RECORD_FIXES.get((e["date"], s["player"]))
        if fix_rec:
            s["wins"], s["losses"], s["ties"] = fix_rec
        elif est and s["wins"] is None and s["place"] <= len(est):
            s["wins"], s["losses"] = est[s["place"] - 1]
            s["ties"] = 0
            s["recordEstimated"] = True
        if s["wins"] is None:
            issues.append({"kind": "no-record", "event": e["date"], "player": s["player"]})
    recs = [s for s in e["standings"] if s["wins"] is not None]
    if recs:
        e["rounds"] = ROUNDS.get(e["date"]) or max(s["wins"] + s["losses"] + (s["ties"] or 0) for s in recs)

# Photo corrections: photos the organiser supplied after the spreadsheet was downloaded. The corrected photo already
# sits in photos/ (resized), so --photos leaves it alone. Only used while the spreadsheet still has the old photo,
# so a re-downloaded sheet needs no change here.
PHOTO_FIXES = {("2024-08-18", "Stephen H."): ("image7.jpg", "photos/2024-08-18-05-stephen-h.jpg")}
for e in events:
    for s in e["standings"]:
        fx = PHOTO_FIXES.get((e["date"], s["player"]))
        if fx and s.get("photo") == fx[0]:
            s["photo"] = "fix:" + fx[1]

# duplicate photos
from collections import Counter
pc = Counter(s["photo"] for e in events for s in e["standings"] if s["photo"])
for img, n in pc.items():
    if n > 1:
        who = [f"{e['date']} {s['player']}" for e in events for s in e["standings"] if s["photo"] == img]
        issues.append({"kind": "duplicate-photo", "photo": img, "note": "same photo used for: " + "; ".join(who)})
for e in events:
    for s in e["standings"]:
        if not s["photo"]:
            issues.append({"kind": "no-photo", "event": e["date"], "player": s["player"]})

# ---------------------------------------------------------------- photos
# Photo file names are planned here; tools/resize-photos.ps1 writes the resized JPEGs
# (Windows System.Drawing, so no Python imaging library is needed).
photo_plan = []
for e in events:
    # Standings screenshots show players' full names, so they are never published (first name + last initial only).
    e.pop("standingsPhoto", None)
    for s in e["standings"]:
        if s.get("photo"):
            s["photoFile"] = f"photos/{e['date']}-{s['place']:02d}-{slug(s['player'])}.jpg"
            if s["photo"].startswith("fix:"):   # a corrected photo, already in photos/
                assert s["photo"][4:] == s["photoFile"], f"photo fix {s['photo']} should be {s['photoFile']}"
                continue
            photo_plan.append({"src": s["photo"], "dst": s["photoFile"]})
if "--photos" in sys.argv:
    media_dir = os.path.join(ROOT, "tools", ".media")
    os.makedirs(media_dir, exist_ok=True)
    for p in photo_plan:
        data = z.read("xl/media/" + p["src"])
        with open(os.path.join(media_dir, p["src"]), "wb") as f:
            f.write(data)
    with open(os.path.join(media_dir, "plan.json"), "w", encoding="utf-8") as f:
        json.dump(photo_plan, f, indent=1)

# full names stay out of the public data: keep only the display name
for e in events:
    for s in e["standings"]:
        s.pop("fullName", None)

def dump(name, obj):
    with open(os.path.join(ROOT, "data", name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)

dump("cube.json", {"source": "Filbey's Cube Results.xlsx", "extracted": datetime.now().strftime("%Y-%m-%d"),
                   "rules": rules_text, "ban": ban, "watch": watch, "changes": changes, "cards": cards})
dump("events.json", {"events": events})
dump("issues.json", issues)
print(f"cards {len(cards)}  ban {len(ban)}  watch {len(watch)}  changes {len(changes)}  events {len(events)}  issues {len(issues)}")

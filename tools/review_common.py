"""Shared helpers for the data-review round trip (make_review_xlsx.py <-> apply_review.py).

Card names, workbook Refs and the cube's pool at each draft are worked out the same way in both scripts,
so a Ref written into the workbook always finds the same deck-list entry when the sheet comes back.
"""
import difflib, glob, hashlib, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)
load = lambda name: json.load(open(P(name), encoding="utf-8"))
DEFAULT_WORKBOOK = P("review", "Filbey's Cube - Data Review.xlsx")


def clean(s):
    """Tidy text typed in Excel: smart quotes, a lost apostrophe ('Lucian�s'), é, stray spaces."""
    s = str(s or "").replace("�", "'").replace("’", "'").replace("‘", "'").replace("é", "e").replace("É", "E")
    return re.sub(r"\s+", " ", s).strip()


norm = lambda s: re.sub(r"[^a-z0-9]", "", clean(s).lower())

# Names read correctly from a photo whose cube label is spelt differently in the spreadsheet (same as merge_decklists.py).
NAME_FIXES = {"Drizzile": "Drizzle SSH 56/SHF SV026", "Nickit": "Nicket SHF 47"}

# The organiser's spellings and nicknames for cards whose label is written differently.
ALIASES = {
    "Electross": "Eelektross", "Luvdisk": "Luvdisc", "Castway": "Castaway", "Luxary Bal": "Luxury Ball",
    "Luxary Ball": "Luxury Ball", "Engineer's Adjustment": "Engineer's Adjustments",
    "Heat Factory Prism Star": "Heat Factory <>", "Diancie Prism Star": "Diancie Prism FLI 74",
    "Blend Energy {W}{L}{F}{M": "Blend Energy WLFM", "Blend Energy {W}{L}{F}{M}": "Blend Energy WLFM",
    "Blend Energy {G}{R}{P}{D}": "Blend Energy GRPD", "Drizzile": "Drizzle",
}

# Answers the organiser has since clarified. Applied on top of what the workbook says, by Ref.
CLARIFICATIONS = {
    ("Card Issues", "2022-11-11|2|pokemon-fan-club"): {
        "Decision": "Fix", "Correct card": "Pokemon Collector",
        "why": "organiser clarified on 2026-12-14: 'Approve' was a misclick, it is Fix -> Pokemon Collector"},
    ("Unreadable Cards", "2022-10-16|8|u-aa087527"): {
        "Card": "Lucario UNB 126",
        "why": "organiser clarified on 2026-12-15: the 'Lucario' is UNB 126"},
    ("Unreadable Cards", "2024-08-18|6|u-93b62fc9"): {
        "Card": "Dedenne GX 57",
        "why": "organiser said on 2026-12-17: Adam K.'s deck is missing Dedenne GX (the 'D...' Pokemon behind Shinx)"},
    ("Card Issues", "2023-01-29|3|dark-dragonair-tr-31"): {
        "Decision": "Fix", "Correct card": "Dark Dragonair RO 33/LC 38",
        "why": "organiser said on 2026-12-17: Eric G.'s Dark Dragonair is the RO 33/LC 38 printing"},
}


def base_name(label):
    """'Lucario BUS 71/SM54' -> 'Lucario'; 'Kingdra ex DR 92' -> 'Kingdra ex'; 'Rare Candy (Old)' stays."""
    return re.split(r"\s+(?=(?:[A-Z]{1,5}\s?\d|\d|TG\d|SV\d|SWSH\d|SM\d|XY\d|BW\d|Promo\b|DP\d))", label)[0].strip()


class Cube:
    """Every card label the merge can resolve: current cube, change log, retired-meta, and the trophies."""

    def __init__(self):
        self.cube = load("data/cube.json")
        self.events = load("data/events.json")["events"]
        self.trophies = load("data/trophies.json")
        self.meta = load("data/retired-meta.json") if os.path.exists(P("data/retired-meta.json")) else {}
        self.n_of = {e["date"]: e["n"] for e in self.events}
        # ids as the site has them now (cube + retired + trophies): used for workbook Refs
        recs = self.cube["cards"] + self.cube.get("retired", [])
        self.by_norm_rec = {norm(c["name"]): c for c in recs}
        for t in self.trophies["cards"]:
            self.by_norm_rec.setdefault(norm(t["name"]), {**t, "category": "trophy"})
        # labels a deck list may use
        self.labels = {}
        for c in self.cube["cards"]:
            self.labels[norm(c["name"])] = c["name"]
        self.history = {}
        for ch in self.cube["changes"]:
            for d in ("in", "out"):
                for n in ch[d]:
                    self.labels.setdefault(norm(n), n)
                    self.history.setdefault(norm(n), []).append((ch["afterEvent"], d))
        for k, m in self.meta.items():
            self.labels.setdefault(norm(k), m.get("sameAs") or k)
        self.urls = {}
        for c in recs:
            if c.get("url"):
                self.urls[url_file(c["url"])] = c["name"]
        for k, m in self.meta.items():
            if m.get("url"):
                self.urls.setdefault(url_file(m["url"]), m.get("sameAs") or k)

    # ---------- workbook Refs (must match what make_review_xlsx.py writes)
    def card_rec(self, name):
        return self.by_norm_rec.get(norm(NAME_FIXES.get(name, name)))

    def entry_key(self, c):
        if c.get("trophy"):
            t = f"filbeys-cube-trophy-{c['trophy']}"
            return t
        rec = self.card_rec(c["name"])
        return rec["id"] if rec else c["name"]

    # ---------- pool at a draft
    def in_pool(self, label, n):
        h = sorted(self.history.get(norm(label), []), key=lambda x: x[0] if x[0] is not None else -1)
        if not h:
            return True
        before = [d for a, d in h if a is not None and a < n]
        if before:
            return before[-1] == "in"
        return h[0][1] != "in"   # first change is a removal: it was there from the start

    def label(self, name):
        name = clean(name)
        name = NAME_FIXES.get(name, name)
        return self.labels.get(norm(name))

    def resolve(self, piece, date, picks=None):
        """One card name typed by the organiser -> (label or None, how, candidates).
        how: 'exact' | 'alias' | 'url' | 'only one in the pool' | 'picked' | 'fuzzy' | 'ambiguous' | 'unknown'."""
        piece = clean(piece).strip(" .,;:")
        n = self.n_of.get(date, 99)
        how = "exact"
        for a, b in ALIASES.items():
            if norm(piece) == norm(a):
                piece, how = b, "alias"
                break
        lab = self.label(piece)
        if lab:
            return lab, how, [lab]
        cands = sorted({l for l in self.labels.values() if norm(base_name(l)) == norm(piece) or
                        (len(norm(piece)) >= 6 and norm(l).startswith(norm(piece)) and norm(base_name(l)).startswith(norm(piece)))})
        if not cands:
            pool_bases = {norm(base_name(l)): l for l in self.labels.values()}
            close = difflib.get_close_matches(norm(piece), list(pool_bases), n=2, cutoff=0.85)
            if len(close) == 1:
                lab2, how2, c2 = self.resolve(base_name(pool_bases[close[0]]), date, picks)
                return lab2, ("fuzzy, " + how2) if lab2 else how2, c2
            return None, "unknown", []
        live = [l for l in cands if self.in_pool(l, n)] or cands
        if len(live) == 1:
            return live[0], ("only one in the pool" if len(cands) > 1 else how if how == "alias" else "only printing"), live
        pick = (picks or {}).get(norm(piece))
        if pick and pick[0] in live:
            return pick[0], "picked", live
        return None, "ambiguous", live


def url_file(u):
    """The image or page name at the end of a pkmncards link, without query string or size suffix."""
    u = re.sub(r"[?#].*$", "", u.strip()).rstrip("/")
    f = u.rsplit("/", 1)[-1].lower()
    return re.sub(r"-\d+x\d+(?=\.\w+$)", "", f)


def unread_ref(date, place, text):
    return f"{date}|{place}|u-{hashlib.sha1(clean(text).encode('utf-8')).hexdigest()[:8]}"


def decklists():
    out = {}
    for f in sorted(glob.glob(P("data", "decklists", "*.json"))):
        d = json.load(open(f, encoding="utf-8"))
        out[d["event"]] = (f, d)
    return out


def _compact(d):
    """The hand-written layout of the first transcriptions: one card per line."""
    J = lambda v: json.dumps(v, ensure_ascii=False)
    out = ["{", f' "event": {J(d["event"])},', ' "decks": [']
    for i, x in enumerate(d["decks"]):
        out += ["  {", "   " + ", ".join(f"{J(k)}: {J(x[k])}" for k in ("place", "player", "photo") if k in x) + ","]
        rest = [k for k in x if k not in ("place", "player", "photo")]
        for j, k in enumerate(rest):
            end = "," if j < len(rest) - 1 else ""
            if k == "cards":
                out.append('   "cards": [')
                out += ["    " + J(c) + ("," if n < len(x["cards"]) - 1 else "") for n, c in enumerate(x["cards"])]
                out.append("   ]" + end)
            else:
                out.append(f"   {J(k)}: {J(x[k])}" + end)
        out.append("  }" + ("," if i < len(d["decks"]) - 1 else ""))
    return "\n".join(out + [" ]", "}"]) + "\n"


def save_decklist(path, d):
    """Rewrite a deck-list file in the layout it already has (compact one-card-per-line, or 1-space indent)."""
    old = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
    if '\n    {"name"' in old:
        text = _compact(d)
    else:
        text = json.dumps(d, ensure_ascii=False, indent=1) + ("\n" if old.endswith("\n") else "")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


# ---------------------------------------------------------------- reading a filled-in workbook
EXAMPLE_FILL = "E2EFDA"
INPUT_FILL = "BF8F00"


def read_inputs(path):
    """{tab: [row dict]} for every row with something typed in a yellow column. Example rows (green) are skipped.
    Each row dict has all columns by header, plus '_row' and '_inputs' (the yellow headers)."""
    from openpyxl import load_workbook
    wb = load_workbook(path)
    out = {}
    for ws in wb.worksheets:
        hdr_row = next((r for r in (1, 2, 3) if any(ws.cell(r, j).value in ("Ref", "Shown as") for j in range(1, ws.max_column + 1))), None)
        if not hdr_row:
            continue
        hdr = [ws.cell(hdr_row, j).value for j in range(1, ws.max_column + 1)]
        inputs = [h for j, h in enumerate(hdr, 1) if h and (ws.cell(hdr_row, j).fill.fgColor.rgb or "").endswith(INPUT_FILL)]
        rows = []
        for r in range(hdr_row + 1, ws.max_row + 1):
            if (ws.cell(r, 1).fill.fgColor.rgb or "").endswith(EXAMPLE_FILL):
                continue
            row = {h: ws.cell(r, j).value for j, h in enumerate(hdr, 1) if h}
            if row.get("Ref") == "example":
                continue
            key = (ws.title, row.get("Ref") or row.get("Shown as"))
            # a clarification can answer a row the organiser left blank in the workbook
            if key in CLARIFICATIONS or any(row.get(h) not in (None, "") and str(row.get(h)).strip() for h in inputs):
                row["_row"], row["_inputs"] = r, inputs
                for k, v in CLARIFICATIONS.get(key, {}).items():
                    if k != "why":
                        row[k] = v
                if key in CLARIFICATIONS:
                    row["_clarified"] = CLARIFICATIONS[key]["why"]
                rows.append(row)
        out[ws.title] = rows
    return out

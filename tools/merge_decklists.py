"""Merge the photo-transcribed deck lists into the site data. Safe to run again.

Run after extract_xlsx.py:   python -I tools/merge_decklists.py

Deck-list entries with "reviewed": true (set by tools/apply_review.py from the organiser's review workbook) count as
high confidence whatever the transcriber's confidence was. "suggested": true entries (Claude's fixes, not yet approved)
keep their confidence. A deck's "removed", "resolved" and "pending" lists are the review's audit trail and are ignored.

Reads   data/events.json, data/cube.json, data/trophies.json, data/decklists/*.json,
        data/retired-meta.json (optional: category/type for cards that have left the cube)
Writes  data/events.json  standings gain cards[], basicEnergy, types[], tags[], trophy, unidentified
        data/cube.json    gains retired[] (cards no longer in the cube, so deck lists and history can link them)
        data/issues.json  adds deck-list problems for the Data Quality page
"""
import glob, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)
load = lambda name: json.load(open(P(name), encoding="utf-8"))
def dump(name, obj):
    with open(P(name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)

norm = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower().replace("é", "e").replace("’", "'")).strip("-")

cube = load("data/cube.json")
events = load("data/events.json")
trophies = load("data/trophies.json")
meta = load("data/retired-meta.json") if os.path.exists(P("data/retired-meta.json")) else {}
issues = [i for i in load("data/issues.json") if i.get("source") != "decklists"]
def issue(**kw):
    issues.append({"source": "decklists", **kw})

# ---------------------------------------------------------------- card index
by_norm = {norm(c["name"]): c["id"] for c in cube["cards"]}
ids = {c["id"] for c in cube["cards"]}

# where each retired card came and went, from the change log
history = {}
for ch in cube["changes"]:
    for n in ch["out"]:
        history.setdefault(norm(n), {"name": n, "events": []})["events"].append({"out": ch["title"], "afterEvent": ch["afterEvent"]})
    for n in ch["in"]:
        history.setdefault(norm(n), {"name": n, "events": []})["events"].append({"in": ch["title"], "afterEvent": ch["afterEvent"]})
banned = {norm(n) for n in cube["ban"]}

retired = {}
def retired_id(name):
    """Card id for a name that isn't in the current cube; creates a retired record the first time."""
    k = norm(name)
    m = meta.get(name) or next((v for kk, v in meta.items() if norm(kk) == k), None)
    if m and m.get("sameAs") and norm(m["sameAs"]) in by_norm:
        return by_norm[norm(m["sameAs"])]
    if k in retired:
        return retired[k]["id"]
    rid = slug(name)
    while rid in ids:
        rid += "-r"
    ids.add(rid)
    rec = {"id": rid, "name": history.get(k, {}).get("name", name), "retired": True}
    if m:
        rec.update({f: m[f] for f in ("category", "type", "stage", "rulebox", "url") if m.get(f)})
        if m.get("confidence") and m["confidence"] != "high":
            rec["metaConfidence"] = m["confidence"]
    if k in banned:
        rec["banned"] = True
    retired[k] = rec
    return rid

# every card that ever left the cube gets a record, even if no deck list mentions it
for k, h in history.items():
    if k not in by_norm:
        retired_id(h["name"])
for n in cube["ban"]:
    if norm(n) not in by_norm:
        retired_id(n)

# Names read correctly from a photo whose cube label is spelt differently in the spreadsheet.
NAME_FIXES = {"Drizzile": "Drizzle SSH 56/SHF SV026", "Nickit": "Nicket SHF 47"}

def card_id(name):
    name = NAME_FIXES.get(name, name)
    k = norm(name)
    if k in by_norm:
        return by_norm[k]
    return retired_id(name)

# ---------------------------------------------------------------- types from a deck's name
TYPE_WORDS = {
    "grass": "grass", "fire": "fire", "water": "water", "lightning": "lightning", "electric": "lightning",
    "psychic": "psychic", "psyhic": "psychic", "pyshic": "psychic", "fighting": "fighting", "dark": "darkness",
    "darkness": "darkness", "metal": "metal", "steel": "metal", "colorless": "colorless", "normal": "colorless",
    "dragon": "dragon", "dragons": "dragon", "fairy": "fairy",
}
TAG_WORDS = {"control": "control", "mill": "mill", "lock": "lock", "darklock": "lock", "box": "box",
             "turbo": "turbo", "techs": "techs", "lost": "lost-zone", "rainbow": "rainbow"}
CUBE_TYPES = {c["id"]: c.get("type") for c in cube["cards"]}

def label_types(label):
    words = re.findall(r"[a-z]+", label.lower())
    types = []
    for w in words:
        t = TYPE_WORDS.get(w)
        if w == "darklock":
            t = "darkness"
        if t and t not in types:
            types.append(t)
    tags = sorted({TAG_WORDS[w] for w in words if w in TAG_WORDS})
    return types, tags

def list_types(cards, energy):
    """Types from the deck itself: Basic Energy first, then the Pokémon."""
    e = [k.replace("dark", "darkness").replace("darknessness", "darkness") for k in (energy or {})]
    if e:
        e = list(dict.fromkeys(e))
        return e if len(e) <= 3 else []   # 4+ Basic Energy types: a rainbow deck (tagged below), no single type
    counts = {}
    for c in cards:
        t = CUBE_TYPES.get(c["id"]) or next((r.get("type") for r in retired.values() if r["id"] == c["id"]), None)
        if t and t != "colorless":
            counts[t] = counts.get(t, 0) + 1
    total = sum(counts.values())
    return [t for t, n in sorted(counts.items(), key=lambda x: -x[1]) if total and n / total >= 0.25][:3]

# Cards taken out of the draft and put in the free pile players grab from (like Basic Energy). From the draft
# after their removal they are recorded as freeEnergy on the deck, not as cube cards (no play/power stats).
FREE_POOL = ["Blend Energy GRPD", "Blend Energy WLFM"]
free_after = {}
for ch in cube["changes"]:
    for n in ch["out"]:
        if norm(n) in {norm(x) for x in FREE_POOL}:
            free_after[norm(n)] = ch["afterEvent"]

# ---------------------------------------------------------------- merge
TROPHY = {t["variant"]: t["id"] for t in trophies["cards"]}
lists = {}
for f in glob.glob(P("data", "decklists", "*.json")):
    d = json.load(open(f, encoding="utf-8"))
    lists[d["event"]] = d

for e in events["events"]:
    d = lists.get(e["date"])
    by_place = {x["place"]: x for x in (d or {}).get("decks", [])}
    used = {}
    for s in e["standings"]:
        for k in ("cards", "basicEnergy", "freeEnergy", "types", "tags", "trophy", "unidentified", "listed"):
            s.pop(k, None)
        x = by_place.get(s["place"])
        if x and x.get("player") != s["player"]:
            issue(kind="decklist-player-mismatch", event=e["date"], place=s["place"],
                  note=f"deck list says {x.get('player')}, standings say {s['player']}")
        cards = []
        if x:
            for c in x["cards"]:
                if c.get("trophy") or c["name"].lower().startswith("filbey"):
                    v = c.get("trophy", "unknown")
                    s["trophy"] = v
                    if v in TROPHY:
                        cards.append({"id": TROPHY[v], **({"c": c["confidence"][0]} if c.get("confidence", "high") != "high" and not c.get("reviewed") else {})})
                    continue
                fa = free_after.get(norm(c["name"]))
                if fa is not None and e["n"] > fa:
                    s.setdefault("freeEnergy", []).append({"name": c["name"], "count": c.get("count", 1)})
                    continue
                cid = card_id(c["name"])
                rec = {"id": cid}
                if c.get("count", 1) != 1:
                    rec["n"] = c["count"]
                if c.get("confidence", "high") != "high" and not c.get("reviewed"):
                    rec["c"] = c["confidence"][0]  # "m" or "l"; an entry the organiser approved/fixed counts as high
                cards.append(rec)
                if c.get("notInCube") and cid not in set(by_norm.values()) and norm(NAME_FIXES.get(c["name"], c["name"])) not in history:
                    issue(kind="not-in-cube", event=e["date"], player=s["player"], card=c["name"],
                          note="read from the photo, but not in the cube list or change log")
                used.setdefault(cid, []).append(s["player"])
            s["listed"] = True
            s["cards"] = cards
            if x.get("basicEnergy"):
                s["basicEnergy"] = x["basicEnergy"]
            if x.get("unidentified"):
                s["unidentified"] = len(x["unidentified"])
        types, tags = label_types(s.get("deck", ""))
        s["types"] = types or (list_types(cards, (x or {}).get("basicEnergy")) if x else [])
        if x and len((x.get("basicEnergy") or {})) > 3 and "rainbow" not in tags:
            tags = sorted(tags + ["rainbow"])
        if tags:
            s["tags"] = tags
    for cid, who in used.items():
        if len(who) > 1:
            issue(kind="same-card-two-decks", event=e["date"], card=cid,
                  note=f"one copy in the cube, but read in {len(who)} decks: {', '.join(who)}")

cube["retired"] = sorted(retired.values(), key=lambda r: r["name"].lower())
dump("data/cube.json", cube)
dump("data/events.json", events)
dump("data/issues.json", issues)

n_decks = sum(1 for e in events["events"] for s in e["standings"] if s.get("listed"))
n_cards = sum(len(s.get("cards", [])) for e in events["events"] for s in e["standings"])
print(f"decks listed {n_decks}  card entries {n_cards}  retired cards {len(retired)}  "
      f"issues {sum(1 for i in issues if i.get('source') == 'decklists')}")

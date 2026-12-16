"""Build data/cardtext.json: the printed text of every card the site knows.

Usage:  python -I tools/fetch_card_text.py [--only <id>] [--limit N] [--offline] [--no-api]

Sources, in order:
  1. pkmncards.com card pages. A card's `url` in data/cube.json (or data/retired-meta.json) is used
     when it is a /card/ page. When it is only an image (.../wp-content/uploads/....jpg), the card page
     is found from pkmncards' public sitemaps, which list each card page with its image. Cards with
     no URL are matched by name (and set code + number when the name has them) against the sitemaps.
  2. The public Pokemon TCG API (api.pokemontcg.io, no key) when no card page is found or it fails.

Politeness: robots.txt is checked first (search pages, /*?s=, are disallowed there, so they are
never used); one request at a time, ~1.75 s apart, generic User-Agent, no personal details.
Everything fetched is cached under tools/.cache/ (git-ignored), so a re-run never refetches a page.

Records are keyed by card id. Custom filbeys-cube-trophy-* cards are skipped (see data/trophies.json).
Re-running is safe: existing records in data/cardtext.json are kept unless re-parsed in this run.
"""
import argparse, difflib, html, json, os, re, sys, time, urllib.parse, urllib.request, urllib.robotparser
from datetime import datetime
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", ".cache")
PK_CACHE = os.path.join(CACHE, "pkmncards")
SM_CACHE = os.path.join(PK_CACHE, "sitemaps")
API_CACHE = os.path.join(CACHE, "ptcgapi")
OUT = os.path.join(ROOT, "data", "cardtext.json")
UA = "FilbeysCubeFanSite/1.0 (card text cache)"
DELAY = 1.75
PK = "https://pkmncards.com"
API = "https://api.pokemontcg.io/v2/cards"

# Names in the cube sheet that don't match the printed name (typos, or a symbol written as "<>").
NAME_FIXES = {
    "night strecher": "night stretcher",
    "gabodor": "garbodor",
    "whishcash": "whiscash",
    "wondrous labryinth": "wondrous labyrinth",
    "pokegear 3.0": "pokegear 3-0",
    "great ball (old)": "great ball",
    "rare candy (new)": "rare candy",
    "unit energy gfw": "unit energy grw",
    "unit energy mpl": "unit energy lpm",
    "battle compressor": "battle compressor team flare gear",
    "radiant sneasler": "radiant hisuian sneasler",
}
# A few hand-picked printings for cards whose sheet name carries no set/number and has
# several different printings with different text.
PICKS = {
    "radiant-charizard": PK + "/card/radiant-charizard-crown-zenith-crz-020/",  # the organiser's own example
    "machamp-prime": PK + "/card/machamp-triumphant-tm-95/",  # the Prime printing
    # the sheet's number doesn't exist in that set; these are the set's only printing of the name
    "crobat-bst-92": PK + "/card/crobat-battle-styles-bst-091/",
    "skeledirge-svi-83": PK + "/card/skeledirge-scarlet-violet-svi-038/",
}

TYPE_CODES = {"grass": "G", "fire": "R", "water": "W", "lightning": "L", "psychic": "P", "fighting": "F",
              "darkness": "D", "metal": "M", "colorless": "C", "dragon": "N", "fairy": "Y"}

# ---------------------------------------------------------------------------------------- fetch
_last = [0.0]
_stats = {"fetched": 0, "cached": 0}


def _get(url, accept="text/html"):
    """One polite GET; a timeout or 5xx is retried once after a longer pause."""
    status, body = _get_once(url, accept)
    if status == 0 or status >= 500:
        time.sleep(8)
        status, body = _get_once(url, accept)
    return status, body


def _get_once(url, accept):
    wait = _last[0] + DELAY - time.time()
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception as e:  # network error
        print(f"  ! {url}: {e}")
        return 0, ""
    finally:
        _last[0] = time.time()


def cached(path, url, offline=False, accept="text/html"):
    """Return the body of url, from cache when we have it. None if it can't be had."""
    if os.path.exists(path):
        _stats["cached"] += 1
        with open(path, encoding="utf-8") as f:
            return f.read()
    gone = path + ".404"  # remember pages that don't exist, so a re-run doesn't ask again
    if offline or os.path.exists(gone):
        return None
    status, body = _get(url, accept)
    if status != 200 or not body:
        print(f"  ! HTTP {status} for {url}")
        if status == 404:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(gone, "w").close()
        return None
    _stats["fetched"] += 1
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    return body


def check_robots():
    rp = urllib.robotparser.RobotFileParser()
    status, body = _get(PK + "/robots.txt", "text/plain")
    if status != 200:
        sys.exit(f"Could not read {PK}/robots.txt (HTTP {status}); stopping.")
    rp.parse(body.splitlines())
    for path in ("/card/radiant-charizard-crown-zenith-crz-020/", "/pkmn_card-sitemap.xml"):
        if not rp.can_fetch(UA, PK + path):
            sys.exit(f"robots.txt disallows {path}; stopping.")
    return rp


# ------------------------------------------------------------------------------- sitemap index
def slugify(s):
    s = s.lower().replace("é", "e").replace("’", "'").replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def img_key(url):
    """'https://i0.wp.com/pkmncards.com/wp-content/uploads/en_US-CZ-017-calyrex.jpg?fit=..' -> 'en_us-cz-017-calyrex'"""
    base = urllib.parse.urlparse(url).path.rsplit("/", 1)[-1].lower()
    return re.sub(r"\.(jpe?g|png|webp)$", "", base)


def load_sitemaps(offline):
    idx = cached(os.path.join(SM_CACHE, "sitemap_index.xml"), PK + "/sitemap_index.xml", offline)
    if not idx:
        return None
    by_img, urls = {}, []
    sets = []
    for loc in re.findall(r"<loc>([^<]+)</loc>", idx):
        name = loc.rsplit("/", 1)[-1]
        if not (name.startswith("pkmn_card-sitemap") or name.startswith("pkmn_set-sitemap")):
            continue
        body = cached(os.path.join(SM_CACHE, name), loc, offline)
        if not body:
            continue
        for block in re.findall(r"<url>(.*?)</url>", body, re.S):
            m = re.search(r"<loc>([^<]+)</loc>", block)
            if not m:
                continue
            u = html.unescape(m.group(1))
            if "/set/" in u:
                sets.append(u.rstrip("/").rsplit("/", 1)[-1])
                continue
            urls.append(u)
            for im in re.findall(r"<image:loc>([^<]+)</image:loc>", block):
                by_img.setdefault(img_key(html.unescape(im)), u)
    # split each card slug into name / set / code / number using the known set slugs
    sets.sort(key=len, reverse=True)
    cards = []
    for u in urls:
        slug = u.rstrip("/").rsplit("/", 1)[-1]
        m = re.match(r"(.+)-([a-z0-9]+)-([a-z0-9]+)$", slug)
        if not m:
            continue
        head, code, num = m.groups()
        name, setslug = head, ""
        for s in sets:
            if head.endswith("-" + s):
                name, setslug = head[: -len(s) - 1], s
                break
        cards.append({"url": u, "name": name, "set": setslug, "code": code, "num": num})
    by_slug = {u.rstrip("/").rsplit("/", 1)[-1]: u for u in urls}
    return {"by_img": by_img, "cards": cards, "by_slug": by_slug}


def norm_num(n):
    n = n.lower()
    m = re.match(r"([a-z]*)0*(\d+)([a-z]*)$", n)
    return f"{m.group(1)}{int(m.group(2))}{m.group(3)}" if m else n


PROMOISH = re.compile(r"promo|trainer-kit|mcdonald|league|battle-academy|world-championship|black-star|pop-series|futsal|trick-or-trade|first-partner|celebrations-classic|trading-card-game-classic|-energy$", re.I)


def split_name(name):
    """'Galarian Weezing SHF 42' -> ('galarian weezing', 'shf', '42'); 'Arezu' -> ('arezu', None, None)"""
    n = name.strip()
    n = re.sub(r"\s*<>\s*", " Prism Star ", n).strip()
    m = re.match(r"^(.*?)\s+([A-Z][A-Za-z]{1,4})\s+([A-Z]{0,4}\d+[a-z]?)(?:/.*)?$", n)
    if m:
        base, code, num = m.groups()
    else:
        m = re.match(r"^(.*?)\s+((?:SWSH|SM|XY|BW|DP|HGSS|SVP|NP|PR)\d+)$", n, re.I)
        if m:
            base, code, num = m.group(1), None, m.group(2)
        else:
            m = re.match(r"^(.*?)\s+(\d+[a-z]?)$", n)
            base, code, num = (m.group(1), None, m.group(2)) if m else (n, None, None)
    base = base.strip().lower()
    for bad, good in NAME_FIXES.items():
        if base == bad or base.startswith(bad + " "):
            base = good + base[len(bad):]
    return base, code, num


def resolve(card, sm, meta, skip_url=False):
    """Find a pkmncards card page for a cube card. Returns (url, how) or (None, why).
    skip_url: the card's own /card/ URL is broken (404), so look it up by name and number instead."""
    urls = [card.get("url") or "", (meta.get(card["name"]) or {}).get("url") or ""]
    for u in urls:
        if re.match(r"https?://pkmncards\.com/card/", u) and not skip_url:
            return u, "url"
    if sm is None:
        return None, "no sitemap"
    for u in urls:
        if "/wp-content/uploads/" in u:
            k = img_key(u)
            k2 = re.sub(r"-\d+x\d+$", "", k)
            for cand in (k, k2, re.sub(r"-\d$", "", k2), re.sub(r"-scaled$", "", k2)):
                if cand in sm["by_img"]:
                    return sm["by_img"][cand], "image"
            # old uploads are named after the card page: rockets-admin.-team-rocket-returns-rr-86.jpg
            s = slugify(k2)
            if s in sm["by_slug"]:
                return sm["by_slug"][s], "image"
    base, code, num = split_name(card["name"])
    bslug = slugify(base)
    pool = [c for c in sm["cards"] if c["name"] == bslug]
    if not pool:  # e.g. "Machamp Prime" is printed "Machamp", "Shaymin LV.X" -> "shaymin-lv-x"
        alt = re.sub(r"-(prime|legend)$", "", bslug)
        pool = [c for c in sm["cards"] if c["name"] == alt]
    if num:
        nn = norm_num(num)
        hit = [c for c in pool if norm_num(c["num"]) == nn and (not code or c["code"] == code.lower())]
        if not hit:
            hit = [c for c in pool if norm_num(c["num"]) == nn]
        if not hit and code:  # name typo, but set + number are good (only if the names are close)
            hit = [c for c in sm["cards"] if c["code"] == code.lower() and norm_num(c["num"]) == nn
                   and difflib.SequenceMatcher(None, c["name"], bslug).ratio() >= 0.75]
        if hit:
            same = not code or hit[0]["code"] == code.lower()
            return hit[0]["url"], "name+number" if same else f"name+number (set code {code} not found, used {hit[0]['code'].upper()})"
    alt = re.search(r"/\s*([A-Za-z]*\d+[a-z]?)\s*$", card["name"])  # "Marshadow SLG 49/SM85"
    if alt:
        hit = [c for c in pool if norm_num(c["num"]) == norm_num(alt.group(1))]
        if hit:
            return hit[0]["url"], "name+alt number"
    if card["id"] in PICKS:
        return PICKS[card["id"]], "pick"
    if len(pool) > 1:
        # an image URL often still carries the card number: .../rockets-admin.-team-rocket-returns-rr-86.jpg,
        # .../en_US-SWSH11-050-cramorant.jpg, or even .../130.jpg
        for u in urls:
            m = re.search(r"(?:^|[-_/])([a-z]{0,3}\d+[a-z]?)(?:-[a-z_]+)?\.(?:jpe?g|png|webp)", urllib.parse.urlparse(u).path.lower())
            if m:
                hit = [c for c in pool if norm_num(c["num"]) == norm_num(m.group(1))]
                if len(hit) > 1:
                    hit = [c for c in hit if c["set"] and c["set"].replace("-", "") in u.lower().replace("-", "")] or hit
                if len(hit) == 1:
                    return hit[0]["url"], "name+image number"
    if pool:
        main = [c for c in pool if c["set"] and not PROMOISH.search(c["set"])] or pool
        main = [c for c in main if c["num"].isdigit()] or main  # skip gallery / secret / "a" variants
        return main[-1]["url"], f"name-only ({len(pool)} printings)"
    return None, "no match"


# ---------------------------------------------------------------------------------- tiny DOM
VOID = {"br", "img", "input", "meta", "link", "hr", "source", "wbr", "area", "col", "embed"}


class Node:
    __slots__ = ("tag", "attrs", "kids", "parent")

    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.kids, self.parent = tag, dict(attrs or {}), [], parent

    def cls(self):
        return (self.attrs.get("class") or "").split()

    def find_all(self, pred):
        out = []
        for k in self.kids:
            if isinstance(k, Node):
                if pred(k):
                    out.append(k)
                out.extend(k.find_all(pred))
        return out

    def find(self, pred):
        r = self.find_all(pred)
        return r[0] if r else None

    def by_class(self, c, tag=None):
        return self.find(lambda n: c in n.cls() and (tag is None or n.tag == tag))

    def text(self):
        out = []
        for k in self.kids:
            if isinstance(k, str):
                out.append(k.replace("\n", " "))  # source newlines are just whitespace; <br> is the line break
            elif k.tag == "br":
                out.append("\n")
            else:
                out.append(k.text())
        return "".join(out)


class Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.kids.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.kids.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not None and n.tag != tag:
            n = n.parent
        if n is not None and n.parent is not None:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.kids.append(data)


def dom(fragment):
    b = Builder()
    b.feed(fragment)
    b.close()
    return b.root


# ------------------------------------------------------------------------------ parse a page
def clean(s):
    s = s.replace("\r", "").replace(" ", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r" *\n *", "\n", s)
    return s.strip()


TOKEN = re.compile(r"\{([A-Z+@*]+)\}")


def tokens(s):
    """'{R}{C}' -> ['R', 'C']; '{@}' (a free attack) -> []"""
    return [t for t in TOKEN.findall(s or "") if t != "@"]


def parse_date(s):
    s = s.replace("↘", "").strip()
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%Y"):
        try:
            d = datetime.strptime(s, fmt)
            return d.strftime("%Y-%m-%d") if fmt != "%Y" else d.strftime("%Y")
        except ValueError:
            pass
    return s or None


ABILITY_KINDS = ("Ability", "Poké-Power", "Poké-Body", "Poké Power", "Poké Body", "Pokémon Power",
                 "Ancient Trait", "VSTAR Power", "Held Item", "Tera")


def parse_pkmncards(page, url):
    i = page.find('<div class="card-tabs"')
    if i < 0:
        return None
    j = page.find('id="respond"', i)
    root = dom(page[i: j if j > 0 else i + 60000])
    tab = root.find(lambda n: n.tag == "div" and "tab" in n.cls() and "text" in n.cls())
    if tab is None:
        return None
    r = {"name": None, "hp": None, "types": [], "category": None, "subtypes": [], "stage": None,
         "evolvesFrom": None, "is": [], "abilities": [], "attacks": [], "weakness": [], "resistance": [],
         "retreat": None, "rules": [], "text": None, "set": None, "setCode": None, "number": None,
         "rarity": None, "illustrator": None, "released": None, "source": "pkmncards", "url": url}

    nhc = tab.by_class("name-hp-color")
    if nhc:
        n = nhc.by_class("name")
        r["name"] = clean(n.text()) if n else None
        hp = nhc.by_class("hp")
        if hp:
            m = re.search(r"\d+", hp.text())
            r["hp"] = int(m.group()) if m else None
        col = nhc.by_class("color")
        if col:
            r["types"] = tokens(col.text())

    tei = tab.by_class("type-evolves-is")
    if tei:
        t = tei.by_class("type")
        r["category"] = clean(t.text()).strip("()") if t else None  # "(Trainer)": old cards don't print it
        for x in tei.find_all(lambda n: n.tag == "span" and set(n.cls()) & {"sub-type", "trainer-type", "energy-type"}):
            r["subtypes"].append(clean(x.text()).strip("()"))
        st = tei.by_class("stage")
        if st:
            r["stage"] = clean(st.text())
        ev = tei.by_class("evolves")
        if ev:
            names = [clean(a.text()) for a in ev.find_all(lambda n: n.tag == "a")]
            txt = clean(ev.text())
            if "from" in txt.lower():
                r["evolvesFrom"] = names[0] if names else re.sub(r"(?i).*from\s*", "", txt)
        is_ = tei.by_class("is")
        if is_:
            r["is"] = [clean(a.text()) for a in is_.find_all(lambda n: n.tag == "a")] or [clean(re.sub(r"^is:\s*", "", is_.text()))]
        # anything not otherwise classed (fallback): "Trainer › Item" style plain text
        if not r["subtypes"]:
            raw = clean(tei.text())
            parts = [p.strip() for p in re.split(r"›|·", raw)]
            if r["category"] and r["category"] != "Pokémon":
                r["subtypes"] = [p for p in parts[1:] if p and not p.startswith("is:")]
        r["_tei"] = clean(tei.text())

    body = tab.find(lambda n: n.tag == "div" and n.cls() == ["text"])
    loose = []
    if body:
        for p in [k for k in body.kids if isinstance(k, Node)]:
            raw = clean(p.text())
            if not raw:
                continue
            first_a = p.find(lambda n: n.tag == "a")
            m = re.match(r"^([^\n⇢]{2,30}?)\s*⇢\s*([^\n]*)\n?(.*)$", raw, re.S)
            if m:
                r["abilities"].append({"kind": m.group(1).strip(), "name": m.group(2).strip(), "text": clean(m.group(3))})
                continue
            m = re.match(r"^((?:\{[A-Z+@]+\})*)\s*→\s*([^\n]*?)(?:\s*:\s*([^\n]*))?(?:\n(.*))?$", raw, re.S)
            if m:
                r["attacks"].append({"cost": tokens(m.group(1)), "name": m.group(2).strip(),
                                     "damage": (m.group(3) or "").strip() or None, "text": clean(m.group(4) or "") or None})
                continue
            loose.append(raw)
        if not body.find_all(lambda n: n.tag == "p"):
            raw = clean(body.text())
            if raw:
                loose = [raw]
    if loose:
        r["text"] = "\n".join(loose)

    wrr = tab.by_class("weak-resist-retreat")
    if wrr:
        for key, cname in (("weakness", "weak"), ("resistance", "resist")):
            s = wrr.by_class(cname)
            if s:
                raw = clean(re.sub(r"^(weak|resist):\s*", "", clean(s.text())))
                if raw and raw.lower() not in ("n/a", "none", "-"):
                    for typ, val in re.findall(r"\{([A-Z])\}\s*([×x+\-−]?\s*\d*)", raw):
                        r[key].append({"type": typ, "value": val.replace(" ", "") or None})
        s = wrr.by_class("retreat")
        if s:
            m = re.search(r"\d+", s.text())
            r["retreat"] = int(m.group()) if m else None

    rules = tab.by_class("rules")
    if rules:
        for x in rules.find_all(lambda n: "rule" in n.cls()):
            t = clean(re.sub(r"^·\s*", "", clean(x.text())))
            if t:
                r["rules"].append(t)

    il = tab.by_class("illus")
    if il:
        names = [clean(a.text()) for a in il.find_all(lambda n: n.tag == "a" and "/artist/" in n.attrs.get("href", ""))]
        r["illustrator"] = ", ".join(names) if names else clean(re.sub(r"^illus\.\s*", "", clean(il.text()))) or None

    rm = tab.by_class("release-meta")
    if rm:
        for sp in rm.find_all(lambda n: n.tag == "span"):
            title = sp.attrs.get("title", "")
            if title == "Set":
                r["set"] = clean(sp.text())
            elif title == "Set Abbreviation":
                r["setCode"] = clean(sp.text())
            elif title == "Date Released":
                r["released"] = parse_date(clean(sp.text()))
        num = rm.by_class("number")
        if num:
            r["number"] = clean(num.text())
        rar = rm.by_class("rarity")
        if rar:
            r["rarity"] = clean(rar.text())
    return r


# ------------------------------------------------------------------------- Pokemon TCG API
API_TYPES = {"Grass": "G", "Fire": "R", "Water": "W", "Lightning": "L", "Psychic": "P", "Fighting": "F",
             "Darkness": "D", "Metal": "M", "Colorless": "C", "Dragon": "N", "Fairy": "Y"}


def api_query(card):
    base, code, num = split_name(card["name"])
    name = base.replace(" prism star", "").replace('"', "")
    q = [f'name:"{name}"']
    if code:
        q.append(f"set.ptcgoCode:{code.upper()}")
    if num:
        q.append(f"number:{num.upper() if not num.isdigit() else num}")
    return " ".join(q)


def fetch_api(card, offline):
    q = api_query(card)
    path = os.path.join(API_CACHE, slugify(q)[:150] + ".json")
    url = API + "?" + urllib.parse.urlencode({"q": q, "pageSize": 20, "orderBy": "-set.releaseDate"})
    body = cached(path, url, offline, "application/json")
    if not body:
        return None
    try:
        data = json.loads(body).get("data") or []
    except ValueError:
        return None
    if not data:
        return None
    c = data[0]
    sym = lambda s: re.sub(r"\[([A-Za-z]+)\]", lambda m: "{" + API_TYPES.get(m.group(1), m.group(1)[0]) + "}", s or "")
    st = c.get("supertype", "")
    sub = c.get("subtypes") or []
    stages = {"Basic", "Stage 1", "Stage 2", "BREAK", "VMAX", "VSTAR", "Level-Up", "MEGA", "Restored", "Baby"}
    r = {"name": c.get("name"), "hp": int(c["hp"]) if str(c.get("hp", "")).isdigit() else None,
         "types": [API_TYPES.get(t, t[0]) for t in c.get("types") or []],
         "category": st, "subtypes": [s for s in sub if st != "Pokémon" or s not in stages],
         "stage": next((s for s in sub if s in stages), None) if st == "Pokémon" else None,
         "evolvesFrom": c.get("evolvesFrom"), "is": [],
         "abilities": [{"kind": a.get("type"), "name": a.get("name"), "text": sym(a.get("text"))} for a in c.get("abilities") or []],
         "attacks": [{"cost": [API_TYPES.get(x, x[0]) for x in a.get("cost") or [] if x != "Free"], "name": a.get("name"),
                      "damage": a.get("damage") or None, "text": sym(a.get("text")) or None} for a in c.get("attacks") or []],
         "weakness": [{"type": API_TYPES.get(w["type"], w["type"][0]), "value": w.get("value")} for w in c.get("weaknesses") or []],
         "resistance": [{"type": API_TYPES.get(w["type"], w["type"][0]), "value": w.get("value")} for w in c.get("resistances") or []],
         "retreat": c.get("convertedRetreatCost") if st == "Pokémon" else None,
         "rules": [], "text": None,
         "set": (c.get("set") or {}).get("name"), "setCode": (c.get("set") or {}).get("ptcgoCode"),
         "number": c.get("number"), "rarity": c.get("rarity"), "illustrator": c.get("artist"),
         "released": ((c.get("set") or {}).get("releaseDate") or "").replace("/", "-") or None,
         "source": "pokemontcg.io", "url": f"https://pokemontcg.io/card/{c.get('id')}" if c.get("id") else None}
    rules = [sym(x) for x in c.get("rules") or []]
    if st == "Pokémon":
        r["rules"] = rules
        if sub:
            r["is"] = [s for s in sub if s not in stages]
    else:
        # the API puts a Trainer/Energy's effect in rules[], followed by the generic reminder lines
        eff = [x for x in rules if not re.match(r"^(You may play only 1|You may play any number|This card stays in play|Attach .* to 1 of your Pokémon\.? You may play as many|ACE SPEC rule|You can't have more than 1 ACE SPEC)", x)]
        r["text"] = "\n".join(eff) or None
        r["rules"] = [x for x in rules if x not in eff]
    if len(data) > 1 and not (split_name(card["name"])[2]):
        r["_note"] = f"api: {len(data)} matches, took newest"
    return r


# ---------------------------------------------------------------------------------- tidy up
def finish(rec, card):
    """Drop internal keys, decide ok/partial."""
    rec.pop("_tei", None)
    note = rec.pop("_note", None)
    cat = (rec.get("category") or "").lower()
    missing = []
    if not rec.get("name"):
        missing.append("name")
    if not cat:
        missing.append("category")
    if cat.startswith("pok"):
        if rec.get("hp") is None and not any(s in (rec.get("subtypes") or []) for s in ("Restored",)):
            missing.append("hp")
        if not rec["attacks"] and not rec["abilities"] and not rec.get("text"):
            missing.append("attacks")
    elif cat in ("trainer", "energy"):
        if not rec.get("text") and not rec["attacks"] and not (cat == "energy" and "Basic" in (rec.get("subtypes") or [])):
            missing.append("text")
    rec["status"] = "partial" if missing else "ok"
    if missing:
        rec["missing"] = missing
    if note:
        rec["note"] = note
    return rec


def load_cards():
    with open(os.path.join(ROOT, "data", "cube.json"), encoding="utf-8") as f:
        cube = json.load(f)
    meta = {}
    p = os.path.join(ROOT, "data", "retired-meta.json")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            meta = json.load(f)
    cards = [c for c in (cube.get("cards") or []) + (cube.get("retired") or [])
             if not c["id"].startswith("filbeys-cube-trophy")]
    return cards, meta


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", action="append", help="card id (repeatable)")
    ap.add_argument("--limit", type=int, help="process at most N cards")
    ap.add_argument("--offline", action="store_true", help="use the cache only, never fetch")
    ap.add_argument("--no-api", action="store_true", help="don't fall back to the Pokemon TCG API")
    ap.add_argument("--dry", action="store_true", help="print records, don't write data/cardtext.json")
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    cards, meta = load_cards()
    if a.only:
        cards = [c for c in cards if c["id"] in a.only]
        if not cards:
            sys.exit(f"no card with id {a.only}")
    if a.limit:
        cards = cards[: a.limit]

    if not a.offline:
        check_robots()
    sm = load_sitemaps(a.offline)

    out = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            out = json.load(f).get("cards", {})

    res = {"ok": [], "partial": [], "failed": [], "nameOnly": []}
    for n, card in enumerate(cards, 1):
        url, how = resolve(card, sm, meta)
        rec = None
        if url:
            slug = url.rstrip("/").rsplit("/", 1)[-1]
            page = cached(os.path.join(PK_CACHE, slug + ".html"), url, a.offline)
            if page:
                try:
                    rec = parse_pkmncards(page, url)
                except Exception as e:
                    print(f"  ! parse error {card['id']}: {e}")
        if rec is None and how == "url" and sm is not None:  # the organiser's link is broken: look it up
            url2, how2 = resolve(card, sm, meta, skip_url=True)
            if url2 and url2 != url:
                how = f"{how2} (card url is broken)"
                slug = url2.rstrip("/").rsplit("/", 1)[-1]
                page = cached(os.path.join(PK_CACHE, slug + ".html"), url2, a.offline)
                rec = parse_pkmncards(page, url2) if page else None
        if rec is None and not a.no_api:
            try:
                rec = fetch_api(card, a.offline)
            except Exception as e:
                print(f"  ! api error {card['id']}: {e}")
        if rec is None:
            res["failed"].append(card["id"])
            print(f"[{n}/{len(cards)}] {card['id']}: FAILED ({how})")
            continue
        rec = finish(rec, card)
        rec["match"] = how if rec["source"] == "pkmncards" else "api"
        if how.startswith("name-only"):
            res["nameOnly"].append(card["id"])
        res[rec["status"]].append(card["id"])
        out[card["id"]] = rec
        print(f"[{n}/{len(cards)}] {card['id']}: {rec['status']} via {rec['source']} ({rec['match']})"
              + (f" missing {rec['missing']}" if rec.get("missing") else ""))
        if a.dry:
            print(json.dumps(rec, ensure_ascii=False, indent=1))

    if not a.dry:
        ordered = {k: out[k] for k in sorted(out)}
        doc = {"source": "pkmncards.com card pages (fallback: api.pokemontcg.io); built by tools/fetch_card_text.py",
               "built": datetime.now().strftime("%Y-%m-%d"), "cards": ordered}
        # one card per line: small enough to load on the card page, and diffs stay readable
        lines = [f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(",", ":"))}' for k, v in ordered.items()]
        head = json.dumps({k: v for k, v in doc.items() if k != "cards"}, ensure_ascii=False)[:-1]
        with open(OUT, "w", encoding="utf-8", newline="\n") as f:
            f.write(head + ', "cards": {\n' + ",\n".join(lines) + "\n}}\n")

    print("\nSummary")
    print(f"  pages fetched: {_stats['fetched']}, served from cache: {_stats['cached']}")
    for k in ("ok", "partial", "failed"):
        print(f"  {k}: {len(res[k])}" + (f"  {res[k]}" if k != "ok" and res[k] else ""))
    if res["nameOnly"]:
        print(f"  matched by name only (printing guessed; give these a card URL): {len(res['nameOnly'])}  {res['nameOnly']}")


if __name__ == "__main__":
    main()

"""Build img/cards/ and data/images.json: our own resized copies of the card scans.

Usage:  python -I tools/cache_card_images.py [--only <id>] [--limit N] [--offline] [--dry-run]

Each card's scan is downloaded ONCE from the image URL the repo already lists, then resized into two WebP files:
  img/cards/s/<id>.webp   ~245 px wide, quality 78  (grids and tiles)
  img/cards/l/<id>.webp   ~600 px wide, quality 82  (card popup, card page, hover preview)
and recorded in data/images.json, which index.html uses (pkmncards stays the fallback when a file is missing).

Which URL: the same rule as cardImage() in index.html. A card's own `url` in data/cube.json wins when it is an image
file; otherwise data/cardtext.json "img". cube.json's cards[] and retired[] are both covered; custom Trophy cards
(filbeys-cube-trophy-*) have no scan and are skipped. Jetpack proxy links (https://i0.wp.com/pkmncards.com/...?fit=..)
are fetched from the original https://pkmncards.com/wp-content/uploads/... file instead.

Politeness: robots.txt is read first for every host and obeyed; only the listed image files are fetched (no crawling,
no search, no card pages); one request at a time, at least 2.5 s apart, generic User-Agent with no personal details.
A 429, a 5xx or a network error waits 60 s, then 120 s; after 3 failures the URL is skipped and logged. A 404 is
skipped at once and remembered, so a re-run doesn't ask again.

Raw downloads are cached under tools/.cache/img/ (git-ignored), so a re-run resumes where it stopped and never
downloads a file twice. A re-run only does cards that have no local image yet (or whose source URL has changed):
that's how new cards are added. Failures from the last run are in tools/.cache/img/failed.json.
"""
import argparse, hashlib, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request, urllib.robotparser
from datetime import date

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is needed: pip install pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", ".cache", "img")
CUBE = os.path.join(ROOT, "data", "cube.json")
TEXT = os.path.join(ROOT, "data", "cardtext.json")
OUT = os.path.join(ROOT, "data", "images.json")
IMG_DIR = "img/cards"   # relative to the site root, as written into images.json
UA = "FilbeysCubeFanSite/1.0 (one-time image cache)"
DELAY = 2.5             # seconds between any two requests
BACKOFF = 60            # first wait after a 429 / 5xx / network error; doubles each time
TRIES = 3               # failures before a URL is skipped
SIZES = {"s": (245, 78), "l": (600, 82)}   # name: (width px, WebP quality)
IMAGE_RE = re.compile(r"\.(jpe?g|png|webp)(\?|$)", re.I)   # same test as cardImage() in index.html
TROPHY = "filbeys-cube-trophy-"


# ------------------------------------------------------------------------------------ names
def safe_id(card_id):
    """A card id as a file name: lower case, only a-z 0-9 and '-'. index.html never builds paths itself; it reads
    them from data/images.json, so this is the one place the mapping is made."""
    s = re.sub(r"[^a-z0-9-]+", "-", str(card_id).lower())
    return re.sub(r"-{2,}", "-", s).strip("-") or "card"


def fetch_url(url):
    """The URL we actually download: Jetpack proxy (i0/i1/i2.wp.com) links go to the original file, and pkmncards
    upload links lose their resize query string. Anything else is fetched as written."""
    p = urllib.parse.urlsplit(url.strip())
    if re.fullmatch(r"i\d\.wp\.com", p.netloc, re.I):
        host, _, path = p.path.lstrip("/").partition("/")
        return f"https://{host}/{path}"
    if p.netloc.lower() in ("pkmncards.com", "www.pkmncards.com") and p.path.startswith("/wp-content/uploads/"):
        return f"https://pkmncards.com{p.path}"
    return url.strip()


def cache_name(url):
    """File name in tools/.cache/img/ for a download URL: the original file name, with a short hash in front for
    anything not on pkmncards (other hosts can reuse names like 130.jpg)."""
    p = urllib.parse.urlsplit(url)
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", p.path.rsplit("/", 1)[-1]) or "image"
    if p.netloc != "pkmncards.com":
        base = hashlib.sha1(url.encode()).hexdigest()[:10] + "-" + base
    return base


# ------------------------------------------------------------------------------------- plan
def card_sources():
    """{card id: original image url}, picked the way index.html's cardImage() picks."""
    with open(CUBE, encoding="utf-8") as f:
        cube = json.load(f)
    with open(TEXT, encoding="utf-8") as f:
        text = json.load(f).get("cards", {})
    cards = list(cube.get("cards", [])) + list(cube.get("retired", []))
    seen, out = set(), {}
    for c in cards:
        cid = c.get("id")
        if not cid or cid in seen:
            continue
        seen.add(cid)
        if cid.startswith(TROPHY) or c.get("category") == "trophy":
            continue
        u = c.get("url") or ""
        src = u if IMAGE_RE.search(u) else (text.get(cid) or {}).get("img")
        if src:
            out[cid] = src
    for cid, t in text.items():   # anything cardtext.json knows that cube.json doesn't (none today)
        if cid not in seen and not cid.startswith(TROPHY) and t.get("img"):
            out[cid] = t["img"]
    return out


# ------------------------------------------------------------------------------------ fetch
_last = [0.0]
_stats = {"requests": 0, "fetched": 0, "cached": 0, "failed": 0}
_robots = {}


def _request(url, accept):
    """One GET, spaced at least DELAY after the previous one. Returns (status, body bytes, retry-after seconds)."""
    wait = _last[0] + DELAY - time.time()
    if wait > 0:
        time.sleep(wait)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    _stats["requests"] += 1
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read(), 0
    except urllib.error.HTTPError as e:
        ra = e.headers.get("Retry-After", "") if e.headers else ""
        return e.code, b"", int(ra) if ra.isdigit() else 0
    except Exception as e:   # network error, timeout
        print(f"  ! {url}: {e}")
        return 0, b"", 0
    finally:
        _last[0] = time.time()


def polite_get(url, accept):
    """GET with back-off: a 429 / 5xx / network error waits 60 s, then 120 s, ... up to TRIES failures.
    Returns (status, body); status is the last one seen."""
    pause = BACKOFF
    for attempt in range(1, TRIES + 1):
        status, body, retry_after = _request(url, accept)
        if status == 200 or (status and status < 500 and status != 429):
            return status, body
        if attempt == TRIES:
            break
        w = max(pause, retry_after)
        print(f"  … HTTP {status or 'error'} for {url}; waiting {w} s (try {attempt}/{TRIES})")
        time.sleep(w)
        pause *= 2
    return status, b""


def allowed(url):
    """robots.txt for the URL's host (read once per run, before anything else on that host)."""
    p = urllib.parse.urlsplit(url)
    host = f"{p.scheme}://{p.netloc}"
    if host not in _robots:
        status, body = polite_get(host + "/robots.txt", "text/plain")
        rp = urllib.robotparser.RobotFileParser()
        if status == 200:
            rp.parse(body.decode("utf-8", "replace").splitlines())
        elif status in (401, 403):
            rp.disallow_all = True
        elif 400 <= status < 500:
            rp.allow_all = True   # no robots.txt: everything allowed (the standard rule)
        else:
            sys.exit(f"Could not read {host}/robots.txt (HTTP {status}); stopping.")
        _robots[host] = rp
        print(f"  robots.txt for {p.netloc}: HTTP {status}")
    return _robots[host].can_fetch(UA, url)


def raw_image(url, offline):
    """Path of the cached original for url, downloading it if needed. None (with a reason) if it can't be had."""
    path = os.path.join(CACHE, cache_name(url))
    if os.path.exists(path):
        _stats["cached"] += 1
        return path, None
    if os.path.exists(path + ".404"):
        return None, "404 (remembered)"
    if offline:
        return None, "not cached (offline)"
    if not allowed(url):
        return None, "disallowed by robots.txt"
    status, body = polite_get(url, "image/webp,image/jpeg,image/png,image/*;q=0.8")
    if status != 200 or not body:
        if status in (404, 410):
            open(path + ".404", "w").close()
        return None, f"HTTP {status or 'error'}"
    try:
        Image.open(io.BytesIO(body)).verify()
    except Exception:
        return None, "not an image"
    with open(path + ".part", "wb") as f:   # written whole, then renamed: an interrupted run leaves no half file
        f.write(body)
    replace(path + ".part", path)
    _stats["fetched"] += 1
    return path, None


# ----------------------------------------------------------------------------------- resize
def replace(src, dst):
    """os.replace, retried briefly: on Windows a file watcher or virus scanner can hold a file just written."""
    for i in range(10):
        try:
            return os.replace(src, dst)
        except PermissionError:
            if i == 9:
                raise
            time.sleep(0.5 * (i + 1))


def make_webp(raw_path, out_path, width, quality):
    with Image.open(raw_path) as im:
        im.load()
        alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
        im = im.convert("RGBA" if alpha else "RGB")
        if im.width > width:   # never upscale
            im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        im.save(out_path + ".part", "WEBP", quality=quality, method=6)
    replace(out_path + ".part", out_path)


# ------------------------------------------------------------------------------------ write
def load_manifest():
    try:
        with open(OUT, encoding="utf-8") as f:
            return json.load(f).get("cards", {})
    except (FileNotFoundError, ValueError):
        return {}


def write_manifest(cards):
    """data/images.json, one card per line (like data/cardtext.json)."""
    lines = [f"  {json.dumps(k)}: {json.dumps(cards[k], ensure_ascii=False, separators=(',', ':'))}" for k in sorted(cards)]
    head = json.dumps({"built": date.today().isoformat(), "source": "pkmncards.com"})[:-1]
    with open(OUT + ".part", "w", encoding="utf-8", newline="\n") as f:
        f.write(head + ', "cards": {\n' + ",\n".join(lines) + "\n}}\n")
    replace(OUT + ".part", OUT)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", action="append", help="just this card id (repeatable)")
    ap.add_argument("--limit", type=int, help="stop after N cards that need work")
    ap.add_argument("--offline", action="store_true", help="use cached downloads only; no network")
    ap.add_argument("--dry-run", action="store_true", help="list what would be fetched; no network, no writes")
    a = ap.parse_args()

    os.makedirs(CACHE, exist_ok=True)
    sources = card_sources()
    if a.only:
        missing = [i for i in a.only if i not in sources]
        if missing:
            sys.exit(f"No scan URL for: {', '.join(missing)}")
        sources = {i: sources[i] for i in a.only}

    manifest = load_manifest()
    # paths are made from safe_id(); two ids must never map to the same file
    by_file = {}
    for cid in load_manifest().keys() | sources.keys():
        other = by_file.setdefault(safe_id(cid), cid)
        if other != cid:
            sys.exit(f"Card ids {other!r} and {cid!r} would share the file name {safe_id(cid)!r}; stopping.")

    def done(cid, src):
        e = manifest.get(cid)
        return bool(e) and e.get("src") == src and all(os.path.exists(os.path.join(ROOT, e[k])) for k in SIZES)

    todo = [(cid, src) for cid, src in sorted(sources.items()) if not done(cid, src)]
    n_done = len(sources) - len(todo)
    if a.limit is not None:
        todo = todo[: a.limit]
    urls = {fetch_url(src) for _, src in todo}
    to_download = sorted(u for u in urls if not os.path.exists(os.path.join(CACHE, cache_name(u)))
                         and not os.path.exists(os.path.join(CACHE, cache_name(u)) + ".404"))
    print(f"{len(sources)} cards with a scan; {n_done} already done; "
          f"{len(todo)} to do; {len(to_download)} files to download (~{len(to_download) * DELAY / 60:.0f} min at {DELAY} s each)")
    if a.dry_run:
        for u in to_download:
            print("  " + u)
        return

    t0, failed = time.time(), {}
    try:
        for n, (cid, src) in enumerate(todo, 1):
            url = fetch_url(src)
            raw, why = raw_image(url, a.offline)
            if not raw:
                failed[cid] = {"src": src, "url": url, "why": why}
                _stats["failed"] += 1
                print(f"  ! {cid}: {why} ({url})")
                continue
            entry = {}
            for k, (w, q) in SIZES.items():
                rel = f"{IMG_DIR}/{k}/{safe_id(cid)}.webp"
                make_webp(raw, os.path.join(ROOT, *rel.split("/")), w, q)
                entry[k] = rel
            entry["src"] = src
            manifest[cid] = entry
            if n % 25 == 0:
                write_manifest(manifest)   # so a stopped run keeps its progress
                print(f"  {n}/{len(todo)} · {time.time() - t0:.0f} s · {_stats['requests']} requests")
    finally:
        write_manifest(manifest)
        with open(os.path.join(CACHE, "failed.json"), "w", encoding="utf-8") as f:
            json.dump(failed, f, indent=1, ensure_ascii=False)

    total = sum(os.path.getsize(os.path.join(dp, fn)) for dp, _, fns in os.walk(os.path.join(ROOT, *IMG_DIR.split("/"))) for fn in fns)
    print(f"Done in {time.time() - t0:.0f} s: {_stats['requests']} requests, {_stats['fetched']} downloaded, "
          f"{_stats['cached']} from cache, {_stats['failed']} failed. {len(manifest)} cards in data/images.json; "
          f"img/cards/ is {total / 1e6:.1f} MB.")
    for cid, f in failed.items():
        print(f"  failed: {cid}: {f['why']} ({f['url']})")


if __name__ == "__main__":
    main()

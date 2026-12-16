"""Add a scan URL ("img") to data/cardtext.json for cards whose cube.json url is a card page, not an image.

pkmncards' public sitemaps list each card page with its image, so this needs only the ~22 sitemap files
(fetched politely and cached by fetch_card_text.py's helpers). Safe to re-run.
"""
import json, os, sys, html
sys.path.insert(0, os.path.dirname(__file__))
import fetch_card_text as F

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
p = os.path.join(ROOT, "data", "cardtext.json")
doc = json.load(open(p, encoding="utf-8"))
F.check_robots()
idx = F.cached(os.path.join(F.SM_CACHE, "sitemap_index.xml"), F.PK + "/sitemap_index.xml", False)
page_img = {}
import re
for loc in re.findall(r"<loc>([^<]+)</loc>", idx or ""):
    name = loc.rsplit("/", 1)[-1]
    if not name.startswith("pkmn_card-sitemap"):
        continue
    body = F.cached(os.path.join(F.SM_CACHE, name), loc, False) or ""
    for block in re.findall(r"<url>(.*?)</url>", body, re.S):
        m = re.search(r"<loc>([^<]+)</loc>", block); ims = re.findall(r"<image:loc>([^<]+)</image:loc>", block)
        if m and ims:
            page_img[html.unescape(m.group(1)).rstrip("/")] = html.unescape(ims[0])
n = miss = 0
for cid, r in doc["cards"].items():
    u = (r.get("url") or "").rstrip("/")
    if u in page_img:
        if r.get("img") != page_img[u]: r["img"] = page_img[u]; n += 1
    elif not r.get("img"):
        miss += 1
# keep the one-card-per-line layout
lines = ",\n".join(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False, separators=(',', ':'))}" for k, v in doc["cards"].items())
head = {k: v for k, v in doc.items() if k != "cards"}
out = json.dumps(head, ensure_ascii=False)[:-1] + ', "cards": {\n' + lines + "\n}}\n"
with open(p, "w", encoding="utf-8", newline="") as f: f.write(out)
print(f"img added/updated: {n}; cards with no sitemap image: {miss}")

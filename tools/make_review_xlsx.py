"""Build the organiser's data-review workbook from the current data.

Usage:  python -I tools/make_review_xlsx.py [output.xlsx] [--carry previous.xlsx ...]
Default output: review/Filbey's Cube - Data Review.xlsx (git-ignored).
Carry-over: everything typed in the yellow columns of the previous workbook (by default the output file itself,
read before it is overwritten, plus any --carry files) is copied onto the same rows (matched by Ref), so no answer
is lost. Rows with an answer that tools/apply_review.py has applied go into a collapsed "Done" group at the bottom
of each tab. Rows it couldn't apply stay in the open part with a Status that says why.

Tabs: How to use · Summary · Card Issues · Unreadable Cards · Deck Cards · Decks · Players · Drafts · Card Links.
Yellow columns are for the organiser; everything else is data. The hidden "Ref" column lets apply_review.py match
each row to the data. "Claude's suggestion" marks fixes Claude made from the photos, waiting for an Approve.
"""
import json, os, re, sys
from urllib.parse import quote
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import Outline

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from review_common import Cube, DEFAULT_WORKBOOK, ROOT, clean, decklists, norm, read_inputs, unread_ref

argv = sys.argv[1:]
carry_paths = [argv[i + 1] for i, a in enumerate(argv) if a == "--carry" and i + 1 < len(argv)]
pos = [a for i, a in enumerate(argv) if not a.startswith("--") and (i == 0 or argv[i - 1] != "--carry")]
OUT = pos[0] if pos else DEFAULT_WORKBOOK
load = lambda p: json.load(open(os.path.join(ROOT, p), encoding="utf-8"))

C = Cube()
cube, events, trophies = C.cube, C.events, C.trophies
issues = load("data/issues.json")
cards = {c["id"]: c for c in cube["cards"] + cube.get("retired", [])}
for t in trophies["cards"]:
    cards[t["id"]] = {**t, "category": "trophy"}
lists = {date: {x["place"]: x for x in d["decks"]} for date, (_, d) in decklists().items()}

# ---------------------------------------------------------------- carried-over answers
CARRY = {}   # (tab, ref) -> {input header: value}
for path in ([OUT] if os.path.exists(OUT) else []) + carry_paths:
    for tab, rows in read_inputs(path).items():
        for r in rows:
            key = (tab, r.get("Ref") or r.get("Shown as"))
            vals = {h: r[h] for h in r["_inputs"] if r.get(h) not in (None, "")}
            CARRY.setdefault(key, {}).update({k: v for k, v in vals.items() if k not in CARRY.get(key, {})})
used_carry = set()


def carried(tab, ref, header):
    v = CARRY.get((tab, ref), {}).get(header)
    if v is not None:
        used_carry.add((tab, ref))
    return v


def has_carry(tab, ref):
    return bool(CARRY.get((tab, ref)))


def card_for(name):
    return C.card_rec(name)


def card_link(c, name):
    if c and c.get("url"):
        return c["url"]
    return "https://pkmncards.com/?s=" + quote(re.sub(r" ACE SPEC$", "", (c or {}).get("name", name)))


def photo_link(path):
    # relative to the workbook in review/, so links survive the repo moving (absolute paths broke when the
    # generator ran from a temporary worktree)
    return quote(os.path.relpath(os.path.join(ROOT, path), os.path.join(ROOT, "review")).replace("\\", "/"), safe="/.") if path else None


CAT = {"pokemon": "Pokémon", "supporter": "Supporter", "item": "Item", "stadium": "Stadium", "tool": "Tool",
       "special-energy": "Special Energy", "ace-spec": "ACE SPEC", "trophy": "Trophy (custom)"}
CONF = {"high": "High", "medium": "Medium", "low": "Low"}

# ---------------------------------------------------------------- styles
F = "Arial"
H_FILL, IN_FILL, EX_FILL = PatternFill("solid", fgColor="1F3A68"), PatternFill("solid", fgColor="FFF2CC"), PatternFill("solid", fgColor="E2EFDA")
SUG_FILL, DONE_FILL = PatternFill("solid", fgColor="DDEBF7"), PatternFill("solid", fgColor="D9D9D9")
H_FONT, BODY, LINK, BOLD = Font(name=F, bold=True, color="FFFFFF"), Font(name=F, size=10), Font(name=F, size=10, color="0563C1", underline="single"), Font(name=F, size=10, bold=True)
THIN = Border(bottom=Side(style="thin", color="D9D9D9"))
WRAP = Alignment(wrap_text=True, vertical="top")

wb = Workbook()
wb._named_styles["Normal"].font = Font(name=F, size=10)   # empty cells too: Arial throughout
LAYOUT = {}   # tab -> {"first": first data row, "last": last row, "col": {header: letter}}


def sheet(title, cols, rows, inputs=(), lists_=None, example=None, note=None, key="Ref"):
    """cols: [(header, width)]; rows: list of lists (a value may be ("link", text, url)); inputs: input column headers.
    Inputs carried over from the previous workbook are filled in here; rows where row[-1] (the hidden 'done' flag)
    is true go into a collapsed outline group at the bottom."""
    ws = wb.create_sheet(title)
    heads = [c[0] for c in cols]
    kj = heads.index(key)
    start = 1
    if note:
        ws.cell(1, 1, note).font = Font(name=F, size=10, italic=True, color="595959")
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(cols))
        ws.row_dimensions[1].height = 30
        ws.cell(1, 1).alignment = WRAP
        start = 2
    for j, (h, w) in enumerate(cols, 1):
        c = ws.cell(start, j, h)
        fill = PatternFill("solid", fgColor="BF8F00") if h in inputs else (PatternFill("solid", fgColor="2F75B5") if h.startswith("Claude") or h.startswith("Why") else H_FILL)
        c.font, c.fill, c.alignment = H_FONT, fill, Alignment(wrap_text=True, vertical="center")
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.row_dimensions[start].height = 32
    for r in rows:   # fill carried-over answers
        ref = r[kj]
        for j, h in enumerate(heads):
            if h in inputs and r[j] in (None, ""):
                r[j] = carried(title, ref, h)
    open_rows = [r[:-1] for r in rows if not r[-1]]
    done_rows = [r[:-1] for r in rows if r[-1]]

    def write(i, r):
        for j, v in enumerate(r, 1):
            c = ws.cell(i, j)
            if isinstance(v, tuple) and v and v[0] == "link":
                c.value = v[1]
                if v[2]:
                    c.hyperlink, c.font = v[2], LINK
                else:
                    c.font = BODY
            else:
                c.value, c.font = v, BODY
            c.alignment, c.border = WRAP, THIN
            h = cols[j - 1][0]
            if h in inputs:
                c.fill = IN_FILL
            elif (h.startswith("Claude") or h.startswith("Why")) and v:
                c.fill = SUG_FILL

    i = start + 1
    if example:
        write(i, example)
        for j in range(1, len(cols) + 1):
            ws.cell(i, j).fill = EX_FILL
            ws.cell(i, j).font = Font(name=F, size=10, italic=True, color="375623")
        i += 1
    first = i
    for r in open_rows:
        write(i, r); i += 1
    if done_rows:
        c = ws.cell(i, 1, f"Done: {len(done_rows)} row(s) you've already answered. Click the + at the left edge (or the 2 at the top left) to show them.")
        c.font = Font(name=F, size=10, bold=True, color="404040")
        for j in range(1, len(cols) + 1):
            ws.cell(i, j).fill = DONE_FILL
        ws.merge_cells(start_row=i, start_column=1, end_row=i, end_column=min(len(cols), 8))
        i += 1
        for r in done_rows:
            write(i, r)
            ws.row_dimensions[i].outlineLevel = 1
            ws.row_dimensions[i].hidden = True
            i += 1
        ws.sheet_properties.outlinePr = Outline(summaryBelow=False, summaryRight=False)
    last = max(i - 1, first)
    ws.freeze_panes = ws.cell(start + 1, 1)
    ws.auto_filter.ref = f"A{start}:{get_column_letter(len(cols))}{max(first + len(open_rows) - 1, start + 1)}"
    for h, options in (lists_ or {}).items():
        j = heads.index(h) + 1
        dv = DataValidation(type="list", formula1='"' + ",".join(options) + '"', allow_blank=True)
        dv.add(f"{get_column_letter(j)}{start + 1}:{get_column_letter(j)}{last + 200}")
        ws.add_data_validation(dv)
    if "Ref" in heads:
        ws.column_dimensions[get_column_letter(heads.index("Ref") + 1)].hidden = True
    LAYOUT[title] = {"first": first, "last": last, "col": {h: get_column_letter(j) for j, h in enumerate(heads, 1)},
                     "open": len(open_rows), "done": len(done_rows)}
    return ws


DECISIONS = ["Approve", "Fix", "Remove"]

# ---------------------------------------------------------------- rows
dupes = {}  # (date, card id) -> players
for i in issues:
    if i["kind"] == "same-card-two-decks":
        dupes[(i["event"], i["card"])] = i["note"].split(": ", 1)[-1]


def suggestion_text(c, removed):
    if not c.get("suggested"):
        return "", ""
    if removed:
        return f"Remove: not a {c['name']}", c.get("suggestReason", "")
    if c.get("fromUnidentified") and not c.get("was"):
        return f"{c['name']} (an unreadable card)", c.get("suggestReason", "")
    return c["name"], c.get("suggestReason", "")


def status_of(c, removed):
    r = c.get("review", {})
    if c.get("suggested"):
        return "Claude's suggestion: please Approve or Fix"
    if removed:
        return "Removed by you" if c.get("reviewed") else "Removed"
    if r.get("decision") == "Fix":
        return f"Fixed by you (was {c['was']})" if c.get("was") else "Confirmed by you"
    if c.get("reviewed"):
        return "Approved by you"
    return ""


card_rows, deck_rows, unread_rows, deck_card_rows = [], [], [], []
for e in events:
    for s in e["standings"]:
        x = lists.get(e["date"], {}).get(s["place"])
        photo = ("link", "photo", photo_link(s.get("photoFile")))
        low = med = 0
        entries = [(c, False) for c in (x or {}).get("cards", [])] + [(c, True) for c in (x or {}).get("removed", [])]
        for c, removed in entries:
            card = card_for(c["name"]) if not c.get("trophy") else cards.get(f"filbeys-cube-trophy-{c['trophy']}")
            cid = (card or {}).get("id", "")
            label = card["name"] if card else c["name"]
            conf = c.get("confidence", "high")
            if not removed:
                low += conf == "low" and not c.get("reviewed"); med += conf == "medium" and not c.get("reviewed")
            dup = dupes.get((e["date"], cid)) if not removed else None
            ref = c.get("ref") or f"{e['date']}|{s['place']}|{cid or c['name']}"
            sug, why = suggestion_text(c, removed)
            status = status_of(c, removed)
            shown_conf = "Reviewed" if c.get("reviewed") else CONF.get(conf, conf)
            if not removed or c.get("suggested") or has_carry("Deck Cards", ref):
                done = has_carry("Deck Cards", ref) and bool(c.get("review"))
                deck_card_rows.append([e["date"], s["place"], s["player"], s.get("deck", ""), CAT.get((card or {}).get("category"), "?"),
                                       ("link", label, card_link(card, label)), shown_conf, status, c.get("read", ""), c.get("note", ""),
                                       sug, why, photo, None, None, None, ref, done])
            why_issue = [w for w, on in (("Claude's suggestion", bool(sug)), ("Low confidence", conf == "low" and not c.get("reviewed") and not removed),
                                         ("Same card in 2+ decks", bool(dup)), ("Not in the cube list", c.get("notInCube") and not card)) if on]
            worked = has_carry("Card Issues", ref)
            if why_issue or worked:
                was = c.get("was") or ("(unreadable card)" if c.get("fromUnidentified") and c.get("suggested") else label)
                card_rows.append([" + ".join(why_issue) or "Answered", e["date"], s["place"], s["player"], ("link", was, card_link(card_for(was), was)) if card_for(was) or not was.startswith("(") else was,
                                  ("link", label, card_link(card, label)) if not removed else "(removed)", c.get("read", ""), c.get("note", ""), dup or "",
                                  sug, why, photo, None, None, None, ref, worked and bool(c.get("review"))])
        pending = {clean(p["text"]): p for p in (x or {}).get("pending", [])}
        for desc in (x or {}).get("unidentified", []):
            p = pending.get(clean(desc))
            ref = p["ref"] if p else unread_ref(e["date"], s["place"], desc)
            status = ("Partly applied (added: " + ", ".join(p["cards"]) + "). Still needed: " + "; ".join(p["problems"]) +
                      ". Please type the exact card in 'Card'.") if p else ""
            unread_rows.append([e["date"], s["place"], s["player"], desc, photo, status, None, None, None, ref, False])
        for r in (x or {}).get("resolved", []):
            if r.get("suggested"):
                continue   # Claude's own reads are in Card Issues, waiting for an Approve
            unread_rows.append([e["date"], s["place"], s["player"], r["text"], photo, "Added: " + (", ".join(r["cards"]) or "nothing (already listed)"),
                                None, None, None, r["ref"], True])
        rec = "" if s.get("wins") is None else f"{s['wins']}-{s['losses']}" + (f"-{s['ties']}" if s.get("ties") else "")
        dref = f"{e['date']}|{s['place']}"
        deck_rows.append([e["date"], s["place"], s["player"], s.get("deck", ""), ", ".join(t.title() for t in s.get("types", [])),
                          ("≈ " if s.get("recordEstimated") else "") + rec, len(s.get("cards", [])), low, med,
                          s.get("unidentified", 0), s.get("trophy") or "", photo, None, None, None, None, None, dref, False])
card_rows.sort(key=lambda r: (0 if "Claude" in r[0] else 1 if "Same card" in r[0] else 2, r[1], r[2]))

# ---------------------------------------------------------------- How to use
wb.remove(wb.active)
ws = wb.create_sheet("How to use")
guide = [
    ("Filbey's Cube · data review (round 2)", None),
    ("Fill in the yellow columns only. Every other column is the data as the site has it now.", None),
    ("Your answers so far", "Everything you typed in the first workbook has been applied to the site's data and copied into this one, on the same rows. Nothing was lost; the untouched original is saved next to this file as \"Filbey's Cube - Data Review (organiser edits 2026-12-14).xlsx\"."),
    ("Done rows", "Rows you've already answered are at the bottom of each tab, in a collapsed group under a grey 'Done' bar. Click the + at the left edge (or the small 2 at the top left) to show them; click − to hide them again. You can still change an answer there; Claude will re-apply it."),
    ("Claude's suggestion", "Blue columns. After your answers, Claude re-checked similar cards against the full-size photos (for example, other 'Pokemon Collector' reads that were really Pokemon Fan Club or Twins, and cards read in two decks at once). Where Claude was confident, the data already shows the suggested card, marked as a suggestion, never as approved. 'Why (Claude)' says what Claude saw. They're at the top of Card Issues."),
    ("Approving a suggestion", "Decision = Approve if Claude's suggestion is right. Fix + 'Correct card' if it's wrong. Remove if the card isn't in that deck at all. For 'Remove: not a …' suggestions, Approve means yes, remove it."),
    ("Decision", "Approve = the row is right. Fix = it's wrong: put the right card in 'Correct card'. Remove = it shouldn't be there (e.g. a card from a neighbouring deck). Please don't fill 'Correct card' on an Approve row: Claude can't tell which you meant and will ask."),
    ("Correct card", "The card's name as in your cube list (e.g. 'Zoroark BLW 71/BW09/NXD 102'), or paste its pkmncards.com link. Sentences are fine too ('the one on the left is X and the one on the right is Y'); Claude will read them and log how they were read."),
    ("Status column", "Says what happened to a row: Approved / Fixed by you, a Claude suggestion waiting for you, or (Unreadable Cards) what's still missing, e.g. which of two printings."),
    ("Links", "Blue links open the card on pkmncards.com, or the deck photo on this computer."),
    ("Green row", "The first data row on Card Issues and Unreadable Cards is a worked example (green). Leave it, or delete it; it's ignored."),
    ("Where to start", "Card Issues first: Claude's suggestions at the top, then cards read in two decks, then low-confidence reads. Then Unreadable Cards (rows with a Status need one more answer). The other tabs are for anything else you spot."),
    ("Confidence", "High = clearly legible. Medium = the name is right but the exact printing was a guess. Low = a best guess. Reviewed = you've approved or fixed it."),
    ("Summary tab", "Counts are Excel formulas over these tabs, so they update as you type. (They're calculated when Excel opens the file.)"),
    ("When done", "Save the file and tell Claude. tools/apply_review.py applies your answers and rebuilds the stats; rows already applied are skipped."),
]
for i, (a, b) in enumerate(guide, 1):
    ws.cell(i, 1, a).font = Font(name=F, size=14 if i == 1 else 10, bold=bool(b) or i == 1)
    if b:
        ws.cell(i, 2, b).font = BODY
        ws.cell(i, 2).alignment = WRAP
ws.column_dimensions["A"].width, ws.column_dimensions["B"].width = 22, 110

# ---------------------------------------------------------------- tabs
card_cols = [("Issue", 22), ("Draft", 11), ("Place", 6), ("Player", 12), ("Card we picked", 28), ("Card now", 28), ("What the photo showed", 32),
             ("Transcriber's note", 30), ("Same card also read in", 22), ("Claude's suggestion", 26), ("Why (Claude)", 40), ("Photo", 7),
             ("Decision", 11), ("Correct card", 30), ("Your notes", 26), ("Ref", 10)]
sheet("Card Issues", card_cols, card_rows, inputs={"Decision", "Correct card", "Your notes"}, lists_={"Decision": DECISIONS},
      example=["Low confidence", "2022-07-10", 1, "Dillon B.", "Scramble Energy", "Scramble Energy", "special energy, art mostly hidden", "best guess",
               "", "", "", "photo", "Fix", "Double Colorless Energy", "example row (ignored)", "example"],
      note="Claude's suggestions (blue) first, then cards read in two decks at the same draft (only Rare Candy had two copies), then low-confidence reads. Rows you've answered are in the Done group at the bottom.")
sheet("Unreadable Cards", [("Draft", 11), ("Place", 6), ("Player", 12), ("What's visible", 60), ("Photo", 7), ("Status", 34), ("Card", 30), ("Count", 7),
                           ("Your notes", 26), ("Ref", 10)],
      unread_rows, inputs={"Card", "Count", "Your notes"},
      example=["2022-07-10", 1, "Dillon B.", "Stage 1 Water Pokémon, bottom-left, name hidden", "photo", "", "Wartortle", 1, "example row (ignored)", "example"],
      note="Cards visible in a deck photo that couldn't be named. Type the card's name (or a pkmncards link) in 'Card' to add it to that deck; leave blank to skip. Answered rows are in the Done group at the bottom.")
sheet("Deck Cards", [("Draft", 11), ("Place", 6), ("Player", 12), ("Deck", 18), ("Category", 12), ("Card", 30), ("Confidence", 10), ("Status", 22),
                     ("What the photo showed", 30), ("Transcriber's note", 30), ("Claude's suggestion", 24), ("Why (Claude)", 34), ("Photo", 7),
                     ("Decision", 11), ("Correct card", 30), ("Your notes", 24), ("Ref", 10)],
      deck_card_rows, inputs={"Decision", "Correct card", "Your notes"}, lists_={"Decision": DECISIONS},
      note="Every card in every deck, in place order. Filter by draft and player to check a whole deck against its photo. Status shows what you (or Claude) already changed.")
sheet("Decks", [("Draft", 11), ("Place", 6), ("Player", 12), ("Deck name", 22), ("Types", 18), ("Record", 9), ("Cards listed", 8), ("Low", 6), ("Medium", 8),
                ("Unreadable", 9), ("Trophy played", 9), ("Photo", 7), ("Correct deck name", 22), ("Correct record (W-L-T)", 12), ("Correct types", 18),
                ("Trophy played (fix)", 10), ("Your notes", 26), ("Ref", 10)],
      [r[:-1] + [has_carry("Decks", r[-2])] for r in deck_rows],
      inputs={"Correct deck name", "Correct record (W-L-T)", "Correct types", "Trophy played (fix)", "Your notes"},
      lists_={"Trophy played (fix)": ["none", "1st", "2nd", "3rd"]},
      note="One row per deck. Fill a yellow column only where something is wrong. Types: e.g. 'Grass, Darkness'. ≈ = record estimated (first draft). Low/Medium count unreviewed reads only.")

players = {}
for e in events:
    for s in e["standings"]:
        p = players.setdefault(s["player"], {"n": 0, "first": e["date"], "last": e["date"]})
        p["n"] += 1; p["last"] = e["date"]
sheet("Players", [("Shown as", 16), ("Drafts", 8), ("First draft", 12), ("Last draft", 12), ("Correct display name", 20), ("Nickname to show", 16), ("Your notes", 30)],
      [[k, v["n"], v["first"], v["last"], None, None, None, has_carry("Players", k)] for k, v in sorted(players.items())],
      inputs={"Correct display name", "Nickname to show", "Your notes"}, key="Shown as",
      note="Names are shown as first name + last initial. Fix a name here, or add a nickname to show next to it (e.g. SSS).")
sheet("Drafts", [("Draft", 11), ("#", 5), ("Players", 8), ("Rounds", 8), ("Deck size", 9), ("Results post", 14), ("Packs per player", 10), ("Cards per pack", 10),
                 ("Correct rounds", 9), ("Your notes", 34), ("Ref", 10)],
      [[e["date"], e["n"], e["players"], e.get("rounds"), e.get("deckSize"), ("link", "post" if e.get("post") else "", e.get("post")),
        None, None, None, None, e["date"], has_carry("Drafts", e["date"])] for e in events],
      inputs={"Packs per player", "Cards per pack", "Correct rounds", "Your notes"},
      note="Packs per player and cards per pack aren't recorded anywhere yet. Fill them in if you remember (the pack simulator uses them as defaults).")
link_rows = []
for c in sorted(cube["cards"] + cube.get("retired", []), key=lambda c: c["name"].lower()):
    if not c.get("url") or has_carry("Card Links", c["id"]):
        link_rows.append([("link", c["name"], card_link(c, c["name"])), CAT.get(c.get("category"), "?"), (c.get("type") or "").title(),
                          "Retired" if c.get("retired") else "In the cube", None, None, c["id"], has_carry("Card Links", c["id"])])
sheet("Card Links", [("Card (opens a pkmncards search)", 36), ("Category", 14), ("Type", 11), ("Status", 11), ("Correct pkmncards link", 50), ("Your notes", 26), ("Ref", 10)],
      link_rows, inputs={"Correct pkmncards link", "Your notes"},
      note="Cards with no pkmncards link yet. Click the name to search pkmncards, then paste the right card page link.")

# ---------------------------------------------------------------- Summary (formulas only, no typed totals)
ws = wb.create_sheet("Summary", 1)
ws["A1"] = "Review progress"; ws["A1"].font = Font(name=F, size=14, bold=True)
hdr = ["Tab", "Rows", "Approved", "Fixed", "Removed", "Still to do", "Claude's suggestions", "Suggestions not yet decided"]
for j, h in enumerate(hdr, 1):
    c = ws.cell(3, j, h); c.font, c.fill = H_FONT, H_FILL
    c.alignment = Alignment(wrap_text=True, vertical="center")
    ws.column_dimensions[get_column_letter(j)].width = 18 if j == 1 else 13
ws.row_dimensions[3].height = 32


SUG = "Claude's suggestion"


def rng(tab, header):
    L = LAYOUT[tab]
    col = L["col"][header]
    return f"'{tab}'!{col}{L['first']}:{col}{L['last']}"


r = 4
for t in ("Card Issues", "Deck Cards"):
    ws.cell(r, 1, t).font = BODY
    ws.cell(r, 2, f"=COUNTA({rng(t, 'Ref')})").font = BODY
    for j, word in ((3, "Approve"), (4, "Fix"), (5, "Remove")):
        ws.cell(r, j, f'=COUNTIF({rng(t, "Decision")},"{word}")').font = BODY
    ws.cell(r, 6, f"=B{r}-C{r}-D{r}-E{r}").font = BOLD
    ws.cell(r, 7, f"=COUNTA({rng(t, SUG)})").font = BODY
    ws.cell(r, 8, f'=COUNTIFS({rng(t, SUG)},"<>",{rng(t, "Decision")},"")').font = BOLD
    r += 1
ws.cell(r, 1, "Unreadable Cards").font = BODY
ws.cell(r, 2, f"=COUNTA({rng('Unreadable Cards', 'Ref')})").font = BODY
ws.cell(r, 4, f"=COUNTA({rng('Unreadable Cards', 'Card')})").font = BODY
ws.cell(r, 6, f"=B{r}-D{r}").font = BOLD
ws.cell(r + 2, 1, "Rows counts the rows on each tab (Done rows included, the green example row excluded). Approved / Fixed / Removed count your Decision entries; for Unreadable Cards, Fixed counts the cards you've named.").font = Font(name=F, size=9, italic=True, color="595959")
ws.cell(r + 3, 1, "Suggestions not yet decided = rows with a Claude's suggestion and no Decision yet.").font = Font(name=F, size=9, italic=True, color="595959")
wb.calculation.fullCalcOnLoad = True   # no cached values are stored; Excel calculates on open

lost = [k for k in CARRY if k not in used_carry]
n_sources = len([OUT] if os.path.exists(OUT) else []) + len(carry_paths)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
wb.save(OUT)
L = LAYOUT
sys.stdout.reconfigure(encoding="utf-8")
print(f"wrote {OUT}\n  " + " · ".join(f"{t.lower()} {L[t]['open']} open + {L[t]['done']} done" for t in L) +
      f"\n  carried over {len(used_carry)} answered row(s) from {n_sources} workbook(s)")
if lost:
    print("  WARNING: answers that found no row (not carried):")
    for k in lost:
        print("   ", k, CARRY[k])

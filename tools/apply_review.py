"""Apply the organiser's answers from the data-review workbook to data/decklists/*.json. Safe to run again.

Usage:  python -I tools/apply_review.py [workbook.xlsx] [--dry-run] [--no-suggestions]
Default workbook: review/Filbey's Cube - Data Review.xlsx. Then run merge_decklists.py to rebuild the site data.

Rows are matched by the hidden Ref column: "date|place|cardId" for a card, "date|place|uN" (first workbook) or
"date|place|u-<hash>" for an unreadable card. What it does with each filled row:
  Approve  the entry gets "reviewed": true (merge_decklists.py then treats it as high confidence)
  Fix      the card is replaced by the 'Correct card' (a name, a sentence naming several cards, or a pkmncards link)
  Remove   the card moves to the deck's "removed" list (kept for the record, not counted)
  Unreadable Cards: a value in 'Card' adds that card (or cards) to the deck and closes the unidentified entry
  Your notes: "there is also a X in front of Y" adds X if the deck doesn't list it yet
Rows that can't be applied safely are listed as AMBIGUOUS (e.g. Approve with a correct card) or UNRESOLVED
(a name that matches no card, or several printings). Nothing is guessed.

Every change records what it did ("review": decision, answer, the original name in "was") and keeps the Ref
on the entry ("ref"), so a second run recognises rows it already applied and changes nothing.

It then applies Claude's suggestions (SUGGESTIONS below): fixes found by re-checking the photos. Those get
"suggested": true and a "suggestReason", never "reviewed"; the organiser approves them in the next workbook.
"""
import copy, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from review_common import (Cube, CLARIFICATIONS, DEFAULT_WORKBOOK, clean, decklists, norm, read_inputs,
                           save_decklist, unread_ref, url_file)

args = [a for a in sys.argv[1:] if not a.startswith("--")]
DRY = "--dry-run" in sys.argv
WB = args[0] if args else DEFAULT_WORKBOOK
cube = Cube()
lists = decklists()   # date -> (path, data)
touched = set()
log = {"applied": [], "already": [], "ambiguous": [], "unresolved": [], "interpretations": [], "warnings": [], "suggested": [], "skipped-suggestions": []}

# Printings Claude picked from the full-resolution photo where the organiser named the card but not the printing
# (several printings were in the pool). Keyed by (date, place) then the name as typed. Added as suggestions.
PRINTING_PICKS = {
    ("2022-07-10", 6): {norm("Luvdisc"): ("Luvdisc CG 7", "organiser named Luvdisc; the visible strip has the EX-era Water frame, so CG 7 not CES 44")},
    ("2022-09-30", 3): {norm("Lucario"): ("Lucario BUS 71/SM54", "organiser named Lucario; photo shows a Fighting Lucario with HP 120 (UNB 126 / VIV 120 are Metal, PLS 78 is HP 100 and already in this deck)")},
    ("2022-09-30", 4): {norm("Empoleon"): ("Empoleon UPR 34", "organiser named Empoleon; photo shows a Water-frame Empoleon with two attacks and no Ability (FLI 81 and SF 2 are Metal)"),
                        norm("Greninja"): ("Greninja XY 41", "organiser named Greninja; photo shows a Water Stage 2 with an Ability (UNB 117 is Darkness)")},
}


# ---------------------------------------------------------------- helpers
def deck_of(date, place):
    if date not in lists:
        return None
    return next((x for x in lists[date][1]["decks"] if x["place"] == place), None)


def parse_ref(ref):
    try:
        date, place, key = str(ref).split("|", 2)
        return date, int(place), key
    except (ValueError, AttributeError):
        return None, None, None


def same_card(a, b):
    """Two deck-list names are the same cube card."""
    la, lb = cube.label(a) or a, cube.label(b) or b
    return norm(la) == norm(lb)


def find_in_deck(deck, label):
    return next((c for c in deck["cards"] if same_card(c["name"], label)), None)


def in_other_deck(date, place, label):
    return [x["player"] for x in lists[date][1]["decks"] if x["place"] != place and find_in_deck(x, label)]


POS_NOTE = re.compile(r"\s*\((?=[^()]*\b(?:left|right|top|bottom|middle|below|above|front|back|behind)\b)[^()]*\)", re.I)


def split_answer(text):
    """Organiser's free text -> (list of card-name pieces, interpretation).
    Links can sit inside a list ("Empoleon (https://...), Swampert CES 35"): a link that matches a cube card becomes
    that card; one that doesn't falls back to the name written before it. Position notes such as "(Top)" or
    "(below top)" and an opening "From left to right:" / "From bottom to top of the item stack:" are ignored."""
    t = clean(text)
    hows = []

    def link(m):
        name, u = m.group(1).strip(), m.group(2)
        lab = cube.urls.get(url_file(u))
        if lab:
            hows.append("pkmncards link -> the card with that exact image/page"); return "=" + lab
        if name:
            hows.append(f"link matches no card; used the name written before it ('{name}')"); return name
        return "?url " + u
    t = re.sub(r"([^,:;()]*?)\s*\(?\s*(https?://[^\s()]+?)[\s,.;]*\)?(?=[\s,;]|$)", link, t)
    t = POS_NOTE.sub("", t).strip()
    m = re.search(r"there (?:is|'s|are) (?:also )?(?:an? |another |the )?(.+?)\s+(?:in ?front of|behind|next to|under|beside|on top of|between)\b", t, re.I)
    if m and "=" not in t:
        return [m.group(1)], f"sentence: the card named is '{m.group(1)}'"
    clauses = re.findall(r"\bis\s+(.+?)(?=\s+and\s+the\b|[.;]|$)", t, re.I)
    if clauses and "=" not in t and re.search(r"\b(left|right|top|bottom|middle)\b", t, re.I):
        return clauses, "sentence naming several cards: " + " + ".join(clauses)
    body = re.sub(r"^\s*from\s[^:]{0,60}:\s*", "", t, flags=re.I)
    parts = [p for p in re.split(r"\s*,\s*(?:and\s+)?|\s+and\s+", body) if p.strip()]
    if len(parts) > 1:
        hows.append("list of cards: " + " | ".join(parts))
    return (parts if len(parts) > 1 else [body]), ("; ".join(dict.fromkeys(hows)) or None)


def resolve_answer(text, date, place, deck):
    """-> (labels, problems, notes, picked) ; picked = {label: reason} for printings Claude chose."""
    pieces, how = split_answer(text)
    labels, problems, notes, picked = [], [], [], {}
    if how:
        notes.append(how)
    picks = PRINTING_PICKS.get((date, place), {})
    for p in pieces:
        if p.startswith("="):
            labels.append(p[1:]); continue
        if p.startswith("?url "):
            problems.append(f"link matches no card: {p[5:]}"); continue
        lab, h, cands = cube.resolve(p, date, picks)
        if not lab and h != "ambiguous":
            # a set code without the number ("Starmie EVO"): the one cube card whose label starts with it
            pre = [r["name"] for r in cube.by_norm_rec.values()
                   if re.fullmatch(re.escape(clean(p).lower()) + r"\s+\d+", clean(r["name"]).lower())]
            if len(set(pre)) == 1:
                lab, h = pre[0], "set code without the number, only match"
        if not lab and h == "ambiguous" and deck:
            # a bare name for a Pokemon the deck already lists: the organiser is naming the card that's there
            have = [c["name"] for c in deck["cards"] if any(same_card(c["name"], x) for x in cands)]
            if len(have) == 1:
                lab, h = cube.label(have[0]) or have[0], "already in the deck"
        if not lab:
            problems.append(f"'{p}': " + ("several printings: " + ", ".join(cands) if h == "ambiguous" else "no card with that name"))
            continue
        if h not in ("exact",):
            notes.append(f"'{clean(p)}' -> {lab} ({h})")
        if h == "picked":
            picked[lab] = next(v[1] for v in picks.values() if v[0] == lab)
        labels.append(lab)
    return labels, problems, notes, picked


def stamp(entry, ref, decision, answer, row, extra=None):
    entry["ref"] = entry.get("ref") or ref
    entry["review"] = {"decision": decision, **({"answer": clean(answer)} if answer else {}),
                       **({"notes": clean(row.get("Your notes"))} if row.get("Your notes") else {}), **(extra or {})}


def signature(row):
    return "|".join(clean(row.get(k)) for k in ("Decision", "Correct card", "Card", "Count", "Your notes"))


def new_entry(label, count=1, reviewed=True, **kw):
    e = {"name": label, "count": count, "confidence": "high"}
    if reviewed:
        e["reviewed"] = True
    e.update(kw)
    return e


def where(date, place, deck):
    return f"{date} #{place} {deck['player'] if deck else '?'}"


# ---------------------------------------------------------------- card rows (Card Issues, Deck Cards)
def find_entry(deck, ref, key, row):
    """-> (entry, list it lives in). Already-reviewed entries are found by their stored ref first."""
    for lst in (deck["cards"], deck.get("removed", [])):
        for c in lst:
            if c.get("ref") == ref:
                return c, lst
    cands = [c for c in deck["cards"] if not c.get("ref") and cube.entry_key(c) == key]
    if len(cands) > 1:
        label = clean(row.get("Card we picked") or row.get("Card") or "")
        narrowed = [c for c in cands if norm(c["name"]) == norm(label) or norm((cube.card_rec(c["name"]) or {}).get("name", "")) == norm(label) and norm(c["name"]) == norm(label)]
        if not narrowed:
            narrowed = [c for c in cands if clean(c.get("read")) == clean(row.get("What the photo showed")) and clean(c.get("note")) == clean(row.get("Transcriber's note"))]
        cands = narrowed or cands[:1]
        log["interpretations"].append(f"{ref}: two entries share this Ref; used '{cands[0]['name']}' (matches the row's card / photo notes)")
    return (cands[0], deck["cards"]) if cands else (None, None)


def card_row(tab, row):
    ref = row.get("Ref")
    date, place, key = parse_ref(ref)
    deck = deck_of(date, place) if date else None
    tag = f"[{tab} r{row['_row']}] {ref}"
    if not deck:
        log["unresolved"].append(f"{tag}: no deck list for this Ref"); return
    decision = clean(row.get("Decision")).title()
    correct = clean(row.get("Correct card"))
    notes = clean(row.get("Your notes"))
    entry, lst = find_entry(deck, ref, key, row)
    if entry is None:
        log["unresolved"].append(f"{tag}: card not found in the deck list"); return
    if row.get("_clarified"):
        log["interpretations"].append(f"{tag}: {row['_clarified']}")
    if entry.get("review", {}).get("sig") == signature(row):
        log["already"].append(tag); return
    sig = signature(row)

    # ---- sort out what the row asks for
    if decision == "Approve" and correct:
        labels, probs, _, _ = resolve_answer(correct, date, place, deck)
        if not probs and labels == [cube.label(entry["name"]) or entry["name"]]:
            correct = ""   # the 'correct card' is the card already there: a plain Approve
        else:
            log["ambiguous"].append(f"{tag} ({entry['name']}): Decision is Approve but 'Correct card' says '{correct}'. Not applied.")
            return
    if decision == "Fix" and not correct:
        log["ambiguous"].append(f"{tag} ({entry['name']}): Decision is Fix but no 'Correct card'. Not applied."); return
    if decision == "Remove" and correct:
        log["ambiguous"].append(f"{tag} ({entry['name']}): Decision is Remove but 'Correct card' says '{correct}'. Not applied."); return
    if not decision and correct:
        log["ambiguous"].append(f"{tag} ({entry['name']}): 'Correct card' filled but no Decision. Not applied."); return
    if decision not in ("", "Approve", "Fix", "Remove"):
        log["ambiguous"].append(f"{tag}: unknown Decision '{decision}'. Not applied."); return

    changed = []
    if decision == "Approve":
        if lst is not deck["cards"]:          # approving a suggested removal
            entry["reviewed"] = True
        else:
            entry["reviewed"] = True
            if entry.pop("suggested", None):
                changed.append("accepted Claude's suggestion")
        stamp(entry, ref, "Approve", "", row, {"sig": sig})
        changed.append(f"approved {entry['name']}")
    elif decision == "Remove":
        if lst is deck["cards"]:
            deck["cards"].remove(entry)
            deck.setdefault("removed", []).append(entry)
            if entry.get("suggested") and entry.get("fromUnidentified"):
                deck.setdefault("unidentified", []).append(entry["fromUnidentified"])
                deck["resolved"] = [r for r in deck.get("resolved", []) if r.get("ref") != entry.get("ref")]
        entry["reviewed"] = True
        entry.pop("suggested", None)
        stamp(entry, ref, "Remove", "", row, {"sig": sig})
        changed.append(f"removed {entry['name']}")
    elif decision == "Fix":
        labels, probs, inter, picked = resolve_answer(correct, date, place, deck)
        if inter:
            log["interpretations"].append(f"{tag}: '{correct}' -> " + "; ".join(inter))
        if probs or not labels:
            log["unresolved"].append(f"{tag} ({entry['name']}): Fix to '{correct}': " + "; ".join(probs or ["nothing named"])); return
        if lst is not deck["cards"]:          # fixing a removed entry: bring it back
            lst.remove(entry); deck["cards"].append(entry)
        cur = cube.label(entry["name"]) or entry["name"]
        keep_current = any(same_card(cur, l) for l in labels)
        others = [l for l in labels if not same_card(cur, l)]
        if not keep_current:
            first = next((l for l in others if not find_in_deck(deck, l)), None)
            if first is None:
                log["ambiguous"].append(f"{tag} ({entry['name']}): Fix to '{correct}', but the deck already lists that card, so this entry would be a duplicate. Remove it? Not applied.")
                return
            others.remove(first)
            entry.setdefault("was", entry["name"])
            entry["name"] = first
            entry["confidence"] = "high"
            for k in ("notInCube", "suggested"):
                entry.pop(k, None)
            changed.append(f"{entry['was']} -> {first}")
        entry["reviewed"] = True
        stamp(entry, ref, "Fix", correct, row, {"sig": sig})
        for l in others:
            have = find_in_deck(deck, l)
            if have:
                if not have.get("reviewed"):
                    have["reviewed"] = True
                    have.setdefault("review", {"decision": "Approve", "via": ref})
                    changed.append(f"confirmed {have['name']} (already listed)")
            else:
                deck["cards"].append(new_entry(l, addedBy=ref))
                changed.append(f"added {l}")
            o = in_other_deck(date, place, l)
            if o:
                log["warnings"].append(f"{tag}: {l} is also listed for {', '.join(o)} at this draft")
        o = in_other_deck(date, place, entry["name"])
        if o and not keep_current:
            log["warnings"].append(f"{tag}: {entry['name']} is also listed for {', '.join(o)} at this draft")
    if notes:
        changed += note_additions(tag, ref, deck, date, place, notes)
    if not decision and not changed:
        entry.setdefault("review", {})["notes"] = notes
        entry["review"]["sig"] = sig
        entry["ref"] = entry.get("ref") or ref
        log["interpretations"].append(f"{tag}: note only, kept for the record: '{notes}'")
        changed.append("note recorded")
    touched.add(date)
    log["applied"].append(f"{tag}: " + "; ".join(changed))


def note_additions(tag, ref, deck, date, place, notes):
    """'There is also a double rainbow energy in front of the call energy' -> add that card if it's missing."""
    if not re.search(r"\bthere (?:is|'s|are)\b", notes, re.I):
        return []
    labels, probs, inter, _ = resolve_answer(notes, date, place, deck)
    out = []
    if probs:
        log["unresolved"].append(f"{tag}: note '{notes}': " + "; ".join(probs)); return out
    for l in labels:
        have = find_in_deck(deck, l)
        if have:
            log["interpretations"].append(f"{tag}: note '{notes}' names {l}, which the deck already lists (one copy in the cube), so nothing is added; that entry is confirmed")
            if not have.get("reviewed"):
                have["reviewed"] = True
                have.setdefault("review", {"decision": "Approve", "via": ref + " (note)"})
                out.append(f"confirmed {have['name']} from the note")
        else:
            deck["cards"].append(new_entry(l, addedBy=ref + " (note)"))
            log["interpretations"].append(f"{tag}: note '{notes}' -> added {l}")
            out.append(f"added {l} from the note")
    return out


# ---------------------------------------------------------------- Unreadable Cards
def unread_row(row):
    ref = row.get("Ref")
    date, place, key = parse_ref(ref)
    deck = deck_of(date, place) if date else None
    tag = f"[Unreadable Cards r{row['_row']}] {ref}"
    if not deck:
        log["unresolved"].append(f"{tag}: no deck list for this Ref"); return
    text = clean(row.get("What's visible"))
    answer = clean(row.get("Card"))
    sig = signature(row)
    done = next((r for r in deck.get("resolved", []) if r.get("ref") == ref), None)
    if done and done.get("sig") == sig:
        log["already"].append(tag); return
    pend = next((r for r in deck.get("pending", []) if r.get("ref") == ref), None)
    if pend and pend.get("sig") == sig:
        log["unresolved"].append(f"{tag}: still unresolved: " + "; ".join(pend["problems"])); return
    unid = deck.get("unidentified", [])
    idx = next((i for i, u in enumerate(unid) if clean(u) == text), None)
    if idx is None and key.startswith("u-"):
        idx = next((i for i, u in enumerate(unid) if unread_ref(date, place, u) == ref), None)
    if idx is None and re.fullmatch(r"u\d+", key) and not text:
        k = int(key[1:]) - 1
        idx = k if k < len(unid) else None
    if idx is None and not done:
        log["unresolved"].append(f"{tag}: unidentified entry not found ('{text[:60]}')"); return
    if not answer:
        log["interpretations"].append(f"{tag}: note only ('{clean(row.get('Your notes'))}'); entry left open")
        return
    try:
        count = int(row.get("Count")) if row.get("Count") not in (None, "") else 1
    except (TypeError, ValueError):
        log["ambiguous"].append(f"{tag}: Count '{row.get('Count')}' is not a number. Not applied."); return
    labels, probs, inter, picked = resolve_answer(answer, date, place, deck)
    if inter:
        log["interpretations"].append(f"{tag}: '{answer}' -> " + "; ".join(inter))
    changed = []
    for l in labels:
        have = find_in_deck(deck, l)
        if have:
            changed.append(f"{l} already listed")
            if not have.get("reviewed") and l not in picked:
                have["reviewed"] = True
                have.setdefault("review", {"decision": "Approve", "via": ref})
            continue
        if l in picked:
            e = new_entry(l, count, reviewed=False, confidence="medium", suggested=True,
                          suggestReason=picked[l], fromUnidentified=text, addedBy=ref)
            e["ref"] = f"{ref}|{norm(l)}"
            log["suggested"].append(f"{where(date, place, deck)}: {l} (printing picked by Claude: {picked[l]})")
        else:
            e = new_entry(l, count, fromUnidentified=text, addedBy=ref)
        deck["cards"].append(e)
        changed.append(f"added {l}" + (f" x{count}" if count != 1 else "") + (" (printing suggested)" if l in picked else ""))
        o = in_other_deck(date, place, l)
        if o:
            log["warnings"].append(f"{tag}: {l} is also listed for {', '.join(o)} at this draft")
    rec = {"ref": ref, "text": text, "answer": answer, "cards": labels, "sig": sig}
    if probs:
        rec["problems"] = probs
        deck["pending"] = [r for r in deck.get("pending", []) if r.get("ref") != ref] + [rec]
        log["unresolved"].append(f"{tag}: '{answer}': " + "; ".join(probs) + (f" (applied the rest: {'; '.join(changed)})" if changed else ""))
    else:
        if idx is not None:
            unid.pop(idx)
        deck["pending"] = [r for r in deck.get("pending", []) if r.get("ref") != ref]
        deck["resolved"] = [r for r in deck.get("resolved", []) if r.get("ref") != ref] + [rec]
        log["applied"].append(f"{tag}: " + ("; ".join(changed) or "nothing to add"))
    if not deck.get("pending"):
        deck.pop("pending", None)
    touched.add(date)


# ---------------------------------------------------------------- Claude's suggestions (task: learn from the corrections)
# ("replace", date, place or player, name now, new label, reason) | ("drop", date, place, name now, reason)
# ("add", date, place, start of the unidentified text, label, reason)
SUGGESTIONS = [
    # Fan Club / Collector / Twins mix-ups (organiser fixed 2022-11-11 Stephen H. Fan Club -> Collector)
    ("replace", "2022-11-06", 7, "Pokemon Collector", "Pokemon Fan Club", "photo: 'Pokemon...' Trainer, dark-haired person with a white Pokemon on green - the Fan Club art on Chandler B.'s named card; Collector is a man in glasses with a Poke Ball"),
    ("replace", "2024-08-18", 5, "Pokemon Collector", "Twins", "photo: two girls with Marill; text '...cards left than your opponent... any 2 cards... deck afterward' is Twins"),
    # Professor Oak / Snorlax read in two decks at 2023-01-29
    ("replace", "2023-01-29", 8, "Professor Oak", "Professor Oak's Research", "Stephen H. has the clearly named Professor Oak; this one is an Expedition-style yellow frame 'Professor Oa...' with Oak at bookshelves"),
    ("replace", "2023-01-29", 7, "Snorlax VIV 131/SWSH068/CRE 224", "Snorlax PGO 55", "Jaxon B. has the VIV 131 (130 HP, Gormandize); this one is 150 HP with the house/porch art of the Pokemon GO Snorlax"),
    # Frosmoth read in two decks at 2024-08-18
    ("replace", "2024-08-18", 8, "Frosmoth SSH 64/SWSH007/RCL 204/SHF 030/SHF SV034", "Frosmoth FST 85", "Adam K.'s Frosmoth has the dark holo art and an Ability (SSH 64); this one is the pale snowy-mountain art (FST 85)"),
    # Rare Candy read in three decks at 2024-01-07: this one isn't a Rare Candy
    ("drop", "2024-01-07", 5, "Rare Candy (Old)", "photo: BW-frame Trainer, sparkles on red with a round green/red object, no candy; Stephen H. and Eric G. show clearly named Rare Candy cards. Moved back to unidentified"),
    # 2024-12-08: cards read in two decks; the photo shows another printing in one of them
    ("replace", "2024-12-08", 7, "Solgaleo GRI 87", "Solgaleo Prism Star UPR 89", "photo: boxed Prism Star art with the Prism Star rule line"),
    ("replace", "2024-12-08", 7, "Solgaleo CEL 21", "Solgaleo GRI 87", "Tom F. has the Celebrations Solgaleo (Lillie art, Rush In); this one is a plain Sun & Moon-era Solgaleo"),
    ("replace", "2024-12-08", "Adam K.", "Luxray PAL 071", "Luxray CRZ 44", "Jordan N. has the PAL 071; this Luxray (160 HP) has a yellow border, and Scarlet & Violet cards have silver borders"),
    ("replace", "2024-12-08", 3, "Slowking HS 12/CL 32", "Slowking N1 14", "Stephen H. has the HGSS Slowking (Psyshock); this one is the old Wizards-era frame"),
    ("replace", "2024-12-08", 3, "Kirlia SIT 68", "Kleavor ASR 85", "Stephen H. has the Kirlia; this is a Fighting Stage 1 'K......' with grey stone-axe art"),
    ("replace", "2024-12-08", "Thane C.", "Shaymin SLG 7", "Shaymin Prism Star TEU 10", "photo: Prism Star symbol after the name, boxed art and the Prism Star rule line"),
    ("replace", "2024-12-08", "Thane C.", "Technical Machine TS-1", "Technical Machine: Evolution", "Dean D. has the clearly named TS-1; this is the modern silver Pokemon Tool frame with green disc art"),
    ("replace", "2024-12-08", 5, "Great Ball (New)", "Great Ball (Old)", "Dean D.'s Great Ball is the BW Emerging Powers card (Great Ball (New)); this is a different, older Great Ball, and the only other is Great Ball (Old)"),
    ("replace", "2024-12-08", 5, "Sudowoodo BKP 67", "Sudowoodo GRI 66/SV20", "photo: Sun & Moon frame, 100 HP, Ability 'Roadblock', Rock Throw 40"),
    ("replace", "2024-12-08", 5, "Heatran DAA 25", "Heatmor FST 41", "Dave R. has the named Heatran (Fire Fang, Raging Flare); this is a Sword & Shield Basic Fire 'Heat...' with dark art, and Heatmor BUS 24 is already in this deck"),
    ("replace", "2024-12-08", 5, "Smeargle UD 8/CL 21", "Smeargle N2 30/N2 11", "Thane C. has the HGSS Smeargle; this one is the old Wizards-era frame with striped art"),
    ("replace", "2024-12-08", 11, "Frosmoth SSH 64/SWSH007/RCL 204/SHF 030/SHF SV034", "Frosmoth FST 85", "Bryan C.'s Frosmoth shows the SSH 64 Ability text ('attach ... to 1 of your Benched'); this one is the pale snowy art"),
    ("replace", "2024-12-08", 11, "Jirachi PAR 126", "Jirachi VIV 119", "Bryan C. has the silver-bordered PAR 126; this one has a yellow border, rainbow swirl art and an Ability like 'Dreamy Re...'"),
    # Unreadable cards a fresh look at the full-resolution photo can name
    ("add", "2022-11-06", 4, "Stage 1/2 Darkness Pokemon 'G...'", "Garbodor RCL 118", "photo: Sword & Shield Darkness Stage 1, Ability 'Once d... make y...' (Poisonous Puddle)"),
    ("add", "2022-11-06", 4, "Basic Darkness Pokemon, name hidden, bottom row", "Sableye DEX 62", "photo: [C] flip a coin / Confused, then [D] 'Put 2 It[em cards]' = Confuse Ray + Junk Hunt"),
    ("add", "2022-11-06", 4, "Gold-bordered Trainer 'Professor...'", "Professor Oak's Research", "photo: e-Card frame with the stacked-books art"),
    ("add", "2022-11-06", 4, "Silver-header (ex-era) Trainer with a white-haired", "Holon Mentor", "photo: same art as the named Holon Mentor in Adam R.'s 2022-11-11 photo"),
    ("add", "2022-11-06", 6, "Lightning Pokemon '...su...'", "Pachirisu CL 18", "photo: Poke-Power about Lightning Energy from hand; 'Put all Energy... Lost Zone' for 50 (Shocking Bolt)"),
    ("add", "2022-11-06", 7, "Basic Metal Pokemon 'D...'", "Dialga VIV 121", "photo: [C] 'Attach... 1 of your Pokemon' and [M][M][C] 'Discard 2 E[nergy]'"),
    ("add", "2022-11-06", 7, "Stage 1 'Bron...'", "Bronzong BST 102/SWSH091/CRE 223", "photo: hidden card's Ability 'As often as you like... Energy from 1...' (Metal Transfer)"),
    ("add", "2022-11-06", 7, "Supporter with Marill-like art", "Twins", "photo: same art as Thane C.'s Twins; text '...cards left... any 2 cards... your deck afterward'"),
    ("add", "2022-11-06", 7, "Trainer ('Search your deck for a card... Energy", "Castaway", "photo: palm-tree art, text 'Search y[our deck for a Supporter] card, a Po[kemon Tool card and a basic] Energy'"),
    ("add", "2022-11-06", 8, "Basic Pokemon 'Ce...'", "Celesteela CES 100/SM131/SV32", "photo: Metal frame, 'Ce', tall segmented brown art"),
    ("add", "2022-11-06", 8, "e-Card era Trainer with Poke Ball art", "Dual Ball", "photo: Expedition Dual Ball text 'Flip 2 coins... Baby Pokemon'"),
    ("add", "2022-11-11", 2, "Trainer with black/white checkered art", "Night Maintenance", "photo: DP-era frame, 'Search your [discard pile]... combination... Show... shuffle them'"),
    ("add", "2022-11-11", 3, "Supporter (HGSS-style yellow header)", "Copycat", "photo: same art as Treynor W.'s Copycat; 'Shuffle your hand into... number of cards... opponent's hand'"),
    ("add", "2022-11-11", 5, "Stage 1 Pokemon 'Ac.../Ae...'", "Aerodactyl TEU 130", "photo: 'Ae' with a fossil evolution icon in a Sun & Moon frame (N3 15 has the old frame)"),
    ("add", "2022-11-11", 6, "Pink-art Pokemon with hearts", "Emolga DRX 45/LTR 49/LTR RC23", "photo: Lightning frame, same hearts art as Treynor W.'s Emolga"),
    ("add", "2022-11-11", 6, "Trainer with bright art", "Luxury Ball", "photo: text '(excluding Pokemon...)... Ball is in...' as on Adam K.'s Luxury Ball"),
    ("add", "2022-11-11", 6, "Trainer/Supporter with silver-haired man art", "Castaway", "photo: silver-haired man on a beach; text Supporter card / Pokemon Tool card / Energy card"),
    ("add", "2022-11-11", 7, "Trainer 'Professo...' with office art", "Professor Oak's Setup", "photo: card number 201/236 (Cosmic Eclipse); 'Search yo[ur deck]... different t[ypes]'"),
    ("add", "2022-11-11", 7, "Supporter with green forest art", "Seeker", "photo: 'Each playe[r]... Pokemon a[nd]... hand. (You...)'"),
]


def apply_suggestions():
    for s in SUGGESTIONS:
        kind, date, who = s[0], s[1], s[2]
        deck = (deck_of(date, who) if isinstance(who, int) else
                next((x for x in lists.get(date, (None, {"decks": []}))[1]["decks"] if x["player"] == who), None))
        place = deck["place"] if deck else who
        tag = f"{where(date, place, deck)}"
        if not deck:
            log["skipped-suggestions"].append(f"{tag}: no deck"); continue
        sid = "|".join(str(x) for x in s[:5])
        if any(c.get("suggestionId") == sid for c in deck["cards"] + deck.get("removed", [])):
            continue   # already applied (or the organiser has since decided on it)
        if kind in ("replace", "drop"):
            name = s[3]
            entry = next((c for c in deck["cards"] if c["name"] == name), None)
            if not entry:
                log["skipped-suggestions"].append(f"{tag}: '{name}' not in the deck any more"); continue
            if entry.get("reviewed"):
                log["skipped-suggestions"].append(f"{tag}: '{name}' was already reviewed by the organiser"); continue
            ref = f"{date}|{place}|{cube.entry_key(entry)}"
            if kind == "drop":
                deck["cards"].remove(entry)
                entry.update({"ref": entry.get("ref") or ref, "suggested": True, "suggestReason": s[4], "suggestionId": sid})
                deck.setdefault("removed", []).append(entry)
                deck.setdefault("unidentified", []).append(f"{entry.get('read') or 'card'} (was read as {name}; not a {name})")
                log["suggested"].append(f"{tag}: drop {name} - {s[4]}")
            else:
                new, why = s[4], s[5]
                lab = cube.label(new)
                if not lab:
                    log["skipped-suggestions"].append(f"{tag}: '{new}' is not a known card"); continue
                o = in_other_deck(date, place, lab)
                if o or find_in_deck(deck, lab):
                    log["skipped-suggestions"].append(f"{tag}: {lab} is already in " + (", ".join(o) or "this deck")); continue
                entry.update({"ref": entry.get("ref") or ref, "was": name, "name": lab, "suggested": True, "suggestReason": why,
                              "confidence": "medium", "suggestionId": sid})
                log["suggested"].append(f"{tag}: {name} -> {lab} - {why}")
        else:
            start, new, why = s[3], s[4], s[5]
            unid = deck.get("unidentified", [])
            i = next((k for k, u in enumerate(unid) if clean(u).startswith(clean(start))), None)
            if i is None:
                if not any(clean(r.get("text", "")).startswith(clean(start)) for r in deck.get("resolved", [])):
                    log["skipped-suggestions"].append(f"{tag}: unidentified '{start}' not found")
                continue
            lab = cube.label(new)
            o = in_other_deck(date, place, lab) if lab else []
            if not lab or o or find_in_deck(deck, lab):
                log["skipped-suggestions"].append(f"{tag}: {new} " + ("is not a known card" if not lab else "is already in " + (", ".join(o) or "this deck"))); continue
            text = unid.pop(i)
            ref = unread_ref(date, place, text)
            deck["cards"].append({"name": lab, "count": 1, "confidence": "medium", "suggested": True, "suggestReason": why,
                                  "fromUnidentified": text, "ref": ref, "suggestionId": sid})
            deck.setdefault("resolved", []).append({"ref": ref, "text": text, "cards": [lab], "suggested": True})
            log["suggested"].append(f"{tag}: unreadable '{start}...' -> {lab} - {why}")
        touched.add(date)


# ---------------------------------------------------------------- run
inputs = read_inputs(WB)
for tab in ("Card Issues", "Deck Cards"):
    for row in inputs.get(tab, []):
        card_row(tab, row)
for row in inputs.get("Unreadable Cards", []):
    unread_row(row)
for tab in ("Decks", "Players", "Drafts", "Card Links"):
    for row in inputs.get(tab, []):
        log["unresolved"].append(f"[{tab} r{row['_row']}] {row.get('Ref') or row.get('Shown as')}: this tab isn't applied automatically yet: "
                                 + "; ".join(f"{h}={row[h]}" for h in row["_inputs"] if row.get(h) not in (None, "")))
if "--no-suggestions" not in sys.argv:
    apply_suggestions()

if not DRY:
    for date in sorted(touched):
        save_decklist(lists[date][0], lists[date][1])

out = sys.stdout
try:
    out.reconfigure(encoding="utf-8")
except AttributeError:
    pass
print(f"apply_review: {WB}" + ("  (dry run, nothing written)" if DRY else ""))
for k, title in (("applied", "APPLIED"), ("already", "ALREADY APPLIED (no change)"), ("ambiguous", "AMBIGUOUS (not applied, please check)"),
                 ("unresolved", "UNRESOLVED"), ("interpretations", "INTERPRETATIONS"), ("warnings", "WARNINGS"),
                 ("suggested", "CLAUDE'S SUGGESTIONS applied this run (suggested: true, need the organiser's Approve)"),
                 ("skipped-suggestions", "SUGGESTIONS SKIPPED")):
    if log[k]:
        print(f"\n{title}: {len(log[k])}")
        for line in log[k]:
            print("  " + line)
print(f"\nSummary: applied {len(log['applied'])}, already applied {len(log['already'])}, ambiguous {len(log['ambiguous'])}, "
      f"unresolved {len(log['unresolved'])}, suggestions {len(log['suggested'])} (files written: {0 if DRY else len(touched)})")

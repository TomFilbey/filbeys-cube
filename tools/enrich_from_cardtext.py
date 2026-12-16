"""Fill gaps in data/cube.json from data/cardtext.json (printed card text from pkmncards).

Run after extract_xlsx.py / merge_decklists.py. Only fills what the spreadsheet can't say:
- rule-box Pokemon (ex, GX, V, BREAK...) with no type get their printed type
- rule-box Pokemon get their printed stage (e.g. Pidgeot ex is a Stage 2), BREAK stays "break"
Types and stages of normal Pokemon follow the organiser's sheet columns, except the cards the organiser chose to
set from the printed card (PRINTED_TYPE / PRINTED_STAGE below).
Safe to re-run.
"""
import json, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
TYPE = {"G": "grass", "R": "fire", "W": "water", "L": "lightning", "P": "psychic", "F": "fighting",
        "D": "darkness", "M": "metal", "C": "colorless", "N": "dragon", "Y": "fairy"}
STAGE = {"basic": "basic", "stage 1": "stage1", "stage 2": "stage2"}

cube_p = ROOT / "data" / "cube.json"
raw = cube_p.read_text(encoding="utf-8")
cube = json.loads(raw)
text = json.loads((ROOT / "data" / "cardtext.json").read_text(encoding="utf-8"))["cards"]
changed = []
# Organiser decisions (2026-12-15): these use the type / stage printed on the card instead of the sheet's column
PRINTED_TYPE = {"empoleon-sf-2", "jirachi-ul-1-cl-11", "lucario-unb-126", "magnezone-lv-x", "marshadow-slg-49-sm85", "whishcash"}
PRINTED_STAGE = {"aurorus-ffi-26", "cradily-plb-4"}
for c in cube["cards"] + cube.get("retired", []):
    t = text.get(c["id"])
    if t and c["id"] in PRINTED_TYPE and t.get("types"):
        ty = TYPE.get(t["types"][0])
        if ty and c.get("type") != ty: changed.append(f'{c["id"]} type {c.get("type")} -> {ty} (printed)'); c["type"] = ty
    if t and c["id"] in PRINTED_STAGE:
        st = STAGE.get((t.get("stage") or "").lower())
        if st and c.get("stage") != st: changed.append(f'{c["id"]} stage {c.get("stage")} -> {st} (printed)'); c["stage"] = st
for c in cube["cards"] + cube.get("retired", []):
    t = text.get(c["id"])
    if c.get("category") != "pokemon" or not t or not c.get("rulebox"):
        continue
    if not c.get("type") and t.get("types"):
        c["type"] = TYPE.get(t["types"][0]); changed.append(f'{c["id"]} type -> {c["type"]}')
    st = STAGE.get((t.get("stage") or "").lower())
    if st and c.get("stage") not in ("break", st):
        changed.append(f'{c["id"]} stage {c.get("stage")} -> {st}'); c["stage"] = st
with open(cube_p, "w", encoding="utf-8", newline="") as f: f.write(json.dumps(cube, ensure_ascii=False, indent=1) + ("\n" if raw.endswith("\n") else ""))
print(f"{len(changed)} changes"); [print(" ", x) for x in changed]

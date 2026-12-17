# Filbey's Cube · ratings, decks and stats for a Pokémon TCG cube

A fan-made, installable site for **Filbey's Cube**, a ~720-card Pokémon Trading Card Game cube drafted by
6–12 friends since 2022. It shows player ratings, every draft and deck, which cards win and which never
get played, the cube list itself, its change history, the house rules, and a pack simulator.

It follows the pattern of our other two apps (`../RisingSun`, `../Scythe`; see
`../BOARD-GAME-APPS-HANDOFF.md`): one self-contained `index.html`, no build step, an installable PWA, GitHub
Pages hosting, and a private Google Sheet as the shared store, with `data/*.json` as the fallback.

> **Status: built, local only.** The spec below was approved on 2026-12-14. Every screen is built and tested
> (`node tools/check.mjs`, `node tests/smoke.mjs`, `node tests/sheet.mjs`). Not yet on GitHub. The Google Sheet isn't
> connected (`data/sheet.json` is `{"url": ""}`); see `google-sheet/Code.gs` for setup. Preview: `node tools/serve.mjs`.

Fan project, not affiliated with The Pokémon Company or Nintendo. The site's own art (hero, icons, Trophy tiles) is
original. Card names link to [pkmncards.com](https://pkmncards.com/), as the master spreadsheet does, and hovering a name
shows a preview of the card. Card scans are small copies of pkmncards' scans, saved once into `img/cards/` so visitors
don't load them from pkmncards' servers. Deck photos are the group's own photos of their own cards.

**Artwork decision (2026-12-14).** Pokémon's published policy doesn't grant fan sites permission to use its art
(support.pokemon.com, "Can I use Pokémon images or materials?"). The organiser chose to keep the hover previews
and deck photos anyway, as card-database fan sites do, with this disclaimer in the footer and on the FAQ:

> Filbey's Cube is a free, non-commercial fan site. Pokémon, the Pokémon TCG, and all card names, text and images are
> © and ™ The Pokémon Company (Pokémon), Nintendo, Creatures Inc., GAME FREAK and/or Wizards of the Coast. English card
> images are the property of The Pokémon Company International, Inc. This site is not affiliated with, sponsored by or
> endorsed by them. Card scans are small copies of the scans on pkmncards.com. Deck photos are our own photos of our own cards. If you're a rights
> holder and want something removed, open an issue on the GitHub repo and we'll remove it.

---

## 1. What a draft looks like

1. Each player opens **4 packs** of **15–18 cards** (the pack size depends on the player count), drafts, and builds a
   **60-card deck**. The first draft (2022-07-10) used 40-card decks; the group didn't like them.
2. **Swiss rounds** are played (3–4 rounds), and the final standings are ranked by match points, then opponents' win %.
3. Each deck is photographed, and the results are posted (Twitter/X, then the spreadsheet).

So for each player and draft we know their **placing**, their **W-L(-T) record** (except the first draft),
a **deck label** ("Water/Dark", "Don't Play This"), a **deck photo**, and, from the photo, the **deck list**.
The spreadsheet's **"Cube Results" tab is the master**. The "Cube Result Person" and "Cube Result Type" tabs are
hand-made summaries with known mistakes, so they aren't used.
We do **not** know who played whom in each round. That's why ratings come from placings (§4).

## 2. Data files

| File | What | Written by |
|---|---|---|
| `data/cube.json` | Current card list, ban list, watch list, house rules, change log | `tools/extract_xlsx.py` from the master spreadsheet |
| `data/events.json` | Every draft and its standings | the extractor, then the app/sheet |
| `data/decklists/<date>.json` | Deck lists read from the photos (with confidence and notes): the source record | photo transcription (one-off) |
| `data/retired-meta.json` | Category, type and stage for cards that have left the cube, so stats can group them | one-off lookup |
| `data/trophies.json` | The three custom Trophy cards | by hand |
| `data/issues.json` | Anything the tools couldn't reconcile (shown on the Data Quality page) | the tools |
| `data/sheet.json` | `{"url": ""}`, an optional Google Sheet override | by hand |
| `photos/*.jpg` | Deck photos, about 150 KB each | `tools/resize-photos.ps1` |
| `data/images.json`, `img/cards/{s,l}/<id>.webp` | Our own card scans: `s` ~245 px for tiles and grids, `l` ~600 px for the popup, card page and hover preview. The site falls back to pkmncards for any card not listed. | `python -I tools/cache_card_images.py` (downloads each scan once, politely, into the git-ignored `tools/.cache/img/`; a re-run only does new cards) |

**Rebuilding the data:** `python -I tools/extract_xlsx.py "<spreadsheet>" --photos`, then
`powershell -File tools/resize-photos.ps1`, then `python -I tools/merge_decklists.py`. The merge step resolves each deck list to card
ids and writes them into `events.json` (`cards[]`, `types[]`, `trophy`), and adds the retired cards to `cube.json`. Then run
`node tools/check.mjs` and `node tests/smoke.mjs`. New cards in the cube? Run `python -I tools/cache_card_images.py` to add
their scans.

The **spreadsheet stays the master for the card list**. Re-run the extractor after each cube update and the site picks
up the new list, change log, ban list and watch list. **Results move to the app** (Google Sheet) from launch onward.

### 2.1 A card (`cube.json → cards[]`)

| Field | Notes |
|---|---|
| `id` | A slug of the label, e.g. `calyrex-crz-17`. It's stable and used in deck lists. |
| `name` | The label as in the sheet: `"Calyrex CRZ 17"`, `"Nest Ball"`, `"Amulet of Hope ACE SPEC"` |
| `category` | `pokemon`, `supporter`, `item`, `stadium`, `tool`, `special-energy`, `ace-spec` |
| `type` | Pokémon only: `grass`…`colorless` (the sheet's columns). `null` for rule-box cards |
| `stage` | `basic`, `stage1`, `stage2` |
| `rulebox` | `EX`, `BREAK`, `GX`, `V`, `ex` (the sheet's multi-prize columns). Only cards filed in those columns have it; the Cube tab's Rule box filter also reads the card text (`is`, stage, rarity) and the name, so Radiant, Prism Star and the rest are found wherever the card is filed |
| `status` | `owned`, or `considering` (pink in the sheet: "considering changing with the next set"). Red ("proxied") is supported, but no card uses it today. |
| `url` | The pkmncards link from the sheet (used for the link; an image link is also the scan's source, see `data/images.json`) |

### 2.2 The change log (`cube.json → changes[]`)
Each update has `{title, date, afterEvent, out[], in[]}`. `afterEvent` is the draft it followed (e.g. "Changes
from Fourth Draft" → `afterEvent: 4`). Undated updates are placed by their titles. Walking the log
backwards from today rebuilds **the cube as it was at every draft**, which gives each card's
*availability*: how many drafts it was in the cube for.

### 2.3 A draft (`events.json → events[]`)

| Field | Notes |
|---|---|
| `n` | 1…N in date order |
| `id`, `date` | `"YYYY-MM-DD"` |
| `post` | Link to the results post, if any |
| `players` | Count |
| `packs`, `packSize` | Optional (e.g. 4 × 15). Shown on the draft page, and used as the simulator's defaults |
| `standingsPhotoFile` | The standings screenshot, when there is one |
| `standings[]` | In place order (below) |

A draft also has `deckSize` (40 or 60) and `rounds`.

A standing: `{place, player, wins, losses, ties, dropped?, recordEstimated?, trophy?, deck, types[], photoFile, cards[]}`
- `recordEstimated`: the first draft has no recorded W-L. Records were estimated from placings with the usual
  4-round Swiss spread for 10 players (4-0, 3-1, 3-1, 2-2 ×4, 1-3, 1-3, 0-4), shown as "≈ 3-1" and left out of match-win stats.
- `trophy`: which **Filbey's Trophy Card** the deck played, if any (`"1st"`, `"2nd"`, `"3rd"`); see §5.1.
- `player` is the **display name** ("Jordan N."). Full names never go in the public data. The alias table
  lives in the extractor.
- `deck` is the deck's **name**: a joke name the player gave it ("Toxic Shock", "Don't Play This") or, by default, its type.
  It's shown as written and never used as evidence of what's in the deck.
- `types[]` is the energy types the deck played, taken from the label where it names them
  ("Water/Dark" → water, darkness; "Electric" → lightning; "Steel" → metal; "Normal" → colorless).
  Otherwise ("Steam Engine", "Strong Bois") they come from the deck list: the types of its Pokémon and Basic Energy.
- `cards[]` holds `{id, count, confidence}` from the deck list. `confidence` is `high`, `medium` or `low`.
  Low-confidence cards are shown with a "?" and **are** counted. The Data Quality page lists them for fixing.

## 3. Players
- Names are shown as **first name + last initial** ("Thane C."). Spelling variants in the spreadsheet (nicknames,
  typos, a first name only) are merged by an alias table in `tools/aliases.local.json`. **That file is git-ignored** because it
  holds full names. Keep a copy somewhere safe: without it, the extractor uses names as written.
- One nickname is shown as well: Stephen S. is "SSS".
- 22 players across 11 drafts so far.

## 4. Player rating: TrueSkill from placings

The same maths as Rising Sun and Scythe, unchanged (`MU0 25`, `SIG0 25/3`, `BETA SIG0/2`, `TAU SIG0/100`),
shown conservatively as **μ − 2σ** (everyone starts at about 8.3).

- **A draft is one multiplayer game.** Finishing above someone counts as beating them. Each pair gets the 2-player
  update, scaled by `k = 1/(players − 1)`, so a 12-player draft counts about as much as a 6-player one.
- **Placings are strict.** The standings are already tie-broken by match points and opponents' win %, so there are no ties.
- **Records are not used for the rating** (only the placing is), but they are shown everywhere and drive the
  record-based stats (match win %, undefeated runs).
- **Drops** keep their final placing (the tournament software ranked them).
- **Rookie** = fewer than 2 drafts: no rank yet, folded under "Show Rookies".
- **Ranks (as in the games):** **Champion** = the top-rated ranked player · **Elite Four** = the next four ranked players ·
  then by rating: **Gym Leader** 14+ · **Ace Trainer** 11–14 · **Youngster** below 11 · **Rookie** = fewer than 2 drafts.
  (Changed on 2026-12-14 at the organiser's request: there are always exactly four Elite Four.)
- Snapshots after every draft power the replay, the rating chart and the per-draft rating changes, as in the other apps.
  "How are ratings calculated?" shows a worked example from the latest draft.

## 5. Card power and card stats

Every card is a singleton, though a Pokémon can have several printings with different effects (e.g. more than one
Zoroark). Each printing is its own card, so a card id appears in **at most one deck per draft**. A repeat is flagged as a likely misread.
**The one exception is Rare Candy:** the cube held two, Rare Candy (Old) with the old rules text and Rare Candy (New) with
the current text, until New was removed after the 4th draft.
**Free pile:** Basic Energy, and since the 8/20/2024 update Blend Energy, sit in an unlimited pile that players take from.
Free-pile cards aren't drafted, so they have no Card Power or play rate. A deck's free-pile cards are stored as
`freeEnergy` (Basic Energy as `basicEnergy`). That makes card
stats simple and fair.

| Stat | Definition |
|---|---|
| **Available** | Drafts the card was in the cube for (from the change log) |
| **Played** | Drafts in which the card was in someone's deck |
| **Play rate** | Played ÷ Available. In small drafts not every card is opened (6 players × 4 × 15 = 360 of 720), so the page shows that alongside |
| **Placement score** of a deck | `(players − place) ÷ (players − 1)`: 1st = 1.00, last = 0.00. This works for every draft, including the first, which has no records |
| **Card Power** | The average placement score of the decks that played the card, **shrunk toward 0.50** with a weight of 3 decks: `(Σ score + 3 × 0.5) ÷ (played + 3)`. A card that won once doesn't top the list over a card that placed well six times |
| **Match win %** | The wins and losses of the decks that played it (drafts with records only) |
| **Podiums** | Times in a 1st/2nd/3rd-place deck |

Headline lists (minimum sample shown on the page):
- **Most OP cards:** the highest Card Power with ≥ 3 plays. **Trap cards:** the lowest.
- **Never played:** available for ≥ 3 drafts and played 0 times. **Rarely played:** the lowest play rate.
- **Champion's picks:** the cards in the most 1st-place decks.
- **Best in category:** top Supporter, Item, Stadium, Tool, Special Energy, ACE SPEC, and per type and stage.
- **Ban-list post-mortem:** each banned card's numbers before its ban.
- Cards that have left the cube keep their history, with a "Retired" badge.

### 5.1 Filbey's Trophy Cards
Custom Trainer cards in three variants (official card art edited into custom cards by Jade Filbey; text in `data/trophies.json`):
"*If you won this card, you may include it in your Filbey's Cube deck.*" Draw **3 / 2 / 1** cards (1st / 2nd / 3rd),
then choose 1: shuffle your deck · look at your opponent's hand · look at your facedown prize cards · return any
stadium in play to its owner's hand. **One Trophy Card per deck.**
- **Won:** every 1st/2nd/3rd finish earns that variant, derived from the placings. Each player gets a **trophy cabinet**.
- **Played:** decks whose photo shows a Trophy (`trophy` on the standing). Each variant has a card page marked
  "Custom", with its play rate among eligible players and how those decks placed ("does the Trophy help?").

## 6. Type / archetype power
Each deck counts for **every type in its `types[]`** (a Water/Dark deck counts for Water and Darkness).
- **Type Power** = the shrunk average placement score, as for cards (weight 3).
- **Medals:** golds, silvers and bronzes per type (the spreadsheet's "Cube Result Type" tab), single- vs dual-type
  results, and share of decks over time.
- Archetype words in labels (Control, Mill, Lock, Box, Lost Zone) become tags with the same stats where
  there are enough decks.

## 7. Screens (hash routes)
`#stats` (ratings, awards, cards, types) · `#drafts` (every draft; `#draft/<date>` shows standings and decks) ·
`#cube` (cube browser: filter by type, stage, category, status, banned, watched; each card's stats; `#card/<id>`) ·
`#changes` (change log timeline, plus card history) · `#packs` (pack simulator) · `#rules` (house rules) ·
`#player/<name>` · `#disclaimer` (the fan-site disclaimer) · `＋ Record a draft` (a quiet link in the footer and on Drafts).
Any route can carry `?at=k` (for example `#stats?at=7`): the shared replay cursor, so a moment can be shared.

### Pack simulator
- **Settings:** players (2–12), packs per player (default 4), cards per pack (default 15; any number from 5 to 30),
  and the current cube or the cube as it was at any past draft. The settings are remembered.
- **Open a pack:** cards flip over one by one, with links. **Deal the whole draft:** every player's packs drawn
  *without replacement*, as from the real box, with a warning when players × packs × size is more than the cube.
- No pack-building rules: any card in the cube can be in any pack (organiser). Re-roll with a shareable seed (`#packs/seed`).

## 8. Recording a draft (from launch)
Date, packs × size, then one row per player: place, player (with known-player chips), W-L-T, drop, deck label,
types, and the **deck list** (search the cube or paste names; matched to card ids, with unknowns flagged).
It saves to the Google Sheet behind a passphrase, with conflict checks, offline drafts and "kept in this browser only"
honesty, as in Scythe. **Photos** can't go into the sheet: send them to Claude (or drop them in `photos/`), and the
site links them by file name.

Sheet tabs (columns found by header, new columns added at the end): **Drafts** (id, date, packs, packSize,
post, note) and **Results** (draft id, place, player, wins, losses, ties, dropped, deck, types, cards as
`id×count` joined by `|`, photo).

## 9. Look and feel

**"Region Map" (design C, chosen 2026-12-14).** Parchment and a hand-drawn region map. The Stats hero is a map with one
town per draft, generated from the draft list (no hand-placed towns; older towns fold into a trailhead). Signpost
headings, our own geometric rank badges (Champion star, Elite Four hexagon, Gym Leader diamond, Ace Trainer shield,
Youngster triangle, Rookie square) and our own hex type icons. The page background is a journey: terrain zones
(`data-zone`: meadow, forest, pass, coast, town, wilds, crossroads) with a dotted trail down the margin. Player colours
are chart-line colours only. Card scans from pkmncards may appear as content; all of the site's own art is original.
Day and night themes; text contrast is WCAG AA.

### Earlier proposal (replaced)
"**League Night**": a dusk-blue playmat with soft card-table felt texture, foil-sheen tiles for the top three, and
the nine energy-type colours as accents (validated for contrast, with day and night themes). The hero is an original SVG
scene: a table with stacked card backs (our own design, a "FC" monogram), floating energy orbs, and booster wrappers
torn open. Particles are sparkles from a foil pull. No Pokémon logos, characters or card art are drawn on the site;
real card images appear only as card scans (our copies of pkmncards' scans) and in the deck photos.

## 10. Data quality
`data/issues.json` and a Data Quality page list anything unresolved. Settled with the organiser:
- The Person-tab extras (Pat B. at 2022-09-16, Ethan P. at 2022-07-10) were mistakes in that tab. The results column stands.
- Stephen H. 2-1 (2022-11-11, screenshot) and Chandler B. 2-2 (2022-10-16, Twitter post) were filled in.
- First-draft records are estimated (see `recordEstimated`).

Still open:
- **2024-08-18:** Chandler B. (3rd) and Stephen H. (5th), both Fighting, share one deck photo. The organiser will fix it.
- The win and loss totals don't balance in 2024-01-07, 2024-08-18 and 2024-12-08 (byes, a final, or typos). This doesn't affect ratings.

### Before going public
- Strip the removed standings screenshots (`photos/*-00-standings.jpg`, which show full names) from git history
  before the first push.
- Set up the Google Sheet (steps at the top of `google-sheet/Code.gs`) and put its url in `data/sheet.json`.

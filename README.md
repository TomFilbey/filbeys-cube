<p align="center">
  <img src="icons/icon-192.png" width="96" height="96" alt="Filbey's Cube icon">
</p>

<h1 align="center">Filbey's Cube</h1>

<p align="center">
  Ratings, decks and stats for our Pokémon TCG cube drafts.<br>
  Come and see who's on top, what they drafted, and which cards keep winning.
</p>

<h3 align="center">
  👉 <a href="https://tomfilbey.github.io/filbeys-cube/">Open the site: tomfilbey.github.io/filbeys-cube</a>
</h3>

---

Filbey's Cube is a ~720-card Pokémon Trading Card Game cube. A group of 6–12 friends has been drafting it since
2022: 11 drafts and 22 players so far. This is our fan site for it.

## What you can do here

- **Stats.** See who's climbing **Victory Road** (the standings), the Champion and Elite Four in the Hall of Fame, and
  how ratings rose and fell after each draft. Check the **Type tier list** (which types win as Main, Support or
  Tech, and whether focused decks win more), the cards that win, and the **awards**, trophies and records.
- **Drafts.** Every draft with its standings and decks. One search box plus filters, full **deck lists** (read from
  the deck photos), and a **share link** for any deck.
- **Cube.** Browse the whole card list with **search and filters** (type, stage, category, ability, retreat cost,
  rule box and more). Every card has its own page with its numbers and history. The change log shows what came in
  and went out after each draft.
- **Packs.** Open a pack, or deal a whole draft's worth. Copy the link and your friends see the same packs.
- **Live draft.** Practise drafting on your own against computer players at three levels: **Trainer**,
  **Gym Leader** and **Champion**. Pass packs, take your picks, then build your deck.
- **Rules.** The house rules, the ban list and the watch list.

It works on phones, with day and night themes. You can also **install it as an app** (it's a PWA). In Chrome, use
**⋮ → Install app**. On an iPhone, use Safari's **Share → Add to Home Screen**. It opens even without a connection.

## How the numbers work

The site explains all of this itself. Look for the "How …?" folds on each Stats section, and the
[FAQ](https://tomfilbey.github.io/filbeys-cube/#faq). In short:

- **Rating.** Only your finishing place counts. We don't know who played whom, so each draft counts as one big
  game: finishing above someone counts as beating them. Beating someone rated above you moves you most. The rating is
  cautious: it's the skill the site is fairly sure you have at least. Everyone starts at about 8.3.
- **Ranks.** The top-rated player is the **Champion** and the next four are the **Elite Four**. After that:
  **Gym Leader** (14+), **Ace Trainer** (11–14) and **Youngster** (below 11). After your first draft you're a
  **Rookie**, with no rank yet.
- **Win score (0–100).** One scale for cards, types and decks. A 1st-place deck scores 100 and the last-place deck
  scores 0, so 50 is mid-table. A card's or type's score is the average of the decks that played it, with three
  middling decks added in. That way a card that won once can't top a card that placed well six times.
- **Main, Support and Tech.** Each Pokémon type in a deck gets one role:
  - **Main**: the type with the biggest line (a deck can have two).
  - **Support**: a real second line backing it up.
  - **Tech**: a single card or a thin line.

  Stats then shows how each type does in each role.

## Credits

- Card names link to [pkmncards.com](https://pkmncards.com/), as the group's master spreadsheet does. Card scans
  are small copies of pkmncards' scans, saved once into `img/cards/` so visitors don't load them from pkmncards'
  servers.
- Deck photos are the group's own photos of their own cards.
- The site's own art (the region map, icons, rank badges, type icons) is original.
- The three Filbey's Trophy Cards are custom cards: official card art edited by Jade F.

## Disclaimer

Filbey's Cube is a free, non-commercial fan site. It is not affiliated with, sponsored by or endorsed by Nintendo,
The Pokémon Company or Game Freak. The same notice is in the site footer and on its
[Disclaimer page](https://tomfilbey.github.io/filbeys-cube/#disclaimer):

> Filbey's Cube is a free, non-commercial fan site. Pokémon, the Pokémon TCG, and all card names, text and images are
> © and ™ The Pokémon Company (Pokémon), Nintendo, Creatures Inc., GAME FREAK and/or Wizards of the Coast. English card
> images are the property of The Pokémon Company International, Inc. This site is not affiliated with, sponsored by or
> endorsed by them. Card scans are small copies of the scans on pkmncards.com. Deck photos are our own photos of our
> own cards. If you're a rights holder and want something removed, open an issue on the GitHub repo and we'll remove it.

Pokémon's published policy doesn't grant fan sites permission to use its art (support.pokemon.com, "Can I use
Pokémon images or materials?"). The organiser chose to keep the card previews and deck photos anyway, as card-database
fan sites do, with the notice above. Something you'd like taken down?
[Open an issue](https://github.com/TomFilbey/filbeys-cube/issues).

---

## For maintainers

Everything below is for whoever keeps the site running. The site is one self-contained `index.html`: no build step,
no installs. You need Node 22+ for the checks, tests and local server. You need Python for the data tools, and
Microsoft Edge for the browser tests.

**Quick start**

```sh
node tools/serve.mjs 8080     # then open http://localhost:8080
node tools/check.mjs          # run before every commit
```

<details>
<summary><b>Project layout</b></summary>

| Path | What |
|---|---|
| `index.html` | The whole app: styles, scripts and screens |
| `sw.js` | Service worker, so the site opens offline (network first, card scans cache first) |
| `manifest.webmanifest`, `icons/` | PWA manifest and app icons (`node tools/render-icons.mjs` re-renders the PNGs from `icon.svg`) |
| `data/cube.json` | Current card list, ban list, watch list, house rules, change log, retired cards |
| `data/events.json` | Every draft and its standings |
| `data/decklists/<date>.json` | Deck lists read from the photos, with confidence and notes: the source record |
| `data/cardtext.json` | Printed card text from pkmncards (`tools/fetch_card_text.py`) |
| `data/images.json`, `img/cards/{s,l}/<id>.webp` | Our card scans: `s` ~245 px for tiles, `l` ~600 px for popups and card pages. Cards not listed fall back to pkmncards |
| `data/retired-meta.json` | Category, type and stage for cards that have left the cube |
| `data/trophies.json` | The three custom Trophy cards |
| `data/issues.json` | Anything the tools couldn't reconcile (shown on the Data Quality page) |
| `data/sheet.json` | `{"url": ""}`: the optional Google Sheet url. Never put a passphrase here |
| `photos/*.jpg` | Deck photos, about 150 KB each (`tools/resize-photos.ps1`) |
| `google-sheet/Code.gs` | The Google Sheet connector (Apps Script), with setup steps at the top |
| `tools/` | Data tools, checks, local server |
| `tests/` | Browser tests (headless Edge over DevTools, no Playwright) |

Git-ignored and kept local only: `tools/aliases.local.json` (the player alias table), `review/` (the data-review
workbooks), `tools/.cache/`, and the standings screenshots `photos/*-00-standings.jpg`.

</details>

<details>
<summary><b>Data pipeline</b></summary>

The organiser's master spreadsheet stays the master for the **card list**. Re-run the extractor after each cube update
and the site picks up the new list, change log, ban list and watch list.

1. `python -I tools/extract_xlsx.py "<spreadsheet>" --photos`: spreadsheet to `data/*.json` (only after a cube update).
2. `powershell -File tools/resize-photos.ps1`: shrink new deck photos.
3. `python -I tools/apply_review.py`: apply the organiser's answers from the data-review workbook to
   `data/decklists/*.json`. Add `--dry-run` to preview. (`tools/make_review_xlsx.py` builds the next workbook.)
4. `python -I tools/merge_decklists.py`: resolve each deck list to card ids and write `cards[]`, `types[]` and `trophy`
   into `events.json`, add retired cards to `cube.json`, and log problems in `issues.json`.
5. `python -I tools/enrich_from_cardtext.py`: fill gaps from the printed card text (types and stages of rule-box
   Pokémon, plus the organiser's chosen exceptions).
6. `node tools/check.mjs`: validate everything.

Every step is safe to run again. New cards in the cube? Run `python -I tools/fetch_card_text.py` and
`python -I tools/cache_card_images.py`. The second downloads each scan once, politely, into `tools/.cache/img/`, and a
re-run only fetches new cards.

</details>

<details>
<summary><b>Running locally and tests</b></summary>

`node tools/serve.mjs 8080` serves the folder the same way GitHub Pages does. Browsers won't load `data/*.json`
from a page opened straight from a file, and service workers need localhost or https. Press Ctrl+C to stop.

Run the tests **one at a time**. Each one starts its own headless Edge.

| Command | Checks |
|---|---|
| `node tools/check.mjs` | Data model, every inline script compiles, sheet config holds only a url, PWA files exist, storage keys and caches stay in `fc-` |
| `node tests/smoke.mjs` | Every route renders at phone and desktop sizes, day and night, with no sideways scroll and no "NaN"/"undefined" |
| `node tests/replay.mjs` | Replay cursors, the region map and touch tooltips |
| `node tests/sheet.mjs` | The Google Sheet connector against a fake Apps Script (`--no-browser` for the Node part only) |
| `node tests/live.mjs` | The live draft: seeded engine, mulligan, timer, the three computer levels, deck builder, share links |
| `node tests/atmosphere.mjs` | Particles toggle, collapsing top bar, skip link, journey zones |

Most browser tests take an optional screenshot folder as their argument. `node tools/live-balance.mjs` plays
hundreds of headless practice drafts to check that the computer levels stay balanced.

</details>

<details>
<summary><b>Deploying</b></summary>

The site is hosted on GitHub Pages from this repo, at https://tomfilbey.github.io/filbeys-cube/. Merge to `main` and
Pages publishes it. There is no build step.

- Changed the list of files the service worker precaches? Bump `VERSION` in `sw.js` so old copies are cleared.
  Re-made an existing card scan under the same file name? Bump `IMG_CACHE`.
- The site shares `tomfilbey.github.io` with other apps (Rising Sun, Scythe). Only `fc-` caches and `fc-` storage
  keys belong to this app. `check.mjs` enforces this.

</details>

<details>
<summary><b>Recording a new draft</b></summary>

Use **＋ Record a draft** (a quiet link in the footer and on Drafts). Enter the date and packs × size, then one row per
player: place, player (with known-player chips), W-L-T, drop, deck name, types, and the **deck list** (search the
cube or paste names; unknown names are flagged).

It saves to the Google Sheet behind a passphrase, with conflict checks and offline drafts. The sheet isn't connected
yet (`data/sheet.json` has an empty url), so for now a recorded draft is kept in that browser only. To connect it,
follow the steps at the top of `google-sheet/Code.gs` and put the web app url in `data/sheet.json`.

Sheet tabs (columns found by header, new columns added at the end): **Drafts** (id, date, packs, packSize, post, note)
and **Results** (draft id, place, player, wins, losses, ties, dropped, deck, types, cards as `id×count` joined by `|`,
photo). Photos can't go in the sheet: drop them in `photos/`, run `tools/resize-photos.ps1`, and the site links them by
file name.

</details>

<details>
<summary><b>Players and privacy</b></summary>

- Players are shown as **first name + last initial** ("Thane C."). Full names never go in the public data.
- Spelling variants in the spreadsheet (nicknames, typos, first name only) are merged by the alias table in
  `tools/aliases.local.json`. It's git-ignored because it holds full names, so keep a copy somewhere safe. Without it,
  the extractor uses names as written.
- The standings screenshots (`photos/*-00-standings.jpg`) show full names, so they stay local only.

</details>

<details>
<summary><b>What a draft looks like (and what we know)</b></summary>

1. Each player opens **4 packs** of **15–18 cards** (depending on the player count), drafts, and builds a
   **60-card deck**. The first draft (2022-07-10) used 40-card decks; the group didn't like them.
2. **Swiss rounds** (3–4) are played. Final standings are ranked by match points, then opponents' win %.
3. Each deck is photographed and the results are posted.

So for each player and draft we know the **placing**, the **W-L(-T) record** (except the first draft), a **deck
name**, a **deck photo** and, from the photo, the **deck list**. The spreadsheet's "Cube Results" tab is the master. The
"Cube Result Person" and "Cube Result Type" tabs are hand-made summaries with known mistakes, so they aren't used. We
don't know who played whom, which is why ratings come from placings.

**Free pile:** Basic Energy, and since the 8/20/2024 update Blend Energy, sit in an unlimited pile anyone can take
from. They aren't drafted, so they have no win score or play rate.

**Singletons:** each printing is its own card, so a card id appears in at most one deck per draft. A repeat is flagged
as a likely misread. The one exception was Rare Candy: the cube held Rare Candy (Old) and Rare Candy (New) until New
was removed after the 4th draft.

</details>

<details>
<summary><b>Data model</b></summary>

**A card** (`cube.json → cards[]`)

| Field | Notes |
|---|---|
| `id` | A slug of the label, e.g. `calyrex-crz-17`. Stable; used in deck lists |
| `name` | The label as in the sheet: `"Calyrex CRZ 17"`, `"Nest Ball"`, `"Amulet of Hope ACE SPEC"` |
| `category` | `pokemon`, `supporter`, `item`, `stadium`, `tool`, `special-energy`, `ace-spec` |
| `type` | Pokémon only: `grass`…`colorless` (the sheet's columns). Rule-box cards get their printed type from `enrich_from_cardtext.py` |
| `stage` | `basic`, `stage1`, `stage2` (BREAK stays `break`) |
| `rulebox` | `EX`, `BREAK`, `GX`, `V`, `ex` (the sheet's multi-prize columns). The Cube tab's Rule box filter also reads the card text and name, so Radiant, Prism Star and the rest are found wherever they're filed |
| `status` | `owned`, or `considering` (pink in the sheet). Red ("proxied") is supported but unused |
| `url` | The pkmncards link from the sheet |

**The change log** (`cube.json → changes[]`): each update is `{title, date, afterEvent, out[], in[]}`. `afterEvent` is
the draft it followed. Walking the log backwards rebuilds the cube as it was at every draft, which gives each card's
availability: how many drafts it was in the cube for.

**A draft** (`events.json → events[]`): `n` (1…N in date order), `id`, `date` (`"YYYY-MM-DD"`), `post`, `players`,
optional `packs` and `packSize`, `deckSize` (40 or 60), `rounds`, `standingsPhotoFile`, and `standings[]` in place order.

**A standing:** `{place, player, wins, losses, ties, dropped?, recordEstimated?, trophy?, deck, types[], photoFile, cards[]}`

- `recordEstimated`: the first draft has no recorded W-L. Records were estimated with the usual 4-round Swiss spread
  for 10 players, shown as "≈ 3-1" and left out of match-win stats.
- `trophy`: which Trophy Card the deck played (`"1st"`, `"2nd"`, `"3rd"`).
- `player`: the display name ("Jordan N.").
- `deck`: the name the player gave it ("Toxic Shock", "Don't Play This") or its type. Shown as written, never used as
  evidence of what's in the deck.
- `types[]`: the recorded types, from the name where it names them ("Water/Dark" → water, darkness), otherwise from
  the deck list. The site only uses them for a deck without a list; a deck with a list takes its Main types (below).
- `cards[]`: `{id, count, confidence}`. Low-confidence cards show a "?" and are counted. The Data Quality page lists
  them for fixing.

</details>

<details>
<summary><b>The maths</b></summary>

**Rating:** TrueSkill, the same maths as our Rising Sun and Scythe apps (`MU0 25`, `SIG0 25/3`, `BETA SIG0/2`,
`TAU SIG0/100`), shown as **μ − 2σ**. A draft is one multiplayer game: each pair gets the 2-player update, scaled by
`k = 1/(players − 1)`. Placings are strict (already tie-broken). Drops keep their final placing. Snapshots after every
draft power the replay (`?at=k` on any route), the rating chart and the per-draft changes.

**Win score:** a deck's placement score is `(players − place) ÷ (players − 1)`. A card's or type's power is that
average shrunk toward 0.50 with a weight of 3 decks, `(Σ score + 3 × 0.5) ÷ (played + 3)`, shown × 100. The luck range
is how far from 50 a score could land from luck alone with that many decks.

**Card stats:** Available (drafts in the cube), Played, Play rate (Played ÷ Available; in small drafts not every card is
opened), Match win % (drafts with records only), Podiums. Cards that have left the cube keep their history with a
"Retired" badge.

**Types:** a deck's types are its Main types, everywhere on the site (icons, favourite types, awards, type win scores):
Main / Support / Tech come from points per stage (Basic 1, Stage 1 2, Stage 2 3, BREAK or LV.X 2), and a deck with two
Main types counts for both. A deck without a list falls back to its `types[]`. See "How are Main, Support and Tech worked out?" on the site for the cut-offs.

**Trophy Cards:** every 1st/2nd/3rd finish earns that variant, shown in each player's trophy cabinet. Each variant has a
card page with its play rate and how its decks placed.

</details>

<details>
<summary><b>Look and feel</b></summary>

"Region Map" design: parchment and a hand-drawn region map. The Stats hero has one town per draft, generated from the
draft list. Signpost headings, original geometric rank badges (Champion star, Elite Four hexagon, Gym Leader diamond,
Ace Trainer shield, Youngster triangle, Rookie square) and original hex type icons. The page background is a journey
through terrain zones with a dotted trail down the margin. Day and night themes; text contrast is WCAG AA.

</details>

<details>
<summary><b>Known data quirks</b></summary>

Settled with the organiser:

- The Person-tab extras (Pat B. at 2022-09-16, Ethan P. at 2022-07-10) were mistakes in that tab. The results column stands.
- Stephen H. 2-1 (2022-11-11) and Chandler B. 2-2 (2022-10-16) were filled in from a screenshot and a post.
- First-draft records are estimated (see `recordEstimated`).

Still open:

- **2024-08-18:** Chandler B. (3rd) and Stephen H. (5th), both Fighting, may share one deck photo.
- Win and loss totals don't balance in 2024-01-07, 2024-08-18 and 2024-12-08 (byes, a final, or typos). Ratings aren't
  affected.

</details>

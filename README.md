# Libregloom

A browser tabletop for gloom-likes. One rules engine (`src/play/rules.ts`)
runs every table: imported scenarios, the rules zoo fixtures and the original
Salt Vault encounter. It imports in Node without a DOM, so agents and tests run
rules cases headlessly.

With Node 24, run `npm ci` once, then `npm run dev` and open the URL it prints.
The home page links the Salt Vault, the play table and the rules zoo.

Working on miniatures or boards? Start with the [art handoff for incidentalstoat and Astra](docs/art/README.md).

## Checks

- `npm test`: the headless engine suite (`tests/engine/*.test.ts`, Node's
  test runner through tsx; well under a second). It loads every zoo fixture,
  runs each fixture's rule preview, GM edits and rollback, plays the Salt Vault
  to victory, runs the sim CLI, and replays scripted journals for every private
  import present against hashes recorded before the engines merged.
- `tools/cluster-test [-- specs...]`: the Playwright suite on a cluster job through `cc-job` (flake.nix supplies chromium and node_modules); needs nix and `cc-job` on the host.
- The two whole-game specs are tagged `@slow` and left out: before a merge add `--slow` to `tools/cluster-test`, or run `npm run verify:slow`.
- `tests/acceptance.spec.ts` is the join flow clicked as a person would, in Chromium and (`npm run verify:firefox`, and the cluster suite) Firefox. `LIBREGLOOM_URL=https://...` runs it against a deployed build.
- `npm run build && npm run verify`: the Playwright browser suite. Run
  `npx playwright install chromium` once; on NixOS set `CHROMIUM_PATH` to the
  path from `command -v chromium` inside `nix shell nixpkgs#chromium`.
  - No drawing: the functional suite runs on a test build whose renderer
    (`src/gl.ts`, `VITE_TEST_DRAW=0`) never rasterizes and creates no WebGL
    context, so swiftshader never starts. The scene graph, camera, picking,
    `screenOf`, tweens and `leaving()` run as normal. A test that reads pixels
    or tests motion or recordings is tagged `{ tag: '@visual' }`; those run in
    the `visual` project against a second dev server that really draws
    (`npm run test:visual` runs just them, 2 workers), on the integrated GPU
    if there is one. In software they draw low-effort (no shadows, a frame
    every 100 ms; `LIBREGLOOM_TEST_LOWFX=0` for full effects). The default `npm run verify` runs both. Setting
    `LIBREGLOOM_TEST_DRAW=1`, or any screenshot or recording variable
    (`LIBREGLOOM_SHOTS`, `LIBREGLOOM_UI2`..`UI4`, `*_SCREENSHOT(S)`), makes every
    test draw, since those are for people to look at.
  - Speed: files and tests run in parallel. `LIBREGLOOM_WORKERS=n` (or
    `--workers n`) sets the worker count; the default is half the cores, at
    most 8. `LIBREGLOOM_TEST_GPU=0` draws in software, `=vulkan` uses ANGLE
    over Vulkan instead of EGL. `tools/cluster-test` takes a shared iGPU slot
    for the visual phase; `--gpu none` draws in software (`--workers` and
    `--visual-workers` set the two phases).
  - While iterating, run the specs you touched plus `npm run test:smoke` (table,
    hand, decision bar, camp and bench basics, about a minute or two). Run the
    full suite once at the end.

## Running rules without a browser

    npm run sim -- push-into-trap tests/engine/scripts/push-into-trap.json
    npm run sim -- zoo/elements --json --preview
    npm run sim -- my-fixture.json commands.json --seed 7
    npm run sim -- --import ~/.cache/libregloom/gh2e --scenario 1 commands.json
    npm run sim -- zoo/difficult-and-hazardous --plan hound-1 --rules fh --action '{"move":3,"attack":2}'

The first argument is a bundled fixture (`<id>`, `zoo/<id>`, `salt-vault`) or
a fixture file; the second is a JSON list of engine actions, each bare (played
by seat 0, the host) or `{ "seat": 1, "action": { ... } }`. It prints the board,
the initiative order and the game log; `--json` prints the state summary, the
log and the journal; `--preview` adds the fixture's focus preview. A refused
command stops the run with its message and exit code 1. Content loads through
an injected reader (`tools/lib/node-fetch.ts` in Node, `browserFetch` in pages).
See [rules zoo and fixture format](docs/rules-zoo.md) for actions and fixtures.

## Tables and seats

The host's browser owns the journal (localStorage `libregloom-play:<room>`)
and sends each seat its own filtered view; guests keep no state. **Host this
table** (or **Host this scenario**) creates the table; **Open seat N** links
are the seat invitations. Locally, tabs in one browser profile connect over
BroadcastChannel and WebRTC. **Online** uses Trystero's Nostr relays for
discovery and WebRTC for commands; invitations pin the host's identity and
are private seat credentials. Keep the host tab open; reopening the host URL in
the same profile resumes the journal. Networks that need a TURN relay may fail.
The browser suite uses a controlled relay; try public relays with
`LIBREGLOOM_PUBLIC_RELAYS=1 npm run verify -- tests/salt-vault.spec.ts`.

Monsters play their own turns (elites first, ties left to the table; see
[Monster turns](docs/rules-zoo.md#monster-turns)); a table option steps through them one figure at a time.
Their ability cards run too: area attacks, push and pull, ally heals and conditions, summons, element
consumes and infuses. `npm run ai-coverage` prints, per imported edition, how much of the cards the
engine runs and what is left by hand.
Character cards run an action at a time on new tables (`?heroes=off` keeps the manual flow): play a
half and the table offers the legal hexes for a move, jump or fly (with the path), the targets in range
and sight for an attack, an area to place and turn, push and pull ends, heal, shield and condition
targets, and a hex for a summon; consumes name the element they spend and infusion waits for the end of
the turn. Anything the reader cannot structure is a "resolve by hand" action, and any action can be
skipped with a reason, logged as a ruling. `npm run hero-coverage` prints how much of the level-1 cards
the engine runs, per edition and class; the zoo's "Character turns" tables show each mechanic.
Every command is a log entry. The host can restore any earlier revision (later
entries stay in the log as an undone branch); other seats propose one.

## Playing a whole table alone

A seat controls a set of characters. With nobody else joined, the host runs every character from one tab:
**Play all heroes myself** (one click, any time) hands every character to the host, each with its own hand under a
tab, and the action panel follows whoever is acting. The host can reassign any character to any seat at any time
(logged as a ruling), and a guest can pick up an extra character with **Also play X**. Seats see the hands of every
character they control. Journals from before this replay unchanged.

## The camp

`camp.html` (the "Camp" link on the front page) pitches a camp: your name, the game, and optionally the bundled demo party (invented characters, no import needed). The camp is the home of a session. The host opens it, each guest gives a name and lands in it, and everyone sees the whole party, benched and retired characters included.

- Drag a character card onto a player's area (or use the card's menu) to say who plays it. A player can hold several; guests take unclaimed characters, the host can move anything.
- Each card carries a small still of the class's figure (one shared renderer; `src/camp/figure.ts` takes a recipe per class, so better models swap in with `registerClassModel`, and a client that has the owner's model pack stands each class it covers as that model).
- Click a card to open it full size, in a fixed frame so nothing moves when you change something. The owner or host edits:
  - **Items** as an inventory: a paper doll (head, body, legs, two hands, small slots by level) around a turntable figure you can drag to turn, and the inventory under it. Drag an item into a slot and out again; a wrong or full slot says why. Click or Enter does the same. The **Shop** button opens the camp's shop for this character (GH2E campaigns; see `docs/gh2e-start.md`).
  - **Perks** as a shelf: each checkmark box is a small tile showing the cards it takes out of the deck and puts in. Drag one onto the shelf to tick it, off to take it back.
  - The **modifier deck** as a pip per card, ordered null, -2, -1, +0, +1, +2, x2, then elements, conditions and rolling cards. What the last change added or removed glows for a moment.
  - The **hand** and the cards you own, drawn like the table's cards: drag cards into the hand and back, rearrange the hand (arrow keys too), within the hand size. Save hand writes it.
- After a scenario the character cards show +N beside the XP, gold, checkmarks and items they gained, until the next scenario starts or the banner is dismissed.
- The bench has a "New character" card.
- Each player marks ready. The host picks the scenario from the list; Start lights up when every player with a character is ready and reads "Start anyway" otherwise. Starting seats players by the assignments.
- Chat sits in the camp and becomes a collapsible panel at the table. It is kept for the session and is not part of the table journal.
- After a win or loss, "Return to camp" brings the party back with the results (XP, gold, resources, numbered treasures) already on the characters. Battle-goal checkmarks are not earned at the table yet.

The camp has its own small journal (`libregloom-camp:<room>`) next to the table's; it outlives any one table, so a reload lands in camp or at the running table. The network protocol is in `src/play/net.ts` (`hostSession`/`joinSession`; the old `hostTable`/`joinTable` still work). Snapshots without a phase are tables, so old invite links and saved sessions load as before. Camp bench states and two camp flights are in the state bench (`flights/camp-flight.json`, and `flights/camp-flight-2.json` for the character screen).

What the Digital import gives the camp: the roster (party and bench) with ticked perks, perk points, equipped and bound items, owned cards and the chosen hand. Retired characters are recorded by name and class only, so one appears only if the party page recorded it; unknown perks and items show as ids.

## Moving, selecting and editing at the table

Choosing a hex for a move shows a see-through figure where it would end and the path to it (an arrow for a push or
pull, with the see-through target); **Confirm** (or clicking the same hex again) commits it and the figure walks the
path, about 200 ms a hex. A rollback snaps back without a walk. Monster routes preview, then the monster walks.
This is presentation only: the engine and the journal are unchanged, and the suite runs with reduced motion so it
does not wait on animation.

**GM mode** (toolbar) holds the place-anywhere click and drag, the figure and door edit tools and the fixture round
tools. It is off in normal play (a click on the board moves a figure only to a hex it can reach) and on by default
on the rules-zoo fixtures. Two selections show at once: a solid ring and a filled tab for the character whose hand
and turn are open, a thin outline and an outlined tab for the one whose stats show; a hero tab also brings the
camera to that figure. A line the table cannot run shows the card's text, the exact line, what to do, **Done** or
**Skip it** with a reason, and one click to GM mode. Errors that end a flow (a bad or expired invitation, a seat
taken over, a table that will not open, a missing import) are a dialog in the middle of the page with the next step
as a button; passing notices stay a toast. A door that opens raises the new room's tiles, eases the camera to take
the room in and brings its monsters in after the floor.

## State bench and flights

Open [bench.html](./bench.html) to jump straight into an awkward moment instead of playing up to it. Each state is
built on the real engine and opens the real table (`play.html#bench=<id>`): table states (choosing cards for three
heroes, a half-played move, area placement, a push choice, a monster turn on a tie or mid-turn, an exhausted hero,
a long rest, a door reveal, victory and defeat, a "resolve by hand" step) and session states (hosting with an invite,
a guest joining, a wrong or expired invite, the host dropping or going quiet, a seat reopened elsewhere, loading a
saved table, an older or unreplayable save, a missing private import). Session states run the real host and guest
code over a fake transport; the **Bench** button on the toolbar switches it live between normal, slow, drop,
refuse, vanish and down (the host is gone), and shows what reached the wire. Bundled states use only zoo content.

**Save this moment as a bench state** (Log drawer, or the Bench popover) turns any live table into a state in the same
JSON format: download it, or load a file back on the bench page; it is also kept in this browser. States over a
private import stay local; do not commit them.

A bench state may hold back its last few commands (`leadIn`): the page loads the moment just before them and plays
them with their normal animations, so a door reveal or a monster's plan happens in front of you. **Reset** (the
toolbar, or the flight's dock) reloads the state from scratch.

The table puts every confirm, cancel, skip, end turn, tie choice and Done in one decision bar at the bottom centre
(nothing else on the page confirms anything; `tests/ui3.spec.ts` walks several states and fails if a stray one turns up).
Entering GM mode marks a checkpoint: figures you move leave a see-through copy where they stood, and leaving GM mode opens
a summary in plain words. **Commit changes** records the batch as one ruling (Undo last takes all of it back at once);
**Discard** returns the table to the checkpoint.

A flight is a JSON manifest of bench states, each with a question (`flights/first-flight.json`, about 12 states and
10 to 15 minutes; `flights/second-flight.json` re-asks the moments that went badly; `flights/third-flight.json` re-asks them over the
round-three layout: one decision bar, the hand as a list, physical card faces and the GM batch). Run one from
`bench.html#flight=<id>`. After each state you vote good, meh or bad, may add a tag (confusing, slow, ugly, great)
and a note, and can bookmark a moment at any time. The question stays on screen while you vote, and **Back to the
table** returns to the live state before you answer. **Reset this moment** reloads the state (recorded in the
results). **Annotate** puts a red drawing layer over the whole page (pen, arrow, text label, undo, clear); saving
keeps the strokes as fractions of the viewport plus a small WebP picture (under about 150 KB) of the 3D canvas and
the page's panels with the strokes on top, several per state. The panels are painted by a small built-in painter
(`src/bench/dom-paint.ts`: boxes, borders and text, no gradients or shadows), not a browser screenshot.

The run is kept in this browser until the end, when one results JSON (schema 2: vote, tag, note, time spent,
bookmarks, resets, annotations, state id and engine version per state) downloads. Version 1 files still read. Merge
result files into a short Markdown summary per state with
`npm run flight-summary -- --out summary.md results-a.json results-b.json`; the pictures are written next to the
summary in `summary-images/` and linked from it (without `--out` the summary goes to stdout and only counts them).

Seats send a heartbeat: a guest that hears nothing from the host for a few seconds shows "Lost the host —
reconnecting…" with "connection lost 15 s ago" counting up and, once it has tried again, "retry 2 · last try 3 s
ago" (it knocks again every four seconds), and recovers by itself when the host returns; the host marks a silent
seat "away 15 s". "Refused" is only for the host's own refusal of an invitation. This is transport only; journals
are untouched.

## The Salt Vault

[Play The Salt Vault](./play.html?fixture=salt-vault) hosts the original
three-seat encounter on the play table: the room, opening positions and six
Strike/Stride cards from `src/content/salt-vault.json` (Strike is the top half,
attack with range 3; Stride the bottom, a move), and two guardians that act at
initiative 55. The guardians are run by the table like any monster group, as
on imported scenarios. Defeat both to win.

## Asset audition and campaign archives

Open [Asset audition](./audition.html) from the table header. Environment,
hero and enemy selections use local miniatures, standees and procedural scenery.
The larger layouts are synthetic rendering and roster fixtures.

Use Download sample pack to inspect a `.lgcampaign` archive and Open a pack
to preview it. See [campaign format and scale targets](docs/campaign-packs.md).

## Rules zoo and GM mode

Open [Rules zoo](./zoo.html) from the home page. Each fixture isolates one
mechanic (forced movement, jump and flying, AoE, range and line of sight,
every condition, shield and retaliate, elements, summons, doors, loot,
persistent and lost cards, long rest, exhaustion, initiative ties, elites and
a dense board) and opens on the play table with its rule preview ready. GM
edits (HP, place or remove figures, elite, terrain, doors, coins, card uses,
counters, the round) are journal commands logged as rulings the host can roll
back. Load any fixture with `play.html?fixture=zoo/<id>` (or `?fixture=<id>`); save the current
table as a fixture from the fixture panel. See
[rules zoo and fixture format](docs/rules-zoo.md).

## Playing from your own Gloomhaven Digital install

If you own Gloomhaven Digital, import its rules data once on your machine:

    npm run import-digital                      # finds the Steam install and newest campaign save
    npm run import-digital -- --install DIR --save PATH/Campaign_X.dat

This reads the game's own modding-format data, without decompiling or
extracting art: the `Rulebase/*.ruleset` archives (YAML cards, classes and
monsters, plus the `.lvldat` scenario maps), `LanguageExport.csv`, and
optionally a campaign save for your party. Base and DLC rulesets are merged.
The result goes to a private, CACHEDIR-tagged cache, by default
`~/.cache/libregloom/digital`, staged and then swapped in. The dev server
serves it to the play table and the camp at `/private/digital/`. It is
never built into `dist`. Every player imports from their own copy. Never commit
or share the cache.

Levels and saves are .NET BinaryFormatter streams, read by
`src/import/nrbf.ts`. Map tiles use pointy-top odd-r offset coordinates and
are mirrored from Unity's left-handed axes. Monster and prop placements
carry a per-party-size code: 0 normal, 1 absent, 2 elite. This was confirmed
against a three-player spawn Digital recorded in a scenario checkpoint. The
campaign tests run only where a private import exists.

Map tiles flagged 2 are the half hexes at a tile's border and are drawn as
wall. The table uses the optional local model pack, directional sheets and
class standees, with procedural summons in `src/art/skin/tokens.ts`.
Scenery uses the props in `src/art/prop-look.ts` and wall sconces with
flickering, shadow-casting torchlight from `src/art/torchlight.ts`.

## Gloomhaven Second Edition, Frosthaven and other boxes

`npm run import-ghs` imports Gloomhaven Secretariat's open game data
(github.com/Lurkars/gloomhavensecretariat) into the same private-cache format:

    npm run import-ghs -- --edition gh2e --edition fh --edition gh --edition jotl

The first run fetches Secretariat's data folder into
`~/.cache/libregloom/src/ghs` (a shallow, sparse clone; run `git pull` there
to update it). Pass `--data DIR` to use another checkout, or `--no-fetch` to
fail instead of fetching.

Each edition lands in `~/.cache/libregloom/<edition>` and the dev server
serves it at `/private/<edition>/`. Pick the game with `?edition=gh2e` (or
`fh`, `gh`, `jotl`, `digital`) on the play and party pages, or from the
lobby's Game menu. Campaigns are stored per edition. Without a campaign
party the lobby offers a quick level-1 party; the party page's **New
character** recruits level-1 characters of any class.

The import brings classes, ability cards, perks, summons, monsters and
their ability decks, items, scenarios with per-party-size spawns, the rooms
their sections reveal, scenario notes, Frosthaven loot-deck configs, and
the campaign files (events, buildings, battle goals, personal quests,
treasures, sections, pets, trials, challenges, favors) with their English
text. Card data can be corrected per class in
`~/.cache/libregloom/overrides/<edition>/<class>.json` (`replace`, `rename`
with `from`, `add`), applied on import.

Secretariat has no map geometry or book prose. Without a layout source a
scenario gets a generated placeholder map (one hexagonal floor per room,
chained by doors). Real maps and book pages come from copies you own, each
read into the private cache and never committed:

- `npm run import-tts` reads a Tabletop Simulator mod save (Frosthaven
  Enhanced: tile meshes, overlays, monsters per party size, book text) into
  `tts/<edition>/layouts.json` and `books.json`.
- `npm run import-book-maps` reads maps transcribed from the scenario book
  (one JSON per scenario: rooms, doors, monsters per party size).
- `npm run import-site` reads a local dump of a scenario-map site's data
  (`site/<edition>/maps/*.json`, `infos.json`, `images.json`; the dump tool
  is not included) into layouts, chest treasure numbers and the book pages
  each scenario and section shows.
- `npm run import-books` extracts scenario and section text.

Book page images go in `~/.cache/libregloom/tts/<edition>-books/{scenario,
section,solo}/` and the dev server serves them at `/private-books/`. The
play view's story panel shows the scenario pages, each section read (a
Frosthaven section cropped to its own box), and the conclusion once the
scenario is won. With those sources, all GH2E campaign scenarios and every
Frosthaven scenario with a fixed map use real maps; the Frosthaven Random
Dungeon, built from room and monster cards at the table, still plays on a
placeholder. Crossover classes follow the
rulebook: Frosthaven classes are offered in Gloomhaven Second Edition and
the other way round.

The table follows the edition's rules (`manifest.json` `ruleset`):

- Frosthaven / GH2E conditions: ward halves (rounded down) and brittle
  doubles the next damage, and together they cancel; any damage ends
  regenerate; regenerate heals 1 at the start of the turn before wound;
  bane deals 10 at the end of the figure's next turn; impair expires;
  safeguard blocks the next negative condition or curse; a heal clears
  wound, poison, brittle, bane, infect and rupture, and poison or infect
  stops it restoring HP. These follow Secretariat's condition handling
  (`ConditionManager.ts`, `Condition.ts`).
- Bless and curse cards are shuffled into the right deck, count as x2 and
  null, and return to the supply when drawn. Ten blesses in play in all;
  ten monster curses and ten character curses, counted separately.
  Modifier cards that bless or curse are applied automatically; card prose
  on a modifier is shown, never applied.
- Frosthaven: monsters drop no money; loot tokens draw from the scenario's
  loot deck (money by scenario level, materials and herbs by party size).
  The Frosthaven no-drop rule and the loot values come from the rulebook as
  Secretariat encodes it; first-edition boxes keep money drops.
- Summons come from each class's data, with HP formulas evaluated for the
  character's level, and leave the board when their owner is exhausted.
- Monster health and attack formulas ("7xC", "C+2", "Math.floor(7xC/2)")
  are evaluated for the party and rounded like Secretariat; level offsets
  ("living-corpse:+1") use the offset level's stats. Values that depend on
  the scenario book (X, V) read 0 and are listed in `manifest.json`
  `problems`.

Scenario special rules run on the table from Secretariat's rule data:
round conditions (`R == 1`, `R % 2 == 0 && C > 2`) fire at the start or
end of a round or whenever their checks hold (an escort dead, graves
destroyed, a monster present); they deal damage, heal, give or remove
conditions, shuffle bless and curse into decks, set health, remove
figures, spawn monsters (counts such as "one ooze per tree still
standing"), set elements, read sections, turn other rules off and win or
lose the scenario. Checks only see figures in revealed rooms. The importer
lists any rule expression it cannot evaluate in `manifest.json`. Rules that depend on campaign achievements
are listed at setup for the host. Objectives and escorts are figures with
health formulas (`6+2xL`). **Read section** in the Monsters panel reveals a
section's rooms and brings its rules into play. Opening a placeholder door
only reveals the next room and names the section it belongs to, because
the generated map cannot know which section the book reads there.

Playing a card half applies what it does to the character: shield and
retaliate on self (for the round, or while a persistent card stays
active), heals and positive conditions on self, bless, Loot X (every token
and treasure within range of where the character ends the turn), and
element consumption with its bonuses (the decision bar asks whether to consume
before the half is played; consuming is optional). Effects inside a card's prose ("If an enemy has died this round,
perform: Heal 1") and in identity forms or boxes stay with the players. A
half that already took effect cannot be taken back; restore an earlier
revision from the log instead. Its attack opens in the
resolver with value, range, target, pierce, conditions and curse filled in.
Persistent lost halves stay active before going to the lost pile. Cards are chosen by dragging them into the primary and secondary zones (a click fills the first empty zone), the hand and the discard and lost piles reorder by dragging, and a short or long rest asks to confirm first. Items
ride along from the party: use them (use circles are counted), they become
spent or consumed by their type, a long rest refreshes spent items, impair
blocks them, and items with -1 icons add -1 cards to the deck.

The party page adds, for Frosthaven, an **Outpost** panel: the week and
season with the sections the calendar schedules, morale, soldiers,
inspiration and defense, the Frosthaven supply, buildings (built and
upgraded from the supply, party gold and prosperity, or wrecked and
rebuilt) and the four event decks with their full text; resolving an
outcome applies morale, gold, resources, prosperity, inspiration,
soldiers, follow-up events, scheduled sections, building changes and
unlocks. Characters carry their own resources and craft or brew items at
the right building: materials come from the character, herbs from the
character and then the supply, and component items are used up
(Secretariat's crafting rules). Characters give gold to the party for
buildings; buildings without a prosperity unlock need **Unlock** when the
story opens them.
**Enhancements** put stickers on owned cards for gold with Secretariat's
cost rules (Frosthaven/Second Edition or first-edition table, multi-target,
lost, persistent, card level, earlier stickers, the enhancer building);
the table shows them and applies +1s, conditions, jump and elements.
Prosperity levels follow each edition's thresholds.

The party page's **Campaign sheet** and each character's **Quest &
retirement** section run the rest of the campaign (rules from the
Gloomhaven 2025 rulebook's City Phase and campaign sheet, and Secretariat's
managers where the rulebook is silent or for Frosthaven):

- GH2E faction reputation (Demons, Merchant's Guild, Military: -10 to 12,
  or 20 once a faction's envelope opens), the Great Oak (donations count
  toward prosperity), imbuement and inspiration. Prosperity, imbuement and
  reputation thresholds read their sections, and a section's rewards and
  scenario unlocks are applied.
- Class unlocks (starting classes open; unlocking a class adds its events),
  personal quests (draw two, keep one, track each requirement), retirement
  (prosperity, the quest's class or a random scenario and item design, the
  next quest, the class's and the quest's sections, a second quest for
  inspiration) and abandoning, perk marks for a player's retired characters,
  starting gold by prosperity, prosperity levelling and masteries.
- Battle goals (deal three, keep one), the treasure index, GH2E city and road
  events, the GH2E shop supply, and Frosthaven pets, trials, challenges and
  favors.
- A finished table sends each character's XP (with the success bonus),
  gold, resources and numbered treasures to the party page, which pre-fills
  **Record an outcome** with them and the scenario's own rewards, unlocks
  and conclusions.

Every random draw happens in the page and travels in the command, so a
saved campaign replays the same way.

Still resolved by hand: monster focus and movement, push, pull and area
targeting, effects on other figures (heals and conditions on allies,
summoning placement), objective and escort turns, spawn positions on
placeholder maps, outpost attacks, the town guard deck, campaign stickers,
battle goals and personal-quest progress from the table, item reputation
requirements (not in the data), and the text of campaign sections that no
scenario page shows. Solo scenarios have no maps for GH2E.

## License and content

Libregloom's code is released into the public domain under the
[Unlicense](UNLICENSE). One folder is the exception:
`src/ui/icons/gloomhaven/` holds the card, status and element icons, taken
from the Gloomhaven creator files that the publisher shared under
CC BY-NC-SA 4.0 (attribution and source in its `LICENSE.md`); those files are
not Unlicense and are non-commercial only. Everything else stays Unlicense.
Apart from those icons the repository contains no content from Gloomhaven or
Gloomhaven Digital. The optional importer reads a copy you
own from your own install into a private local cache. Never commit or
share that cache.

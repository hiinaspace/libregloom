# Libregloom

Round 0 is a local WebGL tabletop with original content.

With Node 24, run `npm ci` once, then `npm run dev` and open the URL it prints.
Drag the board to orbit and scroll to zoom. Select a miniature by clicking its
hex or its name, then click an empty hex to move it. Reset restores the opening
positions and camera.

Run `npx playwright install chromium` once for browser verification, then
`npm run build` and `npm run verify`.

On NixOS, use its Chromium build by setting `CHROMIUM_PATH` to the path
returned by `command -v chromium` inside `nix shell nixpkgs#chromium`.

## Local multiplayer

Start Vite and choose **Host a local table**. Open seat 2 and seat 3 in
separate tabs in the same browser profile. Commit one card in each tab,
then use the host's target-choice button. Close seat 2 and open it again
from the host's link to resume the choice. After resolving it, use the
host's rewind button to restore the same draw.

BroadcastChannel exchanges connection descriptions within the browser
profile. Ordered WebRTC data channels carry commands and seat-specific
snapshots. Keep the host URL to resume its journal in that browser.
Clearing this origin's site data clears the journal. The host and guests
share an origin in this local setup, so browser storage is accessible
from developer tools in that profile.

The current transport needs all tabs on the same browser profile and
origin. A Trystero transport can implement the same link interface for
remote play. Remote signaling and cross-network connectivity still
need their own integration test.

## The Salt Vault

Choose **Play The Salt Vault** to host the original three-seat encounter,
then open both guest seats. Commit two distinct cards. The strike card sets
initiative, and the stride card sets your movement allowance. Your hero can
move and strike in either order. Strikes reach three hexes and draw a seeded
modifier. End the turn to discard the cards. Rest trades the oldest discarded
card for the rest of that pile and two health.

Overkill opens a table ruling. Assign the excess damage to the other guardian
or waive it. The host can rewind that ruling immediately, preserving the
attack and its draw. Defeat both guardians to secure the vault.

The hand shows each card's Strike and Stride halves. Click one half on each
of two different cards, then commit. Reusing a card for the other half clears
its previous assignment. Committed cards stay visible during the turn.

The original card catalog lives in `src/content/salt-vault.json`. The loader
validates schema version, unique IDs, and numeric fields before use. Keep the
existing order within this pack because saved turns currently use card indices.

## Online tables

Serve the same build at a trusted HTTPS address that all players can
reach. Choose **Host an online table** and send each player their own seat
invite. Keep the host tab open during play. The host can reopen its URL in
the same browser profile to restart the table with the existing journal
and host identity. Treat links as private seat credentials. The host URL
contains credentials for both guest seats.

Online mode uses Trystero's Nostr relays for discovery. Game commands and
seat-filtered snapshots go to the host or the named guest over WebRTC.
Guest invitations pin the host's Trystero identity. The local table uses
BroadcastChannel for discovery and works without any public relay.

The localhost preview is useful for testing. An invite copied there
still points at localhost. For a real game, create the table from the
HTTPS address your party will use. Networks that require a TURN relay
may fail to connect with the current configuration.

The standard browser suite uses a controlled relay for reproducibility.
To try the online check against public relays, run
`LIBREGLOOM_PUBLIC_RELAYS=1 npm run verify -- tests/online.spec.ts`.

The encounter marks legal destinations in mint and valid strike targets in
coral. Open **Game log** to follow moves, attacks, rulings and restores.
The host can restore the state after a logged action. Later actions stay
in the log as a rewound branch. Restoring an unresolved attack preserves
its draw. The log records that a player committed a plan without exposing
the other seats' card choices.

The Salt Vault also loads its original salt-seal prop as a glTF mesh with
an embedded PNG and a base-color material. The standalone board still
runs if the optional prop fails to load.

During your turn click a committed card half, then choose a destination or strike target. A movement preview
shows a legal shortest route, and a strike preview shows the target, its
health, and its distance from the active hero. Confirm to commit the action,
or press Escape to discard the preview. Previewing consumes neither a move
nor a modifier draw.

The authored content pack now includes the objective, axial room tiles,
starting positions, and readable rules for both card halves. The viewer
and encounter use the same validated room data. Each card's prose is
displayed as text. Numeric fields still define the prototype's supported
Strike and Stride actions.

## Asset audition and campaign archives

Open [Asset audition](./audition.html) from the table header. Environment,
hero and enemy selections can be mixed from the Kenney and KayKit samples.
The larger layouts are synthetic rendering and roster fixtures.

Use Download sample pack to inspect a `.lgcampaign` archive and Open a pack
to preview it. See [campaign format and scale targets](docs/campaign-packs.md).

## Rules zoo and GM mode

Open [Rules zoo](./zoo.html) from the table header. Each fixture isolates one
mechanic (forced movement, jump and flying, AoE, range and line of sight,
every condition, shield and retaliate, elements, summons, doors, loot,
persistent and lost cards, long rest, exhaustion, initiative ties, elites and
a dense board) and opens a sandbox table with a preview ready. GM mode lets
the table change anything, and every change is a game log entry the host can
roll back. Load any fixture with `?fixture=zoo/<id>`; save the current table
as a fixture from the sidebar. See [rules zoo and fixture format](docs/rules-zoo.md).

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
serves it to [Campaign import](./campaign.html) at `/private/digital/`. It is
never built into `dist`. Every player imports from their own copy. Never commit
or share the cache.

Levels and saves are .NET BinaryFormatter streams, read by
`src/import/nrbf.ts`. Map tiles use pointy-top odd-r offset coordinates and
are mirrored from Unity's left-handed axes. Monster and prop placements
carry a per-party-size code: 0 normal, 1 absent, 2 elite. This was confirmed
against a three-player spawn Digital recorded in a scenario checkpoint. The
campaign tests run only where a private import exists.

Map tiles flagged 2 are the half hexes at a tile's border and are drawn as
wall. The viewer dresses each scenario with the CC0 kit in
`public/models/kit`: figures are kitbashed by monster or class name in
`src/art/kit.ts`, and wall sconces with flickering, shadow-casting torchlight
come from `src/art/torchlight.ts`. To rebuild the kit from the downloaded
archives, run `npm run pack-models -- DIR`.

## Gloomhaven Second Edition, Frosthaven and other boxes

`npm run import-ghs` imports Gloomhaven Secretariat's open game data
(github.com/Lurkars/gloomhavensecretariat) into the same private-cache format:

    git clone --depth 1 --filter=blob:none --sparse https://github.com/Lurkars/gloomhavensecretariat ~/.cache/libregloom/src/ghs
    git -C ~/.cache/libregloom/src/ghs sparse-checkout set data
    npm run import-ghs -- --edition gh2e --edition fh --edition gh --edition jotl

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
element consumption with its bonuses (untick **consume elements** to keep
them). Effects inside a card's prose ("If an enemy has died this round,
perform: Heal 1") and in identity forms or boxes stay with the players. A
half that already took effect cannot be taken back; restore an earlier
revision from the log instead. Its attack opens in the
resolver with value, range, target, pierce, conditions and curse filled in.
Persistent lost halves stay active before going to the lost pile. Items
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
[Unlicense](UNLICENSE). The bundled sample models are CC0 (see
`public/models/audition/CREDITS.md`). The repository contains no content
from Gloomhaven or Gloomhaven Digital. The optional importer reads a copy you
own from your own install into a private local cache. Never commit or
share that cache.

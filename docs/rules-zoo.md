# Rules zoo, fixtures and the headless engine

A fixture is a whole starting board in a small hand-written JSON format. It
loads into the play engine (`src/play/rules.ts`) as a table's initial state
(`src/engine/table.ts`), so fixtures, imported scenarios and the Salt Vault run
on the same reducer, journal, game log and rollback. Nothing in `src/engine`,
`src/play/rules.ts` or `src/content` touches the DOM, three.js or the network.

## Where fixtures open

- Browser: `play.html?fixture=<name>` shows a lobby (**Host this table**,
  optionally online); add `&host=1` to host locally at once. Old links
  (`/?fixture=...`, `/?encounter=1`) redirect there.
- Node: `npm run sim -- <name|file.json> [commands.json] [--json] [--preview]`,
  and the tests in `tests/engine` (`npm test`).

Names:

- `zoo/<id>` (or just `<id>`): a bundled fixture from
  `src/content/zoo/fixtures.ts`. The [zoo index](../zoo.html) lists them with
  what to look at.
- `salt-vault`: the original encounter (`src/content/zoo/index.ts`).
- `local/<name>` (browser only): a fixture saved from a table with *Save as
  fixture*, in this browser's localStorage under `libregloom-fixture:<name>`.

The journal carries the whole fixture in its setup, so a table replays even if
the bundled fixture changes later.

## Commands, rulings and GM edits

A command script for the CLI is a JSON list of engine actions (`Action` in
`src/play/rules.ts`), each bare (played by seat 0, the host, who may act for
anyone) or `{ "seat": 1, "action": { ... } }`. The common ones:

| Action | Example |
|---|---|
| choose cards | `{ "type": "plan", "hero": "rope", "plan": { "cards": [1, 2], "lead": 1 } }` (card ids are deck order, from 1) |
| play a half | `{ "type": "use", "card": 2, "half": "top" }` |
| move | `{ "type": "move", "figure": "rope", "hex": { "q": 3, "r": 2 } }` |
| push or pull | `{ "type": "move", "figure": "hound-1", "hex": {...}, "forced": "push", "by": "rope", "amount": 2, "path": [start, ..., end], "reason": "Shoulder Check" }`; traps on the path spring. The path must step to adjacent open hexes, at most `amount` of them, each strictly farther from (push) or closer to (pull) `by`, past no obstacle or figure. Any seat may rule an off-rules path with a `reason`; the log says what was off the rules |
| attack | `{ "type": "attack", "attacker": "rope", "target": "hound-1", "value": 3 }` (draws a modifier) |
| condition | `{ "type": "condition", "figure": "hound-1", "condition": "stun", "on": true }` |
| element | `{ "type": "element", "element": "fire", "level": 2 }` |
| end a turn | `{ "type": "end-turn" }` |
| undo | `{ "type": "rollback", "to": 3 }` (host only) |
| GM edit | `{ "type": "gm", "edit": { "kind": "hp", "figure": "monk", "hp": 4 }, "reason": "why" }` |

GM edit kinds: `hp` (and `maxHp`), `place` (a monster, summon or objective at a
hex), `remove`, `revive`, `teleport` (no traps), `elite`, `initiative` (a monster
group's, or `null` for its ability card), `terrain` (`obstacle`, `trap`,
`hazardous`, `difficult` or `null`), `door` (open or closed), `coins`, `uses`
(on an active card), `counter` (a fixture objective), `round` and `end-round`.
Each is logged as `GM: ...` with `(ruling by seat N: reason)`, and undone by
restoring an earlier revision like any other command.

Rule helpers in `src/engine/geometry.ts` read any table: movement reach for
walk, jump and fly (difficult terrain costs 2; traps and hazards are noted),
push and pull end hexes, area patterns with rotation, line of sight and
initiative ties. A fixture's `focus` picks the helper its table previews
(`previewFocus`); push and pull end hexes confirm as one forced `move`.

Monster AI is a pure module (`src/engine/monster-ai.ts`, see below). New tables
run monster turns with it (see "Monster turns" below); tables saved before that
keep playing monsters by hand. Left to rulings: hazardous terrain damage, and
card effects on other figures.

## Monster turns

When a monster group's turn comes, the host's table plays it: elites first, then
by number, each figure reading the group's ability card, planning with
`planMonster` (the rule set follows the table: Digital and first-edition
imports use the Gloomhaven flags, Jaws of the Lion its own, GH2E and Frosthaven
theirs) and then moving and attacking. Every step is an ordinary journal command
(`{ "type": "monster", "step": { "kind": "plan" | "heal" | "move" | "attack" | "pick" | "manual" | "resume" } }`),
logged readably, so any step can be restored from the log and ruled over by hand.
Moves spring every trap on the route; attacks go through the ordinary attack
(modifier draw, shield, retaliate, the card's conditions).

- **Choices.** When the rules leave a tie (the focus, where to move, whom to
  attack), the turn stops and the table view carries `monsters.turn.pending`
  with the options. Any seat picks (`{ "kind": "pick", "choice", "value" }`) by
  button or by clicking the highlighted hex or figure; the engine then carries on.
- **By hand.** A card with an effect the engine does not run (elements, area
  attacks, pushes and pulls, summons, loot, heals on allies, special rules) makes
  the group's turn manual: the log says "resolve by hand" with the lines, and the
  ordinary controls and End turn finish it.
- **Modes.** `monster-mode`: `run` (all figures, pausing only on choices),
  `step` (one figure per click on Next figure) or `off`. A rollback during a monster turn
  holds the engine until the host resumes it. A journal without a mode (a table
  saved before monster turns) never runs them.
- **Ability cards beyond move and attack.** `src/engine/card-read.ts` is the one reader of a
  monster ability card (the engine and `npm run ai-coverage` both use it); what it cannot run
  stays "resolve by hand". The driver works each effect out and the reducer checks it, as a
  journaled `{type:'monster', step:{kind:'extra'}}` step. Where the rules leave a choice, the
  turn pauses on a pending `effect` with the options listed.
  - *Area attacks.* Digital `AreaEffect` (`x,y,G|x,y,R`, doubled-width) and Secretariat
    `ActionHex` (`(x,y,active|target)`, odd-r) both become the solver's pattern; a pattern
    with the attacker's hex is a melee area (range 0), one without is placed within range.
    Each hit is an ordinary attack with its own modifier draw.
  - *Push and pull.* The target moves the greatest distance a legal path allows (GH2E/FH FAQ
    5.8: the path must give the maximum, unlike the first edition); equal ends are a pick, the
    options listing each hex and any trap on its path. A push goes before a pull on the same
    card (the rules do not order them; the order is assumed). Only the pushed target needs
    line of sight, not each hex it crosses (FAQ 5.1).
  - *Heals and positive conditions on allies.* The heal goes to the ally in range with the
    most missing hit points; a positive condition to the closest ally that lacks it, then the
    one that acts first, then a pick (Frosthaven rulebook p. 43). Shield and retaliate on
    allies are applied to every ally in range.
  - *Summons.* The new standee goes in an empty hex (no overlay tile, no figure; FAQ 5.1) next
    to the summoner, as close to an enemy as possible; a tie is a pick. A summon of the same
    class does not act this turn; a class that has no turn yet joins the round by its ability
    card, as a room's monsters do when revealed.
  - *Elements.* A consume applies its bonus (attack, range, target, push, pull, pierce,
    conditions, self heal) when the element is strong or waning, once for the whole group,
    when the first figure acts. An infuse happens after the group's turn only if a figure
    acted (the FAQ: any monster performing any ability). Wild and "any" consumes stay by hand.
  - *Not automated.* Spawns from scenario rules, objectives and escorts, and card texts the
    reader does not recognise. `npm run ai-coverage` prints the share of card actions run by
    the engine per edition, with the by-hand kinds that remain most often.
- **Headless.** `nextMonsterAction` / `runMonsters` in `src/engine/monster-turn.ts`
  take a table's state and return the next command; replaying a journal never calls
  them. The play table has no thin walls, wall hexes or ice, so the oracle
  scenarios that need them are not played end to end.

## Fixture format

A fixture is JSON (`schema: 1`). Required fields are `id`, `title`,
`category`, a one-line `look` note, `map` and `figures`.

`map` is a list of rows of space-separated tokens in odd-r offset
coordinates: odd rows sit half a hex to the right. A token is one terrain
character with an optional room letter prefix (default `A`):

| Token | Meaning |
|---|---|
| `.` | floor |
| `#` | obstacle |
| `^` | trap (damage from `trapDamage`, default 3) |
| `~` | hazardous terrain |
| `:` | difficult terrain |
| `\|` | closed door (it joins its room and every room beside it) |
| `$` | one coin; `$3` is a stack of three |
| `-` | no hex |
| `*` | icy terrain (monster AI only; the table treats it as floor) |
| `=` | wall hex: blocks movement and sight (monster AI only; not a floor on the table) |

Rooms listed in `hidden` stay unrevealed until a door into them opens.

Figures give `at: [column, row]` in the same offset coordinates, plus `id`,
`name`, `kind` (`hero`, `monster`, `summon`), `hp` and optional `maxHp`,
`seat`, `owner` (a summon's hero), `group` and `standee` (monsters; the group
defaults to the name without its number), `elite`, `flying`, `initiative` (a
monster group's; characters take theirs from the cards they choose),
`conditions`, `shield`, `retaliate`, `move`, `attack`, `range` and `look` (a
model name). A monster group's first normal and first elite figure set the
group's stats (shield and retaliate included); a character's shield and
retaliate last for the round, and what an active persistent card already gives
is not counted twice. At most four characters; characters without a `seat` take
the next free one.

`hands` maps a hero id to `hand`, `active` (`{ card, half, uses }`), `discard`
and `lost` card ids from the zoo deck (`src/content/zoo/deck.json`) or from the
fixture's own `cards`. `elements` (`strong` or `waning`), `objectives`
(progress counters), `round`, `win` (`["Kill all enemies"]`) and `focus` (the
figure, card half, tool and target to preview on load) are optional.

Saving a table writes the same format. Coin stacks keep their count; doors
that were opened save as floor.

All zoo content is original. Do not add text, art or data from any
published game.

### Thin walls and monster-AI cases

`walls` lists thin walls: `{ "at": [column, row], "edge": 0 }` puts a wall on one
edge of that hex, numbered as `neighbors` in `src/engine/geometry.ts` (0 east,
1 north-east, 2 north-west, 3 west, 4 south-west, 5 south-east). A wall blocks
movement and sight across the edge; the play table does not read it yet.

`ai` marks a monster-AI case: `figure` (the monster that acts), `action` (what
its card says: `move`, `mode` of `walk`, `jump`, `fly` or `teleport`, `flying`,
`attack`, `range`, `targets` as a number or `all`, `aoe` as relative hexes,
relative to the attacker for a melee pattern and a free-standing shape for a
ranged one), `outside` (`wall`, the default, makes hexes beyond the map block
sight like a table's edge; `open` does not) and `expect`, the plans the rules
allow per rule set (`gh`, `jotl`, `gh2e`, `fh`) as a destination `[column, row]`
and the figures attacked. A figure's `muddle`, `stun`, `immobilize` and
`disarm` conditions apply. Cases are checked by `tests/engine/monster-ai.test.ts`.

## Monster AI

```ts
planMonster(scene, figureId, action, rules = 'gh', conditions = []): MonsterPlan
```

`scene` comes from `sceneFromFixture(fixture)` or, for a play-engine table,
`sceneFromBoard(boardOf(content, state), figureId)`. The plan holds the focus
(`focus.ids`, and `focus.tie` when the rules leave the pick to the players), every
equally valid `options` entry (destination, path, cost, traps, attacked
figures, area hexes) and `choices`: the kinds of choice the players make
(`focus`, `destination`, `targets`). An empty `choices` means the turn can run
on its own. Rule flags per edition are data in `monsterRules`: `gh` (also used
for Digital imports), `jotl`, `fh`, and `gh2e`, which follows the Frosthaven
rulings (FAQ 5.1, 5.7, 5.8) because there is no separate oracle for it.

`npm run sim -- <fixture> --plan <figure> [--rules fh] [--action '{"move":3}']`
prints a plan. `npm run ai-oracle` runs the 182 converted scenarios
(`tests/engine/monster-ai/`, from AluminumAngel/gloom, MIT) and prints pass
counts per rule set.

Not yet covered: push and pull by monsters, summons, heals, spawns, objectives,
elevation, and the choice among equal-cost paths to one destination (the plan
lists one shortest path).

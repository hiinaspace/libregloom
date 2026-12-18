// Read-only local planning report. Keep its output with the private builds.
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
const { monsterRecipe } = createRequire(import.meta.url)(
  "../../src/art/kit.ts",
);
function fallback(id) {
  const recipe = monsterRecipe(id);
  if (recipe.creature) return "Primitive · " + recipe.creature;
  if (recipe.base === "kenney-character-orc" && !recipe.tint)
    return "Default orc";
  return "Kit · " + recipe.base;
}
const base =
    (process.argv[2] ?? os.homedir() + "/.cache/libregloom/src/ghs/data") + "/",
  home = os.homedir(),
  editions = ["gh", "jotl", "gh2e", "fh", "fc"];
const importedRoot = process.argv[5] ?? home + "/.cache/libregloom";
const read = (e, k) =>
  fs
    .readdirSync(base + e + "/" + k)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(base + e + "/" + k + "/" + f)));
const norm = (s) =>
  String(s)
    .replace(/:\+?\d+$/, "")
    .replace(/-scenario-\d+[a-z]?(?:-\d+)?$/i, "")
    .replace(/-section-149\.3$/, "")
    .replace(/^(vermling-(?:scout|shaman))-107$/, "$1")
    .toLowerCase();
let scenarios = [],
  characters = [],
  diagnostics = {};
for (const edition of editions) {
  const main = read(edition, "scenarios").filter((x) => !x.group),
    sec = read(edition, "sections").filter((x) => !x.group);
  diagnostics[edition] = {
    scenarios: main.length,
    sections: sec.length,
    matchedSections: sec.filter((x) => main.some((y) => y.index === x.parent))
      .length,
    branches: main.filter((x) => /\d+[AB]$/i.test(x.index)).map((x) => x.index),
  };
  for (const s of main) {
    let chunks = [s, ...sec.filter((x) => x.parent === s.index)],
      monsters = new Set(),
      objectives = new Set(),
      tiles = new Set();
    for (const c of chunks) {
      for (const m of c.monsters ?? [])
        if (typeof m === "string") monsters.add(norm(m));
      for (const r of c.rooms ?? []) {
        if (r.ref) tiles.add(r.ref);
        for (const m of r.monster ?? []) if (m.name) monsters.add(norm(m.name));
        for (const o of r.objectives ?? []) if (o.name) objectives.add(o.name);
      }
      for (const rule of c.rules ?? [])
        for (const sp of rule.spawns ?? [])
          if (sp.monster?.name) monsters.add(norm(sp.monster.name));
      for (const o of c.objectives ?? []) if (o.name) objectives.add(o.name);
    }
    scenarios.push({
      edition,
      index: String(s.index),
      title: s.name,
      monsters: [...monsters].sort(),
      objectives: [...objectives].sort(),
      tiles: [...tiles].sort(),
    });
  }
  const labelPath = importedRoot + "/" + edition + "/classes.json";
  const labels = fs.existsSync(labelPath)
    ? new Map(JSON.parse(fs.readFileSync(labelPath)).map((c) => [c.id, c.name]))
    : new Map();
  for (const c of read(edition, "character"))
    characters.push({
      edition,
      id: c.name,
      label: labels.get(c.name) ?? "—",
      species: c.characterClass || c.name,
      summons: (c.availableSummons ?? []).map((x) => x.name),
    });
}
const dir = (process.argv[3] ?? home + "/.cache/libregloom/digital") + "/",
  digital = fs
    .readdirSync(dir + "scenarios")
    .filter((f) => f.endsWith(".json") && f !== "index.json")
    .map((f) => JSON.parse(fs.readFileSync(dir + "scenarios/" + f)))
    .map((s) => ({
      id: s.id,
      rooms: s.rooms.length,
      props: s.props.map((x) => x.prefab),
      placements: s.monsters.map((m) => m.classId),
      monsters: [...new Set(s.monsters.map((x) => x.classId))].sort(),
    }));
const digitalHeroes = JSON.parse(fs.readFileSync(dir + "classes.json")).map(
  (x) => x.id,
);
const pack = process.argv[4] ?? home + "/.cache/libregloom/standees/pack.json";
const standees = fs.existsSync(pack)
  ? Object.keys(JSON.parse(fs.readFileSync(pack)))
  : [];

// Editorial starting points for the two Digital campaigns. These are
// proposed kits, not a dictionary for the serialized appearance numbers.
const themes = {
  Masonry: [
    [
      1, 2, 4, 5, 6, 11, 12, 13, 15, 19, 20, 23, 28, 29, 30, 35, 36, 41, 50, 53,
      62, 67, 75, 77, 78, 79, 80, 81, 85, 92,
    ],
    [2, 4, 5, 10, 17, 18, 21, 23],
  ],
  Timber: [
    [8, 38, 52, 57, 58, 60, 61, 83, 86, 89, 95],
    [6, 8, 9, 13, 14, 15, 16, 19, 20, 22, 25],
  ],
  Rock: [[7, 9, 16, 24, 33, 39, 42, 43, 46, 47, 65, 71, 73, 76, 84, 94], []],
  Wilds: [[3, 32, 44, 45, 48, 49, 55, 56, 59, 68, 72, 91], [1]],
  Waterworks: [
    [18, 26, 40, 66, 69],
    [7, 11, 12],
  ],
  Coast: [[17, 37, 64, 70, 74, 87, 88, 93], [3]],
  Ice: [[14, 25, 54], []],
  Infernal: [[10, 21, 22, 27, 31, 34, 51, 63, 82, 90], [24]],
};
const kit = {
  Masonry: [
    "Barrow + Eclipse",
    "Plain stone, damaged bay, crypt niche, column, shrine and street parapet. Switch wall tops, lights and banners.",
  ],
  Timber: [
    "Docks + flooded house",
    "Dry plank and plaster, shop or cellar shelving, doors, broken wall, table and cargo.",
  ],
  Rock: [
    "Cave + rocky path",
    "Open and enclosed edges, rubble, supports, ore or crystal seams, a dark nest dressing.",
  ],
  Wilds: [
    "Woods + shore",
    "Roots, log, brush, canopy stumps, tent and palisade. Exchange dry soil for wet ground.",
  ],
  Waterworks: [
    "Sunken + Cove",
    "Channels, grates, sluice, bridge, machinery and valve. Keep wet edges independent of walkability.",
  ],
  Coast: [
    "Vessel",
    "Beach, skiff, rock fringe, planked deck, hull, rope, mast. Add a submerged and a pier variant.",
  ],
  Ice: [
    "North Landing",
    "Wind crust, ice shelves, frost on rock or wood. Extend with snowbank, fjord edge and village trims.",
  ],
  Infernal: [
    "New dressing",
    "Reuse basalt and ritual masonry. Add cracked hot ground, vents, portal ring and planar emissive inserts.",
  ],
};
const kits = Object.keys(kit);
const normalizedKey = (id) =>
  id
    .replace(/ID$/, "")
    .replace(/:elite$|Elite$/, "")
    .replace(/[- ]/g, "")
    .toLowerCase();
const model = (id, hero = false) =>
  standees.includes((hero ? "hero-" : "monster-") + normalizedKey(id));
const uniq = (a) => [...new Set(a)];
const clean = (id) =>
  id
    .replace(/ID$/, "")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase();
function family(id) {
  const m = clean(id);
  for (const [name, re] of [
    ["Demon variants", /^(flame|earth|night|wind|sun|frost|chaos)-demon$/],
    ["Spirits", /^(living-spirit|ice-wraith|living-doom)$/],
    ["Imps", /^(black|forest|blood|snow)-imp$/],
    ["Hounds", /^hound$/],
    ["Serpents", /^(giant-viper|basic-giant-viper|lightning-eel)$/],
    ["Slimes", /^(ooze|black-sludge|filthy-sludge)$/],
    ["Feral bears", /^(polar|cave)-bear$/],
    ["Drakes", /^(rending|spitting)-drake$/],
    ["Inox", /^inox-(archer|guard|shaman|priest)$/],
    [
      "Cultists",
      /^(cultist|snake-cultist|zealot|basic-zealot|dark-ritual-cultist)$/,
    ],
    ["Stone constructs", /^(stone|arcane)-(golem|construct)$/],
    ["Artillery", /^ancient-artillery$/],
    ["Vermlings", /vermling/],
    ["Lurkers", /^lurker/],
    ["Deep terror", /^deep-terror$/],
    ["Harrowers", /^harrower-infester$/],
    ["Savvas", /^savvas/],
    [
      "Machines",
      /^(ruined-machine|robotic-boltshooter|steel-automaton|flaming-bladespinner)$/,
    ],
    ["Algox", /^algox-/],
    ["Abael", /^abael-/],
    ["Corpse variants", /^(ritual|frozen|coral|hateful)-corpse$/],
    ["Civilian NPCs", /villager|captive|crowd-member/],
    ["Blood growths", /blood-(tumor|monstrosity)/],
  ])
    if (re.test(m)) return name;
  return "Individual";
}
const studies = ["gh:2", "gh:66", "gh:81", "gh:93", "jotl:7", "jotl:8"];
const key = (s) => s.edition + ":" + s.index;
const byKey = new Map(scenarios.map((s) => [key(s), s]));
const maps = digital.map((d) => {
  const [, e, n] = d.id.match(/^scenario_(campaign|jotl)_(\d+)/i);
  const edition = e.toLowerCase() === "campaign" ? "gh" : "jotl",
    id = edition + ":" + Number(n);
  const matches = kits.filter((k) =>
    themes[k][edition === "gh" ? 0 : 1].includes(Number(n)),
  );
  if (matches.length !== 1 || !byKey.has(id))
    throw Error("Check art assignment " + id);
  const s = byKey.get(id);
  return {
    ...d,
    edition,
    index: s.index,
    title: s.title,
    kit: matches[0],
    study: studies.includes(id),
  };
});
if (new Set(maps.map(key)).size !== digital.length) throw Error("Repeated map");
const mapById = new Map(maps.map((d) => [key(d), d]));
const props = {
  ThickDoor: "Frames exist • thick threshold",
  ThinDoor: "Size variant • shallow frame",
  ThickNarrowDoor: "Size variant • narrow posts",
  ThinNarrowDoor: "Size variant • narrow leaf",
  Chest: "Study • hinged chest",
  GoalChest: "Study • distinct beacon",
  GoldPile: "Study • single and stacked",
  OneHexObstacle: "Kit • rocks, cargo, furnishing or pillar",
  TwoHexObstacle: "Kit • coffin, log, table or crates",
  ThreeHexCurvedObstacle: "Build • elbow joins",
  ThreeHexObstacle: "Build • compact cluster",
  ThreeHexStraightObstacle: "Build • continuous run",
  TerrainWater: "Study • pool and surf",
  TerrainThorns: "Study • thorn patch",
  TerrainRubble: "Adapt • broken stone and debris",
  TerrainHotCoals: "Build • coals and vents",
  TerrainVisualEffect: "Inspect effect and rule",
  BearTrap: "Study • sprung jaws",
  Trap: "Adapt • spikes plus condition indicator",
  PressurePlate: "Study • inset plate",
  DarkPitObstacle: "Build • recessed pit and rim",
  Portal: "Build • ring and paired colours",
  QuestDoll: "Build • small objective",
};
const digitalRest = maps.filter((s) => !s.study);

const group = (a, k) => a.filter((s) => s.kit === k);
const rank = (rows, field) =>
  uniq(rows.flatMap((r) => r[field]))
    .map((m) => [m, rows.filter((r) => r[field].includes(m)).length])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const total = (a, f) => a.reduce((n, x) => n + f(x), 0);
const count = (a, m, field) =>
  total(a, (d) => d[field].filter((v) => v === m).length);
const families = uniq(
  scenarios
    .flatMap((s) => s.monsters)
    .concat(maps.flatMap((s) => s.monsters))
    .filter((m) => !model(m))
    .map(family),
).filter((f) => f !== "Individual");
function coverage(a, added = []) {
  const known = (id) => model(id) || added.includes(family(id));
  const filled = a.filter(
    (s) => s.monsters.length && s.monsters.every(known),
  ).length;
  const touched = a.filter((s) => s.monsters.some(known)).length;
  const field = a[0].placements ? "placements" : "monsters";
  return [
    touched,
    filled,
    total(a, (s) => s[field].filter(known).length),
    total(a, (s) => s[field].length),
  ];
}
const batch1 = [
  "Cultists",
  "Demon variants",
  "Spirits",
  "Imps",
  "Hounds",
  "Serpents",
  "Slimes",
];
const batch2 = batch1.concat([
  "Drakes",
  "Inox",
  "Stone constructs",
  "Artillery",
  "Feral bears",
  "Vermlings",
  "Harrowers",
  "Deep terror",
  "Lurkers",
  "Savvas",
]);
const batches = [
  [],
  batch1,
  batch2,
  batch2.concat(["Machines", "Algox", "Corpse variants", "Abael"]),
];
const report = {
  kits: kits.map((k) => [
    k,
    group(maps, k).length,
    group(digitalRest, k).length,
    total(group(maps, k), (d) => d.rooms),
  ]),
  touches: families
    .map((f) => [
      f,
      ...[maps, scenarios].map(
        (a) =>
          a.filter((s) => s.monsters.some((m) => !model(m) && family(m) === f))
            .length,
      ),
    ])
    .sort((a, b) => b[1] - a[1]),
};

const namesByEdition = {
  gh: "Gloomhaven",
  jotl: "Jaws of the Lion",
  gh2e: "Gloomhaven 2E",
  fh: "Frosthaven",
  fc: "Forgotten Circles",
};
const titleKey = (s) =>
  s
    .toLowerCase()
    .replace(/\s+\(.+\)$/, "")
    .replace(/[^a-z]/g, "");
function suggestion(s) {
  const exact = mapById.get(key(s));
  if (exact) return [exact.kit, exact.study ? "BSP study" : "Editorial pick"];
  const related = maps.find((m) => titleKey(m.title) === titleKey(s.title));
  if (related) return [related.kit, "Similar title only"];
  const match = [
    [
      "Ice",
      /snow|frost|ice\b|frozen|glacier|avalanche|blizzard|iceberg|icecrag|midwinter/,
    ],
    [
      "Coast",
      /ship|shore|shoal|fjord|brine|dock|wreck|freighter|underwater|flotsam|island/,
    ],
    [
      "Waterworks",
      /drain|sewer|cistern|factory|mechanic|machine|automaton|forge|ducts|gears|elevator|control nexus/,
    ],
    [
      "Masonry",
      /crypt|shrine|temple|citadel|fortress|mausoleum|prison|library|stone|ruin|spire|vault|catacomb|tower|keep\b/,
    ],
    [
      "Rock",
      /cave|crystal|quarry|tunnel|mine|ridge|peak|cliff|mountain|grotto|pit\b/,
    ],
    ["Wilds", /woods?|oak\b|grove|valley|camp|wetland|soil|forest/],
    ["Timber", /village|town|tavern|hideout|warehouse|inn\b|bazaar/],
    ["Infernal", /infernal|rift|magma|forge|lava/],
  ].find(([, re]) => re.test(s.title.toLowerCase()));
  return match
    ? [match[0], "Title cue only"]
    : ["Unassigned", "Inspect source"];
}
const stageNames = [
  "Exact pack keys",
  "+ Seven families",
  "+ Ten more families",
  "+ Northern enemies",
];
const stageRows = batches.map((wave, i) => {
  const [seen, full, n, all] = coverage(digitalRest, wave),
    [touch, complete] = coverage(scenarios, wave);
  return [
    stageNames[i],
    wave.slice(batches[i - 1]?.length ?? 0).join(", ") || "Local pack only",
    n + " / " + all,
    seen + " / " + digitalRest.length,
    full + " / " + digitalRest.length,
    touch + " / " + scenarios.length,
    complete + " / " + scenarios.length,
  ];
});
const pages = [];
const page = (name, caption, headers, rows) =>
  pages.push({ name, caption, headers, rows });
const tagged = (s) => s.edition.toUpperCase() + " " + s.index;
const rosterStatus = (m, hero = false) =>
  model(m, hero) ? "Exact pack key" : "No exact key";
const ids = (rows, predicate) => rows.filter(predicate).map(tagged).join(" · ");
const where = (rows, field, m) => ids(rows, (r) => r[field].includes(m));
const allNames = (arr) => arr.join(", ") || "—";
const editionsFor = (rows, field, m) =>
  editions.map(
    (e) => rows.filter((s) => s.edition === e && s[field].includes(m)).length,
  );
const edCols = editions.map((e) => e.toUpperCase());
page(
  "Build order",
  "Cumulative estimates. A family assumes every listed variant gets its own readable silhouette. Digital counts all party-size and conditional placements in the 114 maps outside the studies. The wider roster includes parent-linked sections and possible spawns. “All” requires every listed figure and a nonempty roster. It does not imply a playable or finished map.",
  [
    "Stage",
    "Add",
    "Digital figures",
    "Any · rest",
    "All · rest",
    "Any · series",
    "All · series",
  ],
  stageRows,
);
page(
  "Environments",
  "One proposed starting kit per Digital scenario, with all rooms charged to that starting kit. These are design estimates. Mixed locations still need per-room changes. Tiles and scenarios list the source evidence separately.",
  ["Kit", "Reuse", "Modular work", "All Digital", "Unstudied", "Rooms", "Maps"],
  report.kits.map(([k, n, left, r]) => [
    k,
    ...kit[k],
    n,
    left,
    r,
    ids(maps, (d) => d.kit === k),
  ]),
);
page(
  "Props",
  "Digital prefab records. Long obstacles count once, even across several hexes. A footprint gives no reliable furniture identity. Study pieces still need a placement adapter. The other editions have no measured prop denominator here.",
  [
    "Prefab",
    "Treatment",
    "Maps",
    "Unstudied",
    "Records",
    "GH",
    "JOTL",
    "Appears in",
  ],
  rank(maps, "props").map(([m, n]) => [
    m,
    props[m] ?? "Inspect",
    n,
    digitalRest.filter((s) => s.props.includes(m)).length,
    count(maps, m, "props"),
    ...editionsFor(maps, "props", m).slice(0, 2),
    where(maps, "props", m),
  ]),
);
page(
  "Families",
  "Maps with at least one missing variant. Rows overlap. The Digital and Secretariat sources measure different things, so never add the columns.",
  [
    "Family",
    "Stage",
    "Digital",
    "Unstudied",
    "Series",
    "Digital IDs",
    "Series variants",
  ],
  report.touches.map(([f, n, k]) => [
    f,
    stageNames[batches.findIndex((b) => b.includes(f))] ?? "Later",
    n,
    digitalRest.filter((d) =>
      d.monsters.some((m) => !model(m) && family(m) === f),
    ).length,
    k,
    ...[maps, scenarios].map((arr) =>
      allNames(
        uniq(arr.flatMap((r) => r.monsters))
          .filter((m) => !model(m) && family(m) === f)
          .sort(),
      ),
    ),
  ]),
);
page(
  "Digital figures",
  "All Digital placements including bosses, special IDs, allies, objectives and NPCs. A model is counted only when its key resolves in the local pack. Generic CC0, generated creatures and recolours remain useful placeholders.",
  [
    "Digital ID",
    "Standee",
    "Without pack",
    "Suggested family",
    "Maps",
    "Unstudied",
    "Placements",
    "Appears in",
  ],
  rank(maps, "monsters").map(([m, n]) => [
    m,
    rosterStatus(m),
    fallback(m),
    model(m) ? "Reuse" : family(m),
    n,
    digitalRest.filter((s) => s.monsters.includes(m)).length,
    count(maps, m, "placements"),
    where(maps, "monsters", m),
  ]),
);
page(
  "Series figures",
  "Secretariat declarations, room entries and rule spawns. Count once per scenario. Level modifiers and scenario suffixes are folded for planning. A pack match here is a candidate after normalization, not proof that the source ID resolves at runtime.",
  ["Figure", "Pack", "Family", "Total", ...edCols, "Appears in"],
  rank(scenarios, "monsters").map(([m, n]) => [
    m,
    rosterStatus(m),
    model(m) ? "Reuse" : family(m),
    n,
    ...editionsFor(scenarios, "monsters", m),
    where(scenarios, "monsters", m),
  ]),
);
page(
  "Characters",
  "Separate source IDs. Digital has its own 21 classes. Secretariat rows list native character definitions including locked and alternate data, not just recruitable classes. An empty import label indicates a raw definition without a matching local class. Check aliases before commissioning a model, especially Bruiser, Silent Knife and Wildfury. Summons are candidate models, shared across cards where possible.",
  ["Source", "Class ID", "Import label", "Pack", "Species", "Summon names"],
  [
    ...digitalHeroes.map((m) => [
      "Digital",
      m,
      m.replace(/ID$/, ""),
      rosterStatus(m, true),
      "—",
      "See class cards",
    ]),
    ...characters.map((c) => [
      c.edition.toUpperCase(),
      c.id,
      c.label,
      rosterStatus(c.id, true),
      c.species,
      allNames(uniq(c.summons)),
    ]),
  ],
);
page(
  "Local pack",
  "Exact key matches from the optional local archive. The source names may differ across editions. Treat similar classes as candidates to inspect before reusing a model.",
  ["Pack key", "Digital matches", "Secretariat matches"],
  standees.sort().map((k) => {
    const hero = k.startsWith("hero-");
    const matches = (m) =>
      k === (hero ? "hero-" : "monster-") + normalizedKey(m);
    return [
      k,
      allNames(
        (hero ? digitalHeroes : uniq(maps.flatMap((s) => s.monsters))).filter(
          matches,
        ),
      ),
      allNames(
        hero
          ? characters
              .filter((c) => matches(c.id))
              .map((c) => c.edition + " " + c.id)
          : uniq(scenarios.flatMap((s) => s.monsters)).filter(matches),
      ),
    ];
  }),
);
page(
  "Tiles",
  "Literal room references. GH and FC share a reference space. Jaws uses book room labels. FH references are partial and GH2E room records have no refs in this snapshot. A reference describes layout, not a texture or biome.",
  ["Ref", "Scenarios", ...edCols, "Appears in"],
  rank(scenarios, "tiles").map(([m, n]) => [
    m,
    n,
    ...editionsFor(scenarios, "tiles", m),
    where(scenarios, "tiles", m),
  ]),
);
page(
  "Objectives",
  "Named scenario objects and escorts from Secretariat. Includes people, destructibles and abstract counters. Inspect their rules before assigning a prop or a figure.",
  ["Objective", "Scenarios", ...edCols, "Appears in"],
  rank(scenarios, "objectives").map(([m, n]) => [
    m,
    n,
    ...editionsFor(scenarios, "objectives", m),
    where(scenarios, "objectives", m),
  ]),
);
page(
  "Scenarios",
  "Spoilers. One row per ungrouped scenario record, including variants. Digital takes precedence for placements. Other themes are tentative title matches. Missing tile references are left blank.",
  [
    "Scenario",
    "Title",
    "Suggested kit",
    "Basis",
    "References",
    "Missing pack matches",
    "Digital props",
    "Objectives",
  ],
  scenarios.map((s) => {
    const m = mapById.get(key(s));
    return [
      tagged(s),
      s.title,
      ...suggestion(s),
      allNames(s.tiles),
      allNames((m ?? s).monsters.filter((v) => !model(v))),
      m ? allNames(uniq(m.props)) : "Unknown",
      allNames(s.objectives),
    ];
  }),
);
page(
  "Scope",
  "Private import snapshot. Counts exclude solo, random decks, challenges and fan campaigns. Branch variants are separate records. No double counting of Digital as an additional campaign. Sections without matching parents, text-only spawns and unlisted scenery are outside this census.",
  [
    "Edition",
    "Scenarios",
    "Linked sections",
    "With tile refs",
    "With monsters",
    "With objectives",
    "Native class files",
    "Digital maps",
  ],
  editions.map((e) => {
    const a = scenarios.filter((s) => s.edition === e);
    return [
      namesByEdition[e],
      a.length,
      diagnostics[e].matchedSections,
      ...["tiles", "monsters", "objectives"].map(
        (k) => a.filter((s) => s[k].length).length,
      ),
      characters.filter((c) => c.edition === e).length,
      maps.filter((s) => s.edition === e).length,
    ];
  }),
);
const gaps = [
  [
    "Single and double obstacles, doors, loot, plates, water, thorns and traps",
    /ThreeHex|Rubble|DarkPit|HotCoals|VisualEffect|Portal|Doll|Narrow/,
  ],
  [
    "Add rubble and narrow door frames",
    /ThreeHex|DarkPit|HotCoals|VisualEffect|Portal|Doll/,
  ],
  [
    "Add three-hex clusters, straights and elbows",
    /DarkPit|HotCoals|VisualEffect|Portal|Doll/,
  ],
  ["Add pits and coals", /VisualEffect|Portal|Doll/],
  ["Add effect markers, portal and doll", null],
];
const plans = gaps.map(([label, re]) => [
  label,
  digitalRest.filter((s) => !s.props.some((p) => re?.test(p) || !props[p]))
    .length,
]);
const core = new Set(["Masonry", "Timber", "Rock", "Wilds"]);
const pilot = digitalRest.filter(
  (s) =>
    core.has(s.kit) && s.props.every((p) => props[p] && !gaps[2][1].test(p)),
);
page(
  "Pilot maps",
  "Unstudied Digital maps whose proposed starting kit is masonry, timber, rock or wilds and whose recorded props fit the third prop batch. These are candidates to try in a generic room builder. A hybrid or scripted map can still require custom art.",
  [
    "Map",
    "Scenario",
    "Kit",
    "Extra figure IDs after seven families",
    "Terrain and objects",
  ],
  pilot.map((s) => [
    tagged(s),
    s.title,
    s.kit,
    allNames(
      s.monsters.filter((m) => !model(m) && !batch1.includes(family(m))),
    ),
    allNames(uniq(s.props)),
  ]),
);
const output = {
  pages,
  plans,
  maps: maps.length,
  total: scenarios.length,
  rooms: total(maps, (s) => s.rooms),
  models: standees.length,
};
console.log(
  fs
    .readFileSync(new URL("inventory.html", import.meta.url), "utf8")
    .replace("/* INVENTORY */", () =>
      JSON.stringify(output).replaceAll("<", "\\u003c"),
    ),
);

// Read-only report for owned Digital rulebases. Keep output in the terminal.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { parseNrbf, type NrbfObject } from "../../src/import/nrbf";

const paths = process.argv.slice(2);
if (!paths.length) throw Error("Pass one or more Campaign.ruleset paths");
const cache =
  process.env.DIGITAL_CACHE ?? join(homedir(), ".cache/libregloom/digital");
const quests: { status: string; scenario: string }[] = JSON.parse(
  readFileSync(join(cache, "campaign.json"), "utf8"),
).quests;
const available = new Set(
  quests.filter((q) => q.status === "available").map((q) => q.scenario),
);
const totals = new Map<string, number>(),
  active = new Map<string, number>();
const keys = ["Biome", "SubBiome", "Theme", "SubTheme", "Tone"];
const themes = new Set<number>();
let scenarios = 0,
  rooms = 0,
  overrides = 0,
  propOverrides = 0,
  props = 0,
  traps = 0,
  conditions = 0;
for (const path of paths) {
  const levels = unzipSync(readFileSync(path), {
    filter: (f) =>
      f.name.startsWith("CustomLevels/") && f.name.endsWith(".lvldat"),
  });
  for (const bytes of Object.values(levels)) {
    const level = parseNrbf(bytes) as NrbfObject;
    const state = level.ScenarioState as NrbfObject;
    // Apparance is the spelling used in the serialized data. Preserve zeros
    // separately from missing overrides. No assumption about enum names.
    const byId = new Map(
      ((level.ApparanceOverrideList ?? []) as NrbfObject[]).map((o) => [
        o.GUID,
        o,
      ]),
    );
    function style(id: string) {
      const o = byId.get(id);
      return o ? keys.map((k) => o["Override" + k]).join("/") : "–";
    }
    const id = String(level.Name);
    const here = new Map<string, number>();
    scenarios++;
    const labels = (state.Maps as NrbfObject[]).map((m) => {
      rooms++;
      const o = byId.get(m.MapGuid);
      if (o) overrides++;
      if (o?.OverrideTheme) themes.add(Number(o.OverrideTheme));
      return style(String(m.MapGuid));
    });
    for (const p of (state.Props ?? []) as NrbfObject[]) {
      props++;
      if (byId.has(p.PropGuid)) propOverrides++;
      const name = String(p.PrefabName);
      if (/trap/i.test(name)) {
        traps++;
        if ((p.Conditions as unknown[])?.length) conditions++;
      }
      for (const m of [totals, here, ...(available.has(id) ? [active] : [])])
        m.set(name, (m.get(name) ?? 0) + 1);
    }
    if (available.has(id))
      console.log(
        id,
        style("ScenarioApparanceOverrideGUID"),
        labels.join(" "),
        Object.fromEntries(here),
      );
  }
}
console.log({
  scenarios,
  rooms,
  overrides,
  nonzeroThemes: themes.size,
  props,
  propOverrides,
  traps,
  conditions,
});
console.table(
  [...totals]
    .sort((a, b) => b[1] - a[1])
    .map(([prefab, total]) => ({
      prefab,
      total,
      available: active.get(prefab) ?? 0,
    })),
);

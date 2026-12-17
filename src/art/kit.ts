// Kitbashed figures and props from the CC0 packs in public/models/kit (see
// tools/pack-models.ts and CREDITS.md there). Recipes go by monster or class
// name: a base body, which of its built-in weapons to show, a tint and a
// scale. Creatures the packs lack (oozes, snakes, beasts) are built from
// primitives. Shared by the campaign viewer and, later, the table.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { standee, standeeKey } from './standees';

type Base = 'barbarian' | 'knight' | 'mage' | 'rogue' | 'rogue-hooded'
  | 'skeleton-mage' | 'skeleton-minion' | 'skeleton-rogue' | 'skeleton-warrior'
  | 'kenney-character-orc' | 'kenney-character-human';
type Creature = 'ooze' | 'snake' | 'hound' | 'bear' | 'drake' | 'golem' | 'tentacles' | 'swarm' | 'crab' | 'cannon' | 'tumor' | 'rat';
export interface Recipe {
  standee?: string;
  base?: Base; creature?: Creature;
  /** Built-in optional meshes to show (weapons, shields, hats, capes). Others are hidden. */
  gear?: string[];
  /** Separate skeleton weapon models to put in the right (r) or left (l) hand. */
  hold?: { r?: string; l?: string };
  tint?: string; glow?: string; opacity?: number; scale?: number;
}

// ---- recipes ---------------------------------------------------------------

const monsterRecipes: [RegExp, Recipe][] = [
  [/BanditCommander/, { base: 'knight', gear: ['1H_Sword', 'Spike_Shield', 'Knight_Cape'], tint: '#c9a27a', scale: 1.15 }],
  [/BanditGuard/, { base: 'knight', gear: ['1H_Sword', 'Round_Shield'], tint: '#c9a27a' }],
  [/BanditArcher/, { base: 'rogue-hooded', gear: ['2H_Crossbow'], tint: '#c4a27e' }],
  [/CaptainoftheGuard/, { base: 'knight', gear: ['1H_Sword', 'Badge_Shield', 'Knight_Helmet', 'Knight_Cape'], scale: 1.15 }],
  [/CityGuard/, { base: 'knight', gear: ['1H_Sword', 'Rectangle_Shield', 'Knight_Helmet'], tint: '#b9c6e0' }],
  [/CityArcher/, { base: 'rogue', gear: ['2H_Crossbow'], tint: '#9fb3d6' }],
  [/SnakeCultist/, { base: 'mage', gear: ['1H_Wand', 'Mage_Hat'], tint: '#6f9a5a' }],
  [/Cultist/, { base: 'mage', gear: ['Spellbook_open', 'Mage_Hat', 'Mage_Cape'], tint: '#8a5a7a' }],
  [/Zealot/, { base: 'mage', gear: ['1H_Wand', 'Mage_Cape'], tint: '#b0483f' }],
  [/Jekserah/, { base: 'mage', gear: ['2H_Staff', 'Mage_Hat', 'Mage_Cape'], tint: '#7a2a2a', scale: 1.1 }],
  [/SavvasIcestorm/, { base: 'mage', gear: ['2H_Staff', 'Mage_Cape'], tint: '#9cc8f0', glow: '#7fc7ff', scale: 1.1 }],
  [/SavvasLavaflow/, { base: 'mage', gear: ['2H_Staff', 'Mage_Cape'], tint: '#e08a50', glow: '#ff7a30', scale: 1.1 }],
  [/InoxShaman/, { base: 'barbarian', gear: ['Barbarian_Hat', 'Barbarian_Cape'], hold: { r: 'skeleton-staff' }, tint: '#a08c6c', scale: 1.2 }],
  [/InoxArcher/, { base: 'barbarian', hold: { r: 'skeleton-crossbow' }, tint: '#a08c6c', scale: 1.2 }],
  [/InoxBodyguard/, { base: 'barbarian', gear: ['1H_Axe', 'Barbarian_Round_Shield', 'Barbarian_Hat'], tint: '#8c7a62', scale: 1.3 }],
  [/Inox/, { base: 'barbarian', gear: ['2H_Axe'], tint: '#a08c6c', scale: 1.22 }],
  [/VermlingShaman/, { base: 'mage', gear: ['2H_Staff', 'Mage_Hat'], tint: '#86a060', scale: .72 }],
  [/VermlingRaider/, { base: 'rogue', gear: ['Knife', 'Knife_Offhand'], tint: '#86a060', scale: .74 }],
  [/Vermling/, { base: 'rogue-hooded', gear: ['Knife'], tint: '#86a060', scale: .7 }],
  [/LivingBones/, { base: 'skeleton-warrior', hold: { r: 'skeleton-blade', l: 'skeleton-shield-small-a' } }],
  [/LivingCorpse|RitualCorpse/, { base: 'skeleton-minion', tint: '#9aae7c' }],
  [/LivingSpirit/, { base: 'skeleton-mage', tint: '#bfe6ff', glow: '#7fd0ff', opacity: .55 }],
  [/FlameDemon/, { base: 'kenney-character-orc', tint: '#ff7a3a', glow: '#ff6a10', scale: .95 }],
  [/FrostDemon/, { base: 'kenney-character-orc', tint: '#b8e2ff', glow: '#6fc8ff' }],
  [/EarthDemon/, { base: 'kenney-character-orc', tint: '#7d8a48', scale: 1.15 }],
  [/WindDemon/, { base: 'kenney-character-orc', tint: '#e2f2ee', opacity: .6, glow: '#cfeee8' }],
  [/NightDemon/, { base: 'kenney-character-orc', tint: '#4a3a70', glow: '#8a5cff' }],
  [/SunDemon/, { base: 'kenney-character-orc', tint: '#ffd36a', glow: '#ffd060' }],
  [/ChaosDemon/, { base: 'kenney-character-orc', tint: '#b8407a', glow: '#ff4aa0' }],
  [/PrimeDemon/, { base: 'kenney-character-orc', tint: '#6a1020', glow: '#ff3030', scale: 1.5 }],
  [/ForestImp/, { base: 'kenney-character-orc', tint: '#6fae52', scale: .68 }],
  [/BlackImp/, { base: 'kenney-character-orc', tint: '#4a4a52', scale: .68 }],
  [/BloodImp/, { base: 'kenney-character-orc', tint: '#b03030', scale: .68 }],
  [/GiantViper/, { creature: 'snake', tint: '#5d8a3a' }],
  [/Hound/, { creature: 'hound', tint: '#8a6a4a' }],
  [/CaveBear/, { creature: 'bear', tint: '#6a4a32' }],
  [/ElderDrake/, { creature: 'drake', tint: '#7a3a2a', scale: 1.6 }],
  [/RendingDrake/, { creature: 'drake', tint: '#8a4a30' }],
  [/SpittingDrake/, { creature: 'drake', tint: '#6a8a3a' }],
  [/BlackSludge/, { creature: 'ooze', tint: '#24222a' }],
  [/Ooze/, { creature: 'ooze', tint: '#7ac25a' }],
  [/BloodTumor/, { creature: 'tumor', tint: '#a0202a', glow: '#ff2a3a' }],
  [/BloodMonstrosity/, { creature: 'ooze', tint: '#8a1a24', scale: 1.4 }],
  [/RatMonstrosity/, { creature: 'rat', tint: '#7a6a5e', scale: 1.2 }],
  [/StoneGolem/, { creature: 'golem', tint: '#8a8c90' }],
  [/ArcaneGolem/, { creature: 'golem', tint: '#7a8ab0', glow: '#7aa0ff' }],
  [/DeepTerror/, { creature: 'tentacles', tint: '#4a5a6a' }],
  [/Lurker/, { creature: 'crab', tint: '#5a8a9a' }],
  [/HarrowerInfester/, { creature: 'swarm', tint: '#2a2a32' }],
  [/AncientArtillery|HailCenser/, { creature: 'cannon', tint: '#8a7a5a' }],
  [/Hail/, { base: 'mage', gear: ['2H_Staff', 'Mage_Hat', 'Mage_Cape'], tint: '#9ad0ff', glow: '#9ad0ff', scale: 1.1 }],
  [/MercilessOverseer/, { base: 'skeleton-mage', tint: '#c06060', glow: '#ff4040', scale: 1.4 }],
  [/Villager|Captive|CrowdMember|IdleCaptive/, { base: 'kenney-character-human', tint: '#d8c8b0' }],
];

const heroRecipes: Record<string, Recipe> = {
  BruteID: { base: 'barbarian', gear: ['1H_Axe', 'Barbarian_Round_Shield'], tint: '#9ab0c8', scale: 1.15 },
  TinkererID: { base: 'rogue', gear: ['1H_Crossbow'], tint: '#e0c890', scale: .8 },
  SpellweaverID: { base: 'mage', gear: ['1H_Wand', 'Spellbook_open'], tint: '#c8d8ff' },
  ScoundrelID: { base: 'rogue-hooded', gear: ['Knife', 'Knife_Offhand'], tint: '#a8c890' },
  CragheartID: { base: 'barbarian', tint: '#b0a088', scale: 1.25 },
  MindthiefID: { base: 'rogue-hooded', gear: ['Knife'], tint: '#9a9ae0', scale: .7 },
  HatchetID: { base: 'barbarian', gear: ['1H_Axe', '1H_Axe_Offhand', 'Barbarian_Cape'], tint: '#d0a080', scale: 1.15 },
  RedGuardID: { base: 'knight', gear: ['1H_Sword', 'Spike_Shield', 'Knight_Helmet', 'Knight_Cape'], tint: '#e09080' },
  VoidwardenID: { base: 'mage', gear: ['2H_Staff', 'Mage_Hat'], tint: '#7a6a9a' },
  DemolitionistID: { base: 'barbarian', gear: ['2H_Axe', 'Barbarian_Hat'], tint: '#c0a070', scale: 1.15 },
  BerserkerID: { base: 'barbarian', gear: ['2H_Axe'], tint: '#d07060' },
  DoomstalkerID: { base: 'rogue-hooded', gear: ['2H_Crossbow', 'Rogue_Cape'], tint: '#90b0a0' },
  ElementalistID: { base: 'mage', gear: ['2H_Staff', 'Mage_Cape'], tint: '#e0c070' },
  NightshroudID: { base: 'rogue-hooded', gear: ['Knife', 'Knife_Offhand', 'Rogue_Cape'], tint: '#5a5a80' },
  PlagueheraldID: { base: 'mage', gear: ['Spellbook', 'Mage_Hat'], tint: '#a0b070' },
  QuartermasterID: { base: 'barbarian', gear: ['1H_Axe', 'Barbarian_Round_Shield', 'Mug'], tint: '#b09a80', scale: 1.15 },
  SawbonesID: { base: 'rogue', gear: ['Knife', 'Throwable'], tint: '#d0d0c0' },
  SoothsingerID: { base: 'rogue', gear: ['Knife', 'Rogue_Cape'], tint: '#e0a0c0', scale: .9 },
  SummonerID: { base: 'mage', gear: ['1H_Wand', 'Spellbook_open', 'Mage_Cape'], tint: '#c0a0e0' },
  SunkeeperID: { base: 'knight', gear: ['1H_Sword', 'Badge_Shield', 'Knight_Helmet'], tint: '#ffe0a0' },
  BeastTyrantID: { base: 'barbarian', gear: ['2H_Axe', 'Barbarian_Hat'], tint: '#a0b080', scale: .9 },
};

export const monsterRecipe = (classId: string): Recipe =>
  ({ ...(monsterRecipes.find(([re]) => re.test(classId))?.[1] ?? { base: 'kenney-character-orc' }), standee: standeeKey(classId, false) });
export const heroRecipe = (classId: string, seat = 0): Recipe =>
  ({ ...(heroRecipes[classId] ?? { base: seat % 2 ? 'mage' : 'knight', gear: seat % 2 ? ['2H_Staff'] : ['1H_Sword', 'Round_Shield'] }), standee: standeeKey(classId, true) });

// ---- loading ---------------------------------------------------------------

const loaded = new Map<string, Promise<{ scene: T.Object3D; clips: T.AnimationClip[] }>>();
export function kitModel(name: string) {
  if (!loaded.has(name)) {
    loaded.set(name, new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/kit/${name}.glb`)
      .then(g => ({ scene: g.scene, clips: g.animations })));
  }
  return loaded.get(name)!;
}

const coreParts = /(Arm(Left|Right)|Body|Head(_Hooded)?|Leg(Left|Right)|Eyes|Jaw|Skull)$/;

/** A figure standing on the origin, `height` tall before the recipe's scale. */
export interface Figure { object: T.Group; mixer?: T.AnimationMixer; light?: T.PointLight }
export async function buildFigure(recipe: Recipe, height: number): Promise<Figure> {
  if (recipe.standee) {
    const object = await standee(recipe.standee);
    if (object) return { object };
  }
  const holder = new T.Group();
  const scale = recipe.scale ?? 1;
  let mixer: T.AnimationMixer | undefined;
  if (recipe.creature) {
    const body = creature(recipe.creature, recipe);
    body.scale.setScalar(scale);
    holder.add(body);
  } else {
    const { scene, clips } = await kitModel(recipe.base ?? 'kenney-character-orc');
    const copy = clone(scene);
    const gear = new Set(recipe.gear ?? []);
    // KayKit bodies carry every weapon and hat; Kenney figures are whole.
    const kaykit = !recipe.base?.startsWith('kenney');
    const core = (o: T.Object3D) => !kaykit || coreParts.test(o.name);
    copy.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      if (!core(o) && !gear.has(o.name)) { o.visible = false; return; }
      o.castShadow = true;
      o.material = dress(o.material as T.Material, recipe, core(o));
    });
    for (const [side, item] of Object.entries(recipe.hold ?? {})) {
      const slot = copy.getObjectByName(`handslot${side}`) ?? copy.getObjectByName(`handslot.${side}`);
      if (!slot || !item) continue;
      const weapon = clone((await kitModel(item)).scene);
      weapon.traverse(o => { if (o instanceof T.Mesh) o.castShadow = true; });
      slot.add(weapon);
    }
    // Measure in the bind pose with only the visible core body.
    copy.updateMatrixWorld(true);
    const box = new T.Box3();
    copy.traverse(o => { if (o instanceof T.Mesh && o.visible && core(o)) box.expandByObject(o, true); });
    if (box.isEmpty()) box.setFromObject(copy, true);
    const size = box.getSize(new T.Vector3());
    const fitted = new T.Group();
    fitted.add(copy);
    copy.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    fitted.scale.setScalar(height * scale / size.y);
    holder.add(fitted);
    const idle = clips.find(c => c.name === 'Idle');
    if (idle) {
      mixer = new T.AnimationMixer(copy);
      const action = mixer.clipAction(idle);
      action.time = Math.random() * idle.duration;
      action.timeScale = .85 + Math.random() * .3;
      action.play();
    }
  }
  let light: T.PointLight | undefined;
  if (recipe.glow) {
    light = new T.PointLight(recipe.glow, 3, 3.5, 2);
    light.position.y = height * scale * .7;
    holder.add(light);
  }
  return { object: holder, mixer, light };
}

function dress(material: T.Material, recipe: Recipe, body: boolean) {
  if (!recipe.tint && !recipe.glow && recipe.opacity === undefined) return material;
  const m = (material as T.MeshStandardMaterial).clone();
  if (body && recipe.tint) m.color.multiply(new T.Color(recipe.tint).lerp(new T.Color('#ffffff'), .15));
  if (recipe.glow) { m.emissive = new T.Color(recipe.glow); m.emissiveIntensity = .35; }
  if (recipe.opacity !== undefined) { m.transparent = true; m.opacity = recipe.opacity; m.depthWrite = false; }
  return m;
}

// ---- primitive creatures ---------------------------------------------------

function creature(kind: Creature, recipe: Recipe): T.Group {
  const g = new T.Group();
  const skin = new T.MeshStandardMaterial({
    color: recipe.tint ?? '#777', roughness: .6,
    emissive: recipe.glow ? new T.Color(recipe.glow) : new T.Color(0), emissiveIntensity: recipe.glow ? .4 : 0,
  });
  const dark = new T.MeshStandardMaterial({ color: new T.Color(recipe.tint ?? '#777').multiplyScalar(.55), roughness: .8 });
  const eye = new T.MeshStandardMaterial({ color: '#ffe9a0', emissive: '#ffcf40', emissiveIntensity: 1.5 });
  const add = (geo: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, s: [number, number, number] = [1, 1, 1], rot: [number, number, number] = [0, 0, 0]) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z); m.scale.set(...s); m.rotation.set(...rot);
    m.castShadow = true; g.add(m); return m;
  };
  const sphere = new T.SphereGeometry(.5, 20, 14);
  const eyes = (x: number, y: number, z: number, gap: number) => {
    add(new T.SphereGeometry(.05, 8, 6), eye, x - gap, y, z);
    add(new T.SphereGeometry(.05, 8, 6), eye, x + gap, y, z);
  };
  const quadruped = (len: number, h: number, w: number) => {
    add(new T.CapsuleGeometry(w, len, 6, 12), skin, 0, h, 0, [1, 1, 1], [Math.PI / 2, 0, 0]);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(new T.CylinderGeometry(w * .3, w * .25, h, 8), dark, x * w * .6, h / 2, z * len * .4);
    add(new T.SphereGeometry(w * .8, 14, 10), skin, 0, h + w * .5, len * .65);
    eyes(0, h + w * .7, len * .65 + w * .7, w * .3);
  };
  switch (kind) {
    case 'ooze': case 'tumor': {
      add(sphere, skin, 0, .32, 0, [1.3, .7, 1.2]);
      add(sphere, skin, .25, .55, .1, [.6, .5, .6]);
      add(sphere, skin, -.2, .5, -.15, [.5, .45, .5]);
      if (kind === 'ooze') eyes(.05, .55, .5, .12);
      else for (let i = 0; i < 5; i++) add(new T.SphereGeometry(.08, 8, 6), dark, Math.cos(i * 1.3) * .5, .4 + (i % 2) * .2, Math.sin(i * 1.3) * .5);
      break;
    }
    case 'snake': {
      const curve = new T.CatmullRomCurve3([
        new T.Vector3(-.5, .08, -.4), new T.Vector3(.4, .08, -.3), new T.Vector3(.4, .1, .2),
        new T.Vector3(-.2, .2, .3), new T.Vector3(-.1, .55, .1), new T.Vector3(.05, .85, .2),
      ]);
      add(new T.TubeGeometry(curve, 48, .1, 10), skin, 0, 0, 0);
      add(new T.SphereGeometry(.16, 12, 10), skin, .07, .9, .28, [1, .7, 1.4]);
      eyes(.07, .97, .42, .07);
      break;
    }
    case 'hound': quadruped(.6, .4, .2); add(new T.ConeGeometry(.05, .2, 6), dark, -.08, .82, .75); add(new T.ConeGeometry(.05, .2, 6), dark, .08, .82, .75); break;
    case 'rat': quadruped(.6, .25, .22); add(new T.CylinderGeometry(.03, .01, .7, 6), dark, 0, .25, -.6, [1, 1, 1], [Math.PI / 2.3, 0, 0]); break;
    case 'bear': quadruped(.7, .55, .38); break;
    case 'drake': {
      quadruped(.7, .45, .26);
      const wing = new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, -.2), new T.Vector3(0, 0, .3), new T.Vector3(.9, .4, -.3)]);
      wing.computeVertexNormals();
      const membrane = new T.MeshStandardMaterial({ color: dark.color, side: T.DoubleSide });
      add(wing, membrane, .2, .75, 0);
      add(wing, membrane, -.2, .75, 0, [-1, 1, 1]);
      add(new T.ConeGeometry(.08, .5, 8), dark, 0, .5, -.75, [1, 1, 1], [-Math.PI / 2.2, 0, 0]);
      break;
    }
    case 'golem': {
      const box = new T.BoxGeometry(1, 1, 1);
      add(box, skin, 0, .55, 0, [.7, .7, .45]);
      add(box, skin, 0, 1.05, .02, [.35, .3, .3]);
      add(box, dark, -.48, .6, 0, [.22, .6, .22]);
      add(box, dark, .48, .6, 0, [.22, .6, .22]);
      add(box, dark, -.18, .12, 0, [.22, .3, .25]);
      add(box, dark, .18, .12, 0, [.22, .3, .25]);
      eyes(0, 1.08, .18, .08);
      break;
    }
    case 'tentacles': {
      add(sphere, skin, 0, .2, 0, [1.1, .45, 1.1]);
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2;
        const curve = new T.CatmullRomCurve3([
          new T.Vector3(Math.cos(a) * .3, .2, Math.sin(a) * .3), new T.Vector3(Math.cos(a) * .45, .6, Math.sin(a) * .45),
          new T.Vector3(Math.cos(a + .5) * .35, 1, Math.sin(a + .5) * .35), new T.Vector3(Math.cos(a + 1) * .2, 1.25, Math.sin(a + 1) * .2),
        ]);
        add(new T.TubeGeometry(curve, 24, .06, 8), skin, 0, 0, 0);
      }
      eyes(0, .35, .5, .14);
      break;
    }
    case 'crab': {
      add(sphere, skin, 0, .3, 0, [1.1, .45, .85]);
      for (const s of [-1, 1]) {
        add(new T.SphereGeometry(.14, 10, 8), dark, s * .55, .35, .4, [1.3, .7, 1]);
        for (let i = 0; i < 3; i++) add(new T.CylinderGeometry(.03, .02, .5, 6), dark, s * .5, .15, -.2 + i * .2, [1, 1, 1], [0, 0, s * 1.1]);
      }
      eyes(0, .48, .35, .1);
      break;
    }
    case 'swarm': {
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4; const r = .15 + (i % 3) * .17;
        add(new T.SphereGeometry(.13, 10, 8), skin, Math.cos(a) * r, .12 + (i % 2) * .08, Math.sin(a) * r, [1, .6, 1.4], [0, a, 0]);
      }
      break;
    }
    case 'cannon': {
      add(new T.CylinderGeometry(.4, .5, .3, 10), dark, 0, .15, 0);
      add(new T.CylinderGeometry(.16, .2, .9, 14), skin, 0, .55, .15, [1, 1, 1], [Math.PI / 3, 0, 0]);
      add(new T.TorusGeometry(.18, .04, 8, 16), dark, 0, .78, .5, [1, 1, 1], [Math.PI / 3, 0, 0]);
      break;
    }
  }
  return g;
}

// ---- props -----------------------------------------------------------------

export type Setting = 'crypt' | 'cave' | 'forest' | 'building';
export function settingOf(title: string): Setting {
  if (/barrow|crypt|tomb|catacomb|necropolis|ossuary|graveyard|vault|ruin/i.test(title)) return 'crypt';
  if (/forest|grove|wood|encampment|camp|glade|field|road|outpost|thicket|marsh|swamp/i.test(title)) return 'forest';
  if (/cave|grotto|mine|lair|den|tunnel|cavern|tumor|depths|abyss|lake/i.test(title)) return 'cave';
  return 'building';
}

/** Small seeded choice so a hex always gets the same dressing. */
export const pick = <V>(list: V[], seed: number) => list[Math.abs(Math.imul(seed, 2654435761) >>> 0) % list.length];

const obstacleModels: Record<Setting, string[]> = {
  crypt: ['kenney-column', 'kenney-pot', 'kenney-rocks', 'kenney-column'],
  cave: ['kenney-rocks', 'kenney-stones', 'kenney-rocks'],
  forest: ['kenney-barrel', 'kenney-wood-structure', 'kenney-rocks'],
  building: ['kenney-barrel', 'kenney-table', 'kenney-pot', 'kenney-banner'],
};
export const obstacleModel = (setting: Setting, seed: number) => pick(obstacleModels[setting], seed);

import { grove, mist } from "./grove.js";
import * as T from "three";

function part(group, geometry, material, x, y, z) {
  const item = new T.Mesh(geometry, material);
  item.position.set(x, y, z);
  group.add(item);
  return item;
}
const metal = new T.MeshStandardMaterial({
  color: 0xb48646,
  roughness: 0.54,
  metalness: 0.28,
});
const iron = new T.MeshStandardMaterial({ color: 0x292631 });
const glow = new T.MeshBasicMaterial({ color: 0xffcf72 });
const shadow = new T.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexShader: `varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec2 v; void main(){gl_FragColor=vec4(.035,.017,.01,.81*pow(max(0.,1.-length(v-.5)*2.),1.6));}`,
});
export function miniature(model, name) {
  const stand = new T.Group(),
    trim = new T.Group();
  const hero =
    /Bruiser|Wildfury|Hatchet|Tinkerer|Spellweaver|Cragheart|Silent-Knife|Mindthief|Demolitionist|Red-Guard|Voidwarden|Rat-Swarm|Rat-King|Rat-Monstrosity|Decoy|Battle-Bot|Kill-Bot/.test(
      name,
    );
  stand.userData.hero = hero;
  const plain = part(
    stand,
    new T.CylinderGeometry(15, 16, 2.8, 24),
    new T.MeshStandardMaterial({ color: hero ? 0x246763 : 0x4d4140 }),
    0,
    1.45,
    0,
  );
  const ring = new T.MeshStandardMaterial({
    color: hero ? 0x329e9f : 0xba532b,
  });
  const disk = (r, s, h, y, mat) =>
    part(trim, new T.CylinderGeometry(r, s, h, 24), mat, 0, y, 0);
  disk(16, 16.5, 1.1, 0.6, iron);
  disk(15.4, 16, 1.25, 1.7, ring);
  disk(15, 15.6, 0.55, 2.55, metal);
  disk(14.3, 14.3, 0.32, 2.95, ring);
  const stone = new T.MeshStandardMaterial({
    color: 0x908a80,
    roughness: 0.92,
  });
  disk(12.8, 13.6, 0.4, 2.98, stone);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    part(
      trim,
      new T.BoxGeometry(1.4, 1.3, 1.1),
      metal,
      15.7 * Math.sin(a),
      1.72,
      15.7 * Math.cos(a),
    ).rotation.y = a;
  }
  const contact = part(stand, new T.PlaneGeometry(42, 34), shadow, 0, 0.18, 0);
  contact.rotation.x = -Math.PI / 2;
  stand.add(trim, model);
  stand.userData.style = (style, tile) => {
    trim.visible = style === "brass";
    plain.visible = style === "plain";
    model.position.y = trim.visible ? 3.2 : plain.visible ? 2.85 : 0;
    contact.position.y = model.position.y + 0.18;
    if (stone.map !== tile) {
      stone.map = tile;
      stone.needsUpdate = true;
    }
  };
  return stand;
}

const names = {
  altar: "Ritual altar",
  bush: "Bush",
  tree: "Tree",
  mast: "Mast",
  table: "Table",
  stove: "Stove",
  coffin: "Sarcophagus",
  pillar: "Pillar",
  ice: "Ice spires",
  rock: "Boulders",
  cart: "Supply crate",
  bundle: "Netted cargo",
  shelf: "Cargo shelf",
  cask: "Cask",
  bench: "Apothecary bench",
};
// Slatted pools supplement the coarse baked lightmap. Keep them attached
// to the sill, so a camera cut never changes the light on the merchandise.
function shutterLight(base, [x, z, a, b, width]) {
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 v;
      void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v;
      void main(){
        vec2 p=v-.5;
        p.x+=.22*p.y;
        float slat=smoothstep(.20,.39,abs(fract(6.*p.y)-.5));
        float rim=1.-smoothstep(.36,.48,abs(p.x));
        float fade=1.-smoothstep(.29,.5,abs(p.y));
        float mullion=smoothstep(.015,.044,abs(p.x+.13));
        gl_FragColor=vec4(.38,.72,.98,.31*slat*rim*fade*mullion);
      }`,
  });
  const pool = part(base, new T.PlaneGeometry(width, 91), mat, x, 0.12, z);
  pool.rotation.x = -Math.PI / 2;
  pool.rotation.z = Math.atan2(b, a);
}

export function passage(cells, tiles) {
  const group = new T.Group();
  const heights = cells.map(() => 0);
  const parts = cells.map((c) => {
    const base = new T.Group(),
      upper = new T.Group();
    base.add(upper);
    group.add(base);
    return { base, upper };
  });
  const gates = [],
    targets = [];
  const grids = [];
  const piles = [];
  const removable = new Map();
  const doubloon = new T.MeshBasicMaterial({ color: 0xffcc4a });
  const rim = new T.MeshBasicMaterial({ color: 0xb36c1e });
  const coin = new T.CylinderGeometry(4, 4, 1.6, 8);
  const ray = new T.Raycaster();
  for (const [i, c] of cells.entries()) {
    const { base, upper } = parts[i];
    grove(c, base, upper);
    if (c.crown) heights[i] = c.crown + 30;
    if (c.kind === "altar") {
      // An additive halo behind the opaque shard. Depth testing keeps its
      // silhouette dark and lets figures pass in front of the effect.
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext("2d");
      const g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
      g.addColorStop(0, "#f69aff");
      g.addColorStop(0.25, "#a725efb0");
      g.addColorStop(1, "#640abb00");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 96, 96);
      const glow = new T.Sprite(
        new T.SpriteMaterial({
          map: new T.CanvasTexture(canvas),
          opacity: 0.64,
          depthWrite: false,
          blending: T.AdditiveBlending,
        }),
      );
      glow.position.set(c.x, 33, c.z);
      glow.scale.set(49, 69, 1);
      base.add(glow);
    }
    if (c.kind === "coins" && tiles.floor) {
      const stack = new T.Group();
      base.add(stack);
      piles.push(stack);
      for (const [x, z, h, n] of [
        [-9, -3, 5, 4],
        [-2, -7, 7, 7],
        [6, -4, 4, 4],
        [6, 5, 6, 3],
        [-3, 3, 9, 4],
      ]) {
        for (let j = 0; j < n; j++)
          part(
            stack,
            coin,
            [rim, doubloon, rim],
            c.x + x,
            h + 0.9 + j * 1.85,
            c.z + z,
          );
      }
    }
    if (c.bounds) {
      for (const window of c.shutters ?? []) shutterLight(base, window);
      continue;
    }
    const grid = [];
    for (let j = 0; j < 6; j++) {
      const a = (j * Math.PI) / 3;
      grid.push(
        new T.Vector3(
          c.x + (Math.sin(a) * 48) / Math.sqrt(3),
          1.15,
          c.z + (Math.cos(a) * 48) / Math.sqrt(3),
        ),
      );
    }
    const edge = new T.LineLoop(
      new T.BufferGeometry().setFromPoints(grid),
      new T.LineBasicMaterial({
        color:
          c.kind === "rough" || c.kind === "rubble"
            ? 0xffc45b
            : ["jaw", "trap"].includes(c.kind)
              ? 0xff5939
              : c.north != null
                ? 0xffe3a0
                : 0x171416,
        transparent: c.north != null,
        opacity: c.north != null && c.kind !== "jaw" ? 0.3 : 1,
      }),
    );
    grids.push({ edge, reveal: c.to ?? c.room + Number(c.kind === "door") });
    base.add(edge);
    if (c.kind === "rough" || c.kind === "rubble") {
      for (let j = 0; j < 6; j++) {
        const a = ((j + 0.5) * Math.PI) / 3;
        part(
          base,
          new T.BoxGeometry(c.kind === "rubble" ? 6 : 9, 0.8, 1.65),
          glow,
          c.x + (c.kind === "rubble" ? 23 : 22) * Math.sin(a),
          1.5,
          c.z + (c.kind === "rubble" ? 23 : 22) * Math.cos(a),
        ).rotation.y = a;
      }
    }
    if (c.kind === "door") {
      const gate = new T.Group();
      const left = new T.Group(),
        right = new T.Group();
      Object.assign(parts[i], { left, right });
      gate.add(left, right);
      gate.userData.open = (t) => {
        for (const [leaf, sign] of [
          [left, -1],
          [right, 1],
        ]) {
          leaf.visible = t < 1;
          const [a, b] = c.axis ?? (c.across ? [1, 0] : [0, 1]);
          leaf.position.set(a * 16 * t * sign, 0, -b * 16 * t * sign);
        }
      };
      if (c.mist) gate.userData.open = mist(c, gate);
      base.add(gate);
      gate.userData.from = c.room;
      gate.userData.to = c.to ?? c.room + 1;
      gates.push(gate);
    }
    const h = c.kind === "door" ? 53 : names[c.kind] ? 32 : 6;
    const hit = part(
      base,
      new T.CylinderGeometry(24, 24, h, 6),
      new T.MeshBasicMaterial({ visible: false }),
      c.x,
      h / 2,
      c.z,
    );
    hit.userData.cell = c;
    targets.push(hit);
  }
  // Intersect the segment from the floor to the camera with a padded wall.
  // Give the near side of the figure base 16 units of clearance.
  function masks(cam, p, wall, height) {
    let [x, z, u, v] = wall.bounds;
    if (wall.axis) {
      const [a, b] = wall.axis;
      const local = (q) => ({
        x: a * (q.x - wall.x) - b * (q.z - wall.z),
        z: b * (q.x - wall.x) + a * (q.z - wall.z),
        kind: q.kind,
        y: q.y,
      });
      cam = local(cam);
      p = local(p);
      [u, v] = wall.half;
      x = -u;
      z = -v;
    }
    const pad = (p.kind === "door" ? 3 : 16) + (wall.crown ? 6 : 0);
    let start = 0,
      end = cam.y > 0 ? Math.min(1, height / cam.y) : 1;
    for (const [a, b, o, d] of [
      [x - pad, u + pad, p.x, cam.x - p.x],
      [z - pad, v + pad, p.z, cam.z - p.z],
    ]) {
      if (Math.abs(d) < 1e-6) {
        if (o < a || o > b) return false;
        continue;
      }
      const t1 = (a - o) / d,
        t2 = (b - o) / d;
      start = Math.max(start, Math.min(t1, t2));
      end = Math.min(end, Math.max(t1, t2));
      if (start > end) return false;
    }
    return true;
  }

  // Sample the viewing direction on navigation end. No per-frame height changes.
  const faded = new Map();
  function ghost(mat) {
    if (!faded.has(mat)) {
      const m = mat.clone();
      m.uniforms = mat.uniforms;
      m.defines = { ...mat.defines, WALL_ALPHA: "0.26" };
      m.transparent = true;
      m.depthWrite = false;
      m.side = T.FrontSide;
      faded.set(mat, m);
    }
    return faded.get(mat);
  }
  function update(cam, seen, mode, grid, stacked, focusWall, border = true) {
    for (const pile of piles) pile.visible = stacked;
    grids.forEach(
      ({ edge, reveal }) => (edge.visible = grid && seen.has(reveal)),
    );
    const visible = cells.filter((c) => seen.has(c.room) && !c.bounds);
    let count = 0;
    for (const [i, c] of cells.entries()) {
      const { base, upper } = parts[i];
      base.visible = seen.has(c.room) && (border || !c.rim);
      if (!base.visible || c.kind !== "wall") continue;
      const cut =
        mode === "low" ||
        (i !== focusWall &&
          mode !== "full" &&
          visible.some(
            (p) =>
              !(c.crown && p.kind === "tree") && masks(cam, p, c, heights[i]),
          ));
      upper.visible = !cut || mode === "fade";
      for (const mesh of upper.children) {
        const solid = mesh.userData.solid;
        mesh.material =
          cut && mode === "fade" ? (mesh.userData.fade ?? ghost(solid)) : solid;
      }
      if (cut) count++;
    }
    return count;
  }
  return {
    group,
    gates,
    update,
    restoreProps() {
      for (const item of removable.values()) item.visible = true;
    },
    mount(mesh, index, section) {
      if (section === "loot" || section === "obstacle") {
        const cell = cells[index];
        if (!removable.has(cell)) {
          const item = new T.Group();
          parts[index].base.add(item);
          for (const i of cell.footprint ?? [index])
            removable.set(cells[i], item);
        }
        removable.get(cell).add(mesh);
        return;
      }
      if (section === "left" || section === "right") {
        const cell = cells[index];
        // Clip each sliding leaf at the inside edge of its pocket.
        const sign = section === "left" ? -1 : 1;
        const panel = mesh.material.clone();
        panel.defines = { SLIDING: 1 };
        const [a, b] = cell.axis ?? (cell.across ? [1, 0] : [0, 1]);
        const normal = new T.Vector3(a * sign, 0, -b * sign);
        panel.uniforms = {
          ...mesh.material.uniforms,
          slideAxis: { value: normal },
          pocket: { value: 16.5 + normal.x * cell.x + normal.z * cell.z },
        };
        mesh.material = panel;
        parts[index][section].add(mesh);
        return;
      }
      const top = section === "wall" || section === "1";
      const { base, upper } = parts[index];
      (top ? upper : base).add(mesh);
      if (top) {
        mesh.userData.solid = mesh.material;
        mesh.geometry.computeBoundingBox();
        heights[index] = Math.max(
          heights[index],
          mesh.geometry.boundingBox.max.y,
        );
      }
    },
    pick(event, canvas, cam, seen) {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(
        {
          x: (2 * (event.clientX - rect.left)) / rect.width - 1,
          y: 1 - (2 * (event.clientY - rect.top)) / rect.height,
        },
        cam,
      );
      const c = ray.intersectObjects(
        targets.filter((t) => seen.has(t.userData.cell.room)),
        false,
      )[0]?.object.userData.cell;
      if (!c) return {};
      if (c.kind === "door")
        return !seen.has(c.to ?? c.room + 1)
          ? {
              open: c.to ?? c.room + 1,
              text: c.mist ? "Enter mist" : "Open door",
            }
          : { text: "Open threshold" };
      if (c.unit)
        return { text: (c.elite ? "Elite " : "") + c.unit.replace("-", " ") };
      const description = {
        rubble: "Rubble · Difficult terrain",
        crossing: "Corridor",
        exit: "Entrance",
        goal: "Goal chest",
        thorns: "Thorns",
        chest: "Treasure chest",
        coins: "Gold pile",
        trap: "Spike trap",
        jaw: "Bear trap",
        plate: "Pressure plate",
        water: "Water",
      }[c.kind];
      const item = removable.get(c);
      if (item && names[c.kind])
        return {
          item,
          text: item.visible
            ? names[c.kind] + " · Click to clear"
            : "Clear floor · Click to restore " + c.kind,
        };
      if (item)
        return {
          item,
          text: description + (item.visible ? " · Click to collect" : " · Click to restore"),
        };
      if (description) return { text: description };
      if (names[c.kind]) return { text: names[c.kind] + " · Blocked" };
      return {
        text:
          c.kind === "rough" ? "Difficult terrain · 2 movement" : "Clear floor",
      };
    },
  };
}

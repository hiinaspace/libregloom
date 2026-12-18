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
    /Bruiser|Wildfury|Hatchet|Tinkerer|Spellweaver|Cragheart|Silent-Knife/.test(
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

function door(cell, tiles) {
  const frame = new T.Group();
  frame.position.set(cell.x, 0, cell.z);
  if (cell.across ?? cell.room === 0) frame.rotation.y = Math.PI / 2;
  const wood = new T.MeshStandardMaterial({
    map: tiles.post ?? tiles.timber ?? tiles.hull,
    color: tiles.post || tiles.brick ? 0x804025 : 0xffffff,
  });
  const box = (parent, x, y, z, w, h, d, mat) =>
    part(parent, new T.BoxGeometry(w, h, d), mat, x, y, z);
  if (cell.kind === "exit") {
    box(frame, 0, 3, 0, 16, 6, 48, wood);
    for (const s of [-1, 1]) box(frame, 0, 9, 20 * s, 14, 18, 6, metal);
    return frame;
  }
  const leaves = [];
  if (tiles.post || tiles.brick) {
    box(frame, 0, 48, 0, 15, 7, 50, wood);
    box(frame, 0, 53, 0, 17, 3, 54, iron);
    for (const x of [-1, 1]) box(frame, x * 8, 48, 0, 2, 9, 8, metal);
  }
  for (const s of [-1, 1]) {
    box(frame, 0, 24, s * 21, 12, 48, 6, iron);
    for (const y of [4, 43]) box(frame, 0, y, s * 21, 14, 5, 7, metal);
    box(frame, 0, 50, s * 21, 7, 6, 6, glow);
    const panel = new T.Group();
    frame.add(panel);
    leaves.push(panel);
    box(panel, 0, 21, s * 9, 5, 42, 18, wood);
    for (const y of [5, 34]) box(panel, 0, y, s * 9, 6, 2, 18, iron);
    box(panel, 0, 21, s * 1.7, 6, 42, 2.5, metal);
    for (const side of [-1, 1]) {
      for (const y of [5, 34])
        for (const z of [4, 14])
          box(panel, side * 3, y, s * z, 1.5, 1.5, 1.5, metal);
      box(panel, side * 3, 20, s * 5, 2, 8, 6, iron);
      box(panel, side * 4, 20, s * 5, 1, 4, 3, glow);
    }
  }
  frame.userData.open = (t) =>
    leaves.forEach((leaf, i) => {
      leaf.position.z = (i ? 1 : -1) * 18 * t;
      leaf.visible = t < 1;
    });
  return frame;
}

const names = {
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
  const doubloon = new T.MeshBasicMaterial({ color: 0xffcc4a });
  const rim = new T.MeshBasicMaterial({ color: 0xb36c1e });
  const coin = new T.CylinderGeometry(4, 4, 1.6, 8);
  const ray = new T.Raycaster();
  for (const [i, c] of cells.entries()) {
    const { base } = parts[i];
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
      // BSP compilers remove shared faces. A closed inset solid behind the
      // baked skin seals each section even when its neighbor is unrevealed.
      const [x, z, u, v] = c.bounds;
      const wall = c.kind === "wall";
      for (const window of c.shutters ?? []) shutterLight(base, window);
      const height = wall ? 39 : 32;
      const tile = tiles[c.stone ?? ["ashlar", "basalt", "old"][c.room]];
      const shell = new T.BoxGeometry(
        u - x - 0.15,
        height - 0.16,
        v - z - 0.15,
      );
      const uv = shell.attributes.uv;
      for (let j = 0; j < uv.count; j++) {
        const face = Math.floor(j / 8);
        uv.setXY(
          j,
          (uv.getX(j) * (face === 0 ? v - z : u - x)) / 64,
          (uv.getY(j) * (face === 1 ? v - z : height)) / 64,
        );
      }
      part(
        base,
        shell,
        new T.MeshBasicMaterial({ map: tile, color: 0x363636 }),
        c.x,
        height / 2 - 32,
        c.z,
      );
      if (wall) {
        // A flat, stone-tiled section through the wall. The permanent
        // plinth stays put in every mode, including the all-low view.
        const surface = new T.PlaneGeometry(u - x, v - z);
        const st = surface.attributes.uv;
        for (let j = 0; j < st.count; j++)
          st.setXY(j, (st.getX(j) * (u - x)) / 64, (st.getY(j) * (v - z)) / 64);
        const lid = part(
          base,
          surface,
          new T.MeshBasicMaterial({ map: tile, color: 0x939393 }),
          c.x,
          7.12,
          c.z,
        );
        lid.rotation.x = -Math.PI / 2;
      }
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
          c.kind === "rough"
            ? 0xffc45b
            : ["jaw", "trap"].includes(c.kind)
              ? 0xff5939
              : 0x171416,
      }),
    );
    grids.push({ edge, reveal: c.to ?? c.room + Number(c.kind === "door") });
    base.add(edge);
    if (c.kind === "rough") {
      for (let j = 0; j < 6; j++) {
        const a = ((j + 0.5) * Math.PI) / 3;
        part(
          base,
          new T.BoxGeometry(9, 0.8, 1.65),
          glow,
          c.x + 22 * Math.sin(a),
          1.5,
          c.z + 22 * Math.cos(a),
        ).rotation.y = a;
      }
    }
    if (c.kind === "door" || c.kind === "exit") {
      const gate = door(c, tiles);
      base.add(gate);
      if (c.kind === "door") {
        gate.userData.from = c.room;
        gate.userData.to = c.to ?? c.room + 1;
        gates.push(gate);
      }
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
    const [x, z, u, v] = wall.bounds;
    const pad = p.kind === "door" ? 3 : 16;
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
      m.defines = { WALL_ALPHA: "0.26" };
      m.transparent = true;
      m.depthWrite = false;
      m.side = T.FrontSide;
      faded.set(mat, m);
    }
    return faded.get(mat);
  }
  function update(cam, seen, mode, grid, stacked) {
    for (const pile of piles) pile.visible = stacked;
    grids.forEach(
      ({ edge, reveal }) => (edge.visible = grid && seen.has(reveal)),
    );
    const visible = cells.filter((c) => seen.has(c.room) && !c.bounds);
    let count = 0;
    for (const [i, c] of cells.entries()) {
      const { base, upper } = parts[i];
      base.visible = seen.has(c.room);
      if (!base.visible || c.kind !== "wall") continue;
      const cut =
        mode === "low" ||
        (mode !== "full" && visible.some((p) => masks(cam, p, c, heights[i])));
      upper.visible = !cut || mode === "fade";
      for (const mesh of upper.children) {
        const solid = mesh.userData.solid;
        mesh.material = cut && mode === "fade" ? ghost(solid) : solid;
      }
      if (cut) count++;
    }
    return count;
  }
  return {
    group,
    gates,
    update,
    mount(mesh, index, top) {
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
          ? { open: c.to ?? c.room + 1, text: "Open door" }
          : { text: "Open threshold" };
      const description = {
        exit: "Entrance",
        chest: "Treasure chest",
        coins: "Gold pile",
        trap: "Spike trap",
        jaw: "Bear trap",
        plate: "Pressure plate",
        water: "Water",
      }[c.kind];
      if (description) return { text: description };
      if (names[c.kind]) return { text: names[c.kind] + " · Blocked" };
      return {
        text:
          c.kind === "rough" ? "Difficult terrain · 2 movement" : "Clear floor",
      };
    },
  };
}

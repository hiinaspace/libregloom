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
  const wood = new T.MeshStandardMaterial({ map: tiles.timber });
  const box = (parent, x, y, z, w, h, d, mat) =>
    part(parent, new T.BoxGeometry(w, h, d), mat, x, y, z);
  const leaves = [];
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
    box(panel, 0, 20, s * 5, 7, 6, 5, glow);
  }
  frame.userData.open = (t) =>
    leaves.forEach((leaf, i) => {
      leaf.position.z = (i ? 1 : -1) * 18 * t;
      leaf.visible = t < 1;
    });
  return frame;
}

const names = {
  coffin: "Sarcophagus",
  pillar: "Pillar",
  ice: "Ice spires",
  rock: "Boulders",
  cart: "Supply crate",
};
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
  const ray = new T.Raycaster();
  for (const [i, c] of cells.entries()) {
    const { base } = parts[i];
    if (c.kind === "wall") continue;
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
        color: c.kind === "rough" ? 0xffc45b : 0x171416,
      }),
    );
    grids.push(edge);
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
    if (c.kind === "door") {
      const gate = door(c, tiles);
      base.add(gate);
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
  // A camera ray from each visible play cell sweeps a disk up the wall.
  // Keep short peripheral walls wherever the top still clears that ray.
  function update(cam, level, cut, grid) {
    grids.forEach((g) => (g.visible = grid));
    const visible = cells.filter((c) => c.room <= level && c.kind !== "wall");
    let lowered = 0;
    for (const [i, c] of cells.entries()) {
      const { base, upper } = parts[i];
      base.visible = c.room <= level;
      if (!base.visible || c.kind !== "wall") continue;
      const high = heights[i];
      let limit = high;
      if (cut)
        for (const p of visible) {
          const dx = cam.x - p.x,
            dz = cam.z - p.z,
            len = Math.hypot(dx, dz);
          if (len < 1) continue;
          const x = c.x - p.x,
            z = c.z - p.z;
          const across = Math.abs(x * dz - z * dx) / len;
          const along = (x * dx + z * dz) / len;
          if (across > 43 || along < 0 || along > len + 24) continue;
          const y = ((along - Math.sqrt(43 ** 2 - across ** 2)) * cam.y) / len;
          const blend = T.MathUtils.smoothstep(across, 32, 43);
          limit = Math.min(
            limit,
            T.MathUtils.lerp(Math.max(4, y - 4), high, blend),
          );
        }
      upper.visible = limit > 6;
      upper.scale.y = (limit - 4) / Math.max(1, high - 4);
      upper.position.y = 4 * (1 - upper.scale.y);
      if (limit < high - 0.1) lowered++;
    }
    return lowered;
  }
  return {
    group,
    gates,
    update,
    mount(mesh, index, top) {
      const { base, upper } = parts[index];
      (top ? upper : base).add(mesh);
      if (top) {
        mesh.geometry.computeBoundingBox();
        heights[index] = Math.max(
          heights[index],
          mesh.geometry.boundingBox.max.y,
        );
      }
    },
    pick(event, canvas, cam, level) {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(
        {
          x: (2 * (event.clientX - rect.left)) / rect.width - 1,
          y: 1 - (2 * (event.clientY - rect.top)) / rect.height,
        },
        cam,
      );
      const c = ray.intersectObjects(
        targets.filter((t) => t.userData.cell.room <= level),
        false,
      )[0]?.object.userData.cell;
      if (!c) return {};
      if (c.kind === "door")
        return c.room === level
          ? { open: true, text: "Open door" }
          : { text: "Open threshold" };
      if (names[c.kind]) return { text: names[c.kind] + " · Blocked" };
      return {
        text:
          c.kind === "rough" ? "Difficult terrain · 2 movement" : "Clear floor",
      };
    },
  };
}

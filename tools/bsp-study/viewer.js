import { cutout, loadTurnaround } from "./impostor.js";
import { dimensions } from "./grove.js";
import { miniature, passage } from "./study.js";
import * as T from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { unzipSync } from "fflate";
const rooms = JSON.parse(document.querySelector("#room").textContent);
const camp = !!rooms.camp;
const crypt = !!rooms.crypt;
let flat = false,
  previewRubble = false;
const sprites = new T.Group();
const chambers = !!rooms.sunken || camp || crypt;
const dock = !!rooms.warehouse;
let border = true;
let palette = "harbor",
  stacked = false;
const finishes = {
  harbor: {},
  customs: {
    cloth: [3.7, 0.55, 0.31],
    plaster: [1, 0.82, 0.58],
    wood: [1.15, 0.93, 0.88],
    glaze: [1.25, 0.72, 0.48],
  },
  salvage: {
    cloth: [0.9, 1.32, 0.58],
    plaster: [0.52, 0.75, 0.68],
    wood: [0.63, 0.82, 0.84],
    glaze: [0.68, 1.1, 0.85],
  },
};
const channels = {
  sail: "cloth",
  pennant: "cloth",
  lime: "plaster",
  flaked: "plaster",
  beam: "wood",
  post: "wood",
  floor: "wood",
  glaze: "glaze",
};
if (dock) {
  document.title = "Old Docks · Room studies";
  document.querySelector("h1").textContent = "Old Docks";
  document.querySelector("nav").innerHTML =
    '<button id=harbor data-key="1">1 · Indigo</button><button id=customs data-key="2">2 · Madder</button><button id=salvage data-key="3">3 · Verdigris</button><button id=stacked data-key=m>Stack loot</button>';
}
if (camp) {
  document
    .querySelector("footer")
    .insertAdjacentHTML("afterbegin", '<span id="footprint"></span>');
  document.title = "Bandit Camp · Forest study";
  document.querySelector("h1").textContent = "Bandit Camp";
  document.querySelector("nav").innerHTML =
    "<button id=approach data-key=1>1 · Ambush</button><button id=hearth data-key=2>2 · Cookfire</button><button id=cache data-key=3>3 · Cache</button>";
  document
    .querySelector("nav")
    .insertAdjacentHTML(
      "beforeend",
      "<button id=border data-key=b>Forest edge</button><button id=wreck data-key=4>Wagon</button><button id=jaws data-key=5>Trap</button>",
    );
  document.querySelector("#walls").firstChild.textContent = "Trees ";
} else if (crypt) {
  document.title = "Ruinous Crypt · Room study";
  document.querySelector("h1").textContent = "Ruinous Crypt";
  document.querySelector("nav").innerHTML =
    "<button id=earth data-key=1>1 · Earth wing</button><button id=frost data-key=2>2 · Frost wing</button><button id=shrine data-key=3>3 · Altar</button><button id=ritualist data-key=4>4 · Cultist</button><button id=demon data-key=d>D · Demon</button><button id=turn data-key=5>5 · Turn 45°</button><button id=paper data-key=p>Cardboard</button>";
  document
    .querySelector("#routeTools")
    .insertAdjacentHTML(
      "beforeend",
      "<button id=onRubble data-key=b hidden>Stand on rubble</button>",
    );
} else if (chambers) {
  document.title = "Lowlands · Room studies";
  document.querySelector("h1").textContent = "Lowlands";
  document.querySelector("nav").innerHTML =
    '<button id=sunken data-key="1">1 · Sunken Tumor</button><button id=barrow data-key="2">2 · Barrow Lair</button><button id=cove data-key="3">3 · Clockwork Cove</button><button id=eclipse data-key="4">4 · Eclipse</button><button id=vessel data-key="5">5 · Sunken Vessel</button>';
  palette = "harbor";
}
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(36, 1, chambers ? 10 : 1, 2800);
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
const stage = document.querySelector("main");
stage.append(renderer.domElement);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const controls = new OrbitControls(camera, renderer.domElement);
controls.minDistance = 12;
controls.maxDistance = chambers ? 2300 : 1600;
controls.maxPolarAngle = Math.PI * 0.56;
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function texture(s, light = false) {
  const data = bytes(s);
  const n = Math.sqrt(data.length / 4);
  const t = new T.DataTexture(data, n, n);
  if (light) t.minFilter = t.magFilter = T.LinearFilter;
  else {
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = T.NearestMipmapLinearFilter;
  }
  t.needsUpdate = true;
  return t;
}
const loaded = new Map();
function makeRoom(room) {
  const group = new T.Group();
  const baked = texture(room.baked, true);
  const maps = {};
  for (const [set, images] of Object.entries({ ...room.sets, wad: room.wad })) {
    maps[set] = {};
    for (const [key, data] of Object.entries(images))
      maps[set][key] = texture(data);
  }
  const uniforms = {};
  const route = room.cells.length ? passage(room.cells, maps.wad) : null;
  if (route) group.add(route.group);
  const materials = {};
  const details = [];
  for (const [id, data] of Object.entries(room.mesh)) {
    const [key, index, top] = id.split(":");
    const geo = new T.BufferGeometry();
    const buffer = new T.InterleavedBuffer(
      new Float32Array(bytes(data).buffer),
      7,
    );
    for (const [name, n, i] of [
      ["position", 3, 0],
      ["uv", 2, 3],
      ["bakeUV", 2, 5],
    ])
      geo.setAttribute(name, new T.InterleavedBufferAttribute(buffer, n, i));
    uniforms[key] ??= {
      tile: { value: maps.wad[key] },
      atlas: { value: baked },
      lit: { value: true },
      lamp: {
        value: [
          "lamp",
          "vein",
          "skylight",
          "corona",
          "crescent",
          "stars",
          "dusk",
        ].includes(key),
      },
      tint: { value: new T.Vector3(1, 1, 1) },
      shine: {
        value:
          crypt && key === "coin"
            ? 0.13
            : camp && key === "heart"
              ? 0.39
              : key === "coin" && (dock || chambers)
                ? 0.32
                : key === "brass" && (dock || chambers)
                  ? chambers
                    ? 0.19
                    : 0.55
                  : 0,
      },
      textile: { value: key === "pennant" },
    };
    const mat = (materials[key] ??= new T.ShaderMaterial({
      uniforms: uniforms[key],
      defines: camp ? { FOREST: 1 } : crypt ? { CRYPT: 1 } : {},
      side: route ? T.FrontSide : T.DoubleSide,
      vertexShader: `
      #ifdef SLIDING
      uniform vec3 slideAxis;
      uniform float pocket;
      varying float travel;
      #endif
      varying vec3 world;
      attribute vec2 bakeUV;
      varying vec2 st, lm;
      void main(){
        #ifdef SLIDING
        travel=dot(slideAxis,(modelMatrix*vec4(position,1.)).xyz)-pocket;
        #endif
        world=position;st=uv; lm=bakeUV;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      varying vec2 st,lm;
      varying vec3 world;
      #ifdef FOREST
      float noise2d(vec2 p){
        vec2 i=floor(p),f=smoothstep(0.,1.,fract(p));
        vec4 n=dot(i,vec2(1.,113.))+vec4(0,1,113,114);
        vec4 h=fract(sin(n)*43758.5453);
        return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
      }
      #endif
      #ifdef SLIDING
      varying float travel;
      #endif
      uniform sampler2D tile,atlas;
      uniform bool lit,lamp,textile;
      uniform vec3 tint;
      uniform float shine;
      void main(){
        #ifdef SLIDING
        if(travel>0.) discard;
        #endif
        vec3 rgb=texture2D(tile,st).rgb;
        vec3 l=pow(max(vec3(.044),texture2D(atlas,lm).rgb*2.25),vec3(.69));
        #ifndef WALL_ALPHA
          #define WALL_ALPHA 1.
        #endif
        vec3 tintMask = textile && rgb.r>.44 ? vec3(1.) : tint;
        vec3 surface=rgb*tintMask*(lamp?vec3(1.25):lit?l:vec3(.85));
        #ifdef FOREST
        vec2 p=world.xz+world.y*vec2(.4,.2);
        float pool=noise2d(p*.019)*.55+noise2d(p*.093)*.3+noise2d(p*.28)*.15;
        if(lit && !lamp)surface*=mix(vec3(.71,.76,.83),vec3(1.35,1.24,1.06),smoothstep(.38,.64,pool));
        if(lit && !lamp) surface=pow(surface,vec3(.86));
        #endif
        #ifdef CRYPT
        if (lit&&!lamp) surface=pow(surface,vec3(.79))*1.08;
        #endif
        gl_FragColor=vec4(surface+shine*rgb*vec3(1.,.86,.48),WALL_ALPHA);
      }`,
    }));
    const mesh = new T.Mesh(geo, mat);
    if (route) route.mount(mesh, Number(index), top);
    else group.add(mesh);
    if (
      chambers &&
      top === "wall" &&
      ["wheel", "corona", "crescent", "stars", "canvas", "net"].includes(key)
    ) {
      const c = room.cells[index];
      const [x, z, u, v] = c.bounds;
      if (u - x > v - z) {
        const point = geo.boundingBox.getCenter(new T.Vector3());
        details.push({
          index: Number(index),
          room: c.room,
          point,
          span: u - x,
        });
      }
    }
  }
  return { group, maps, uniforms, route, details };
}
let current;
const lines = [];
for (let r = -2; r <= 2; r++) {
  const n = 7 - Math.abs(r);
  for (let j = 0; j < n; j++) {
    const x = (j - (n - 1) / 2) * 48,
      z = r * 24 * Math.sqrt(3);
    for (let k = 0; k < 6; k++)
      for (let i of [k, k + 1]) {
        const a = (i * Math.PI) / 3;
        lines.push(
          x + (Math.sin(a) * 48) / Math.sqrt(3),
          0.45,
          z + (Math.cos(a) * 48) / Math.sqrt(3),
        );
      }
  }
}
const gridGeo = new T.BufferGeometry();
gridGeo.setAttribute("position", new T.Float32BufferAttribute(lines, 3));
const grid = new T.LineSegments(
  gridGeo,
  new T.LineBasicMaterial({
    color: 0x131619,
    transparent: true,
    opacity: 0.78,
  }),
);
scene.add(grid);
const seen = new Set([0]);
let placement = "spread",
  mode = "cut",
  showGrid = true,
  style = "brass",
  busy = false;
const hint = document.querySelector("output");
const wallView = new T.Vector3();
let focusWall = -1;
function draw() {
  if (current?.route) {
    stage.dataset.lowered = current.route.update(
      wallView,
      seen,
      mode,
      showGrid,
      stacked,
      focusWall,
      border,
    );
  }
  if (crypt) {
    const frames = sprites.children.map((s) =>
      s.userData.face(s, camera, flat),
    );
    stage.dataset.frames = frames.join(",");
  }
  renderer.render(scene, camera);
}
function settle() {
  wallView.copy(camera.position);
  draw();
}
controls.addEventListener("change", draw);
controls.addEventListener("end", () => {
  focusWall = -1;
  settle();
});
let view = "table",
  variant = "rgb",
  locationId = crypt
    ? "crypt"
    : camp
      ? "camp"
      : chambers
        ? "cove"
        : dock
          ? "warehouse"
          : "crossing",
  light = true;
const framing = dock
  ? [
      [0, 0, 788],
      [25, -83, 1040],
    ]
  : [
      [0, 0, 645],
      [30, -81, 958],
      [186, -61, 1080],
    ];
function frameFor(visible) {
  if (!chambers) return framing[visible.size - 1];
  const bounds = rooms[locationId].cells
    .filter((c) => c.kind === "platform" && visible.has(c.room))
    .map((c) => c.bounds);
  const [x, z, u, v] = [0, 1, 2, 3].map((i) =>
    (i < 2 ? Math.min : Math.max)(...bounds.map((b) => b[i])),
  );
  const w = u - x,
    d = v - z;
  return [
    (x + u) / 2,
    (z + v) / 2,
    (camp ? 0.91 : crypt ? (visible.size === 1 ? 0.83 : 0.88) : 1) *
      Math.max(520, 1.44 * d + 0.42 * w + 125, 1.05 * w + 0.31 * d + 85),
  ];
}
function frontier() {
  return (
    current.route?.gates
      .filter((g) => seen.has(g.userData.from) && !seen.has(g.userData.to))
      .sort((a, b) => a.userData.to - b.userData.to) ?? []
  );
}
function resetRooms() {
  current?.route?.restoreProps();
  seen.clear();
  seen.add(0);
  current?.route?.gates.forEach((g) => g.userData.open(0));
}
function pose() {
  focusWall = -1;
  const fit = Math.max(1, 1.29 / camera.aspect);
  const [eye, aim] =
    view === "table"
      ? [[95, 455, 485].map((x) => x * fit), [0, 20, -10]]
      : view === "walk"
        ? [
            [12, 24, 98],
            [-55, 31, -105],
          ]
        : [
            [62, 39, 30],
            [162, 38, -91],
          ];
  if (current?.route) {
    const [cx, cz, dist] = frameFor(seen);
    aim.splice(0, 3, cx, 10, cz);
    const offset =
      view === "table"
        ? camp
          ? [0.17, 0.81, 0.59]
          : [-0.22, 0.8, 0.59]
        : view === "walk"
          ? [-0.38, 0.15, 0.22]
          : [0.19, 0.35, 0.17];
    if (crypt && view === "table" && seen.size > 1)
      offset.splice(0, 3, -0.56, 0.84, 0.19);
    if (dock && view === "table") offset.splice(0, 3, -0.68, 0.79, 0.31);
    eye.splice(0, 3, ...aim.map((a, i) => a + offset[i] * dist * fit));
    if (chambers && view !== "table") {
      const latest = [...seen].at(-1);
      let [x, z] = frameFor(new Set([latest]));
      // The bounding-box center of an L-shaped chamber can be outside it.
      const floor = rooms[locationId].cells.filter(
        (c) => c.room === latest && c.kind === "floor",
      );
      const nearest = floor.reduce((a, b) =>
        Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a,
      );
      if (!["sunken", "barrow"].includes(locationId)) {
        x = nearest.x;
        z = nearest.z;
      }
      aim.splice(0, 3, x, 23, z - 32);
      const face = locationId === "cove" ? -1 : 1;
      if (view === "walk") {
        aim.splice(0, 3, x + face * 22, 23, z - 88);
        eye.splice(0, 3, x, 39, z);
      } else {
        const landmark = current.details
          .filter(
            (d) =>
              d.room === latest && (d.point.z < z || locationId === "eclipse"),
          )
          .sort((a, b) => b.span - a.span)[0];
        if (landmark) {
          focusWall = landmark.index;
          const p = landmark.point;
          aim.splice(0, 3, p.x, 30, p.z);
          eye.splice(0, 3, p.x + 48, 72, p.z + 145);
        } else eye.splice(0, 3, x + 95 * face, 113, z + 82);
      }
    }
    if (camp && ["wreck", "jaws"].includes(view)) {
      const wagon = view === "wreck";
      const [x, z] = wagon
        ? rooms.camp.cells.find((c) => c.landmark).landmark
        : rooms.camp.cells
            .filter((c) => c.kind === "jaw" && c.room === 0)
            .map((c) => [c.x, c.z])[0];
      aim.splice(0, 3, x, wagon ? 15 : 2, z);
      eye.splice(
        0,
        3,
        x + (wagon ? 49 : 19),
        wagon ? 126 : 49,
        z + (wagon ? 144 : 54),
      );
    }
    if (crypt && view === "demon") {
      const stand = sprites.children.find(
        (s) =>
          s.userData.cell.room === [...seen].at(-1) &&
          s.userData.cell.unit !== "Cultist",
      );
      if (stand) {
        const { x, z } = stand.position;
        aim.splice(0, 3, x, 25, z);
        const a = stand.userData.heading;
        eye.splice(0, 3, x + 112 * Math.sin(a), 63, z + 112 * Math.cos(a));
      }
    }
    if (crypt && view === "ritualist") {
      const c = rooms.crypt.cells.find((c) => c.unit === "Cultist" && c.z > 0);
      aim.splice(0, 3, c.x, 22, c.z);
      eye.splice(0, 3, c.x - 79, 49, c.z + 46);
    }
    if (crypt && view === "shrine") {
      const altar = rooms.crypt.cells.find((c) => c.kind === "altar");
      aim.splice(0, 3, altar.x, 20, altar.z);
      eye.splice(0, 3, altar.x - 127, 92, altar.z + 77);
    }
    if (dock && view !== "table") {
      const detail = view === "wall";
      aim.splice(0, 3, ...(detail ? [32, 30, -218] : [0, 21, 0]));
      eye.splice(0, 3, ...(detail ? [-70, 79, -68] : [26, 52, 190]));
    }
  }
  camera.position.set(...eye);
  controls.target.set(...aim);
  controls.update();
  settle();
}
function resize() {
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  camera.aspect = stage.clientWidth / stage.clientHeight;
  camera.updateProjectionMatrix();
  pose();
  draw();
}
// Alternate the two approaches so a pair of figures straddles an open
// gate. Reserve far-side slots while closed to keep the near side still.
function gateSlots(floor, door) {
  const neighbors = floor.filter(
    (c) => Math.abs(Math.hypot(c.x - door.x, c.z - door.z) - 48) < 0.01,
  );
  const near = neighbors.filter((c) => c.room === door.room);
  const far = neighbors.filter((c) => c.room !== door.room);
  return near.flatMap((c, i) => [c, far[i]]);
}

function sync() {
  if (!loaded.has(locationId))
    loaded.set(locationId, makeRoom(rooms[locationId]));
  if (current) scene.remove(current.group);
  current = loaded.get(locationId);
  scene.add(current.group);
  const { maps, uniforms } = current;
  canvas.style.cursor = "grab";
  grid.visible = showGrid && !current.route;
  document.querySelector("#walls").hidden = !current.route;
  document.querySelector("#routeTools").hidden = !current.route;
  document.querySelector("#reset").disabled = busy;
  const level = seen.size - 1;
  const next = frontier();
  document.querySelector("#advance").disabled = next.length === 0 || busy;
  document.querySelector("#advance").textContent = chambers
    ? next.length
      ? camp
        ? "Enter mist"
        : "Open next door"
      : "All rooms open"
    : dock
      ? level
        ? "Room revealed"
        : "Open door"
      : ["Open door 1", "Open door 2", "All rooms open"][level];
  if (camp)
    document.querySelector("#footprint").textContent = dimensions(
      rooms.camp.cells,
      seen,
      border,
    );
  if (crypt) document.querySelector("#onRubble").hidden = level === 0;
  stage.dataset.rooms = level + 1;
  stage.dataset.shown = [...seen].join(",");
  hint.textContent = current.route
    ? camp
      ? "Hover a hex · Click the mist"
      : "Hover a hex · Click a door"
    : "Drag to orbit · Scroll to zoom";
  const counts = chambers
    ? {
        crypt: [],
        camp: [],
        sunken: [6, 5, 5],
        barrow: [4, 8, 1, 1, 1, 1],
        cove: [4, 2, 3, 3, 2, 1, 1],
        eclipse: [6, 6, 4],
        vessel: [4, 5, 5, 2],
      }[locationId]
    : dock
      ? [12, 4]
      : [6, 6, 4];
  const walkable = (
    current.route ? rooms[locationId] : rooms.crossing
  ).cells.filter((c) => c.kind === "floor");
  const spots = counts.flatMap((count, i) => {
    const list = walkable.filter(
      (c) => c.room === i && !(i === 0 && c.x === -48 && c.z < 0),
    );

    return Array.from(
      { length: count },
      (_, j) => list[Math.floor(((j + 0.5) * list.length) / count)],
    );
  });
  // Preserve the original spacing for smaller casts, then use unoccupied floor cells.
  const occupied = new Set(spots);
  for (const cell of walkable) {
    if (locationId === "crossing" && cell.room === 0) continue;
    if (!occupied.has(cell)) spots.push(cell);
  }
  for (const stand of sprites.children) {
    stand.userData.style(style, maps[variant].floor ?? maps.wad.floor);
    const c = stand.userData.cell;
    stand.visible = seen.has(c.room);
    const target = previewRubble && stand.userData.trial;
    stand.position.set(
      target ? target.x : c.x,
      target ? 0.48 : 0,
      target ? target.z : c.z,
    );
  }
  const staging = locationId === "crossing" && party.visible;
  document.querySelector("#placement").hidden = !staging;
  document.querySelector("#gate2").disabled = !seen.has(1);
  const gate =
    staging && placement !== "spread"
      ? rooms.crossing.cells.find(
          (c) => c.kind === "door" && c.room === (placement === "gate1" ? 0 : 1),
        )
      : null;
  const lineup = gate ? gateSlots(walkable, gate) : spots;
  party.children.forEach((stand, i) => {
    const row = Math.floor(i / 4);
    const c = current.route
      ? (stand.userData.cell ?? lineup[i])
      : {
          room: 0,
          x: ((i % 4) - 1.5) * 48 + (row % 2 ? 24 : 0),
          z: (1 - row) * 24 * Math.sqrt(3),
        };
    if (!c) {
      stand.visible = false;
      return;
    }
    if (!stand.userData.cell)
      stand.rotation.y = gate ? Math.atan2(gate.x - c.x, gate.z - c.z) : 0;
    stand.position.set(c.x, 0, c.z);
    stand.visible = seen.has(c.room);
    const tile = current.route
      ? dock || chambers
        ? "floor"
        : ["dust", "shale", "snow"][c.room]
      : {
          tomb: "dust",
          cave: "shale",
          landing: "snow",
          woods: "loam",
          deck: "deck",
        }[locationId];
    stand.userData.style(style, maps[variant][tile] ?? maps.wad[tile]);
  });
  if (staging)
    stage.dataset.figures = party.children.filter((s) => s.visible).length;
  else delete stage.dataset.figures;
  for (const [key, u] of Object.entries(uniforms)) {
    u.tile.value = maps[variant][key] ?? maps.wad[key];
    u.lit.value = light;
    u.tint.value.set(...(finishes[palette][channels[key]] ?? [1, 1, 1]));
  }
  for (const b of document.querySelectorAll("button")) {
    const id = b.id;
    b.setAttribute(
      "aria-pressed",
      (id === "cast" && party.visible) ||
        (crypt &&
          ((id === "earth" && seen.has(1)) ||
            (id === "frost" && seen.has(2)))) ||
        (camp && id === ["approach", "hearth", "cache"][level]) ||
        (id === "paper" && flat) ||
        (id === "onRubble" && previewRubble) ||
        (id === "border" && border) ||
        id === placement ||
        id === locationId ||
        (id === "stacked" && stacked) ||
        id === palette ||
        id === variant ||
        id === view ||
        id === mode ||
        id === style ||
        (id === "grid" && showGrid) ||
        (id === "light" && light),
    );
  }
  draw();
}
function openDoor(to) {
  if (busy || !current.route) return;
  const gate = frontier().find((g) => to === undefined || g.userData.to === to);
  if (!gate) return;
  focusWall = -1;
  const dest = gate.userData.to;
  const start = performance.now();
  busy = true;
  sync();
  const initial = controls.target.clone(),
    offset = camera.position.clone().sub(initial);
  const [cx, cz, dist] = frameFor(new Set([...seen, dest]));
  const target = new T.Vector3(cx, 10, cz);
  const distance = dist * Math.max(1, 1.29 / camera.aspect);
  controls.enabled = false;
  function frame(now) {
    const t = T.MathUtils.clamp((now - start) / 820, 0, 1);
    gate.userData.open(T.MathUtils.smoothstep(t, 0, 0.54));
    if (t > 0.25 && !seen.has(dest)) {
      seen.add(dest);
      sync();
    }
    const a = T.MathUtils.smoothstep(t, 0.2, 1);
    controls.target.lerpVectors(initial, target, a);
    camera.position
      .copy(offset)
      .setLength(T.MathUtils.lerp(offset.length(), distance, a))
      .add(controls.target);
    controls.update();
    draw();
    if (t < 1) requestAnimationFrame(frame);
    else {
      busy = false;
      controls.enabled = true;
      settle();
      sync();
    }
  }
  requestAnimationFrame(frame);
}
const canvas = renderer.domElement;
let down;
canvas.addEventListener("pointerdown", (e) => {
  down = [e.clientX, e.clientY];
});
canvas.addEventListener("pointermove", (e) => {
  if (!current.route || busy) return;
  const hit = current.route.pick(e, canvas, camera, seen);
  hint.textContent =
    hit.text ??
    (camp ? "Hover a hex · Click the mist" : "Hover a hex · Click a door");
  canvas.style.cursor = hit.open || hit.item ? "pointer" : "grab";
});
canvas.addEventListener("click", (e) => {
  if (
    !current.route ||
    busy ||
    !down ||
    Math.hypot(e.clientX - down[0], e.clientY - down[1]) >= 5
  )
    return;
  const hit = current.route.pick(e, canvas, camera, seen);
  if (hit.item) {
    hit.item.visible = !hit.item.visible;
    hint.textContent = current.route.pick(e, canvas, camera, seen).text;
    draw();
  } else if (hit.open) openDoor(hit.open);
});
for (const b of document.querySelectorAll("button")) {
  b.onclick = () => {
    const id = b.id;
    if (busy) return;
    if (id === "onRubble") {
      previewRubble = !previewRubble;
    } else if (id === "turn") {
      for (const stand of sprites.children) stand.rotation.y += Math.PI / 4;
    } else if (id === "paper") {
      flat = !flat;
    } else if (crypt && (id === "earth" || id === "frost")) {
      const room = id === "earth" ? 1 : 2;
      view = "table";
      showGrid = true;
      pose();
      if (!seen.has(room)) return openDoor(room);
      const [x, z] = frameFor(new Set([room]));
      controls.target.set(x, 12, z);
      camera.position.set(x + 90, 375, z + (room === 1 ? 310 : -310));
      controls.update();
      settle();
    } else if (camp && ["approach", "hearth", "cache"].includes(id)) {
      resetRooms();
      const last = ["approach", "hearth", "cache"].indexOf(id);
      for (const g of current.route.gates)
        if (g.userData.to <= last) {
          g.userData.open(1);
          seen.add(g.userData.to);
        }
      view = "table";
      pose();
    } else if (id === "border") border = !border;
    else if (id === "stacked") stacked = !stacked;
    else if (Object.hasOwn(finishes, id)) palette = id;
    else if (rooms[id]) {
      const change = chambers || !!current.route !== (id === "crossing");
      if (chambers) {
        resetRooms();
        palette = id === "sunken" ? "salvage" : "harbor";
      }
      locationId = id;
      sync();
      if (change) {
        view = "table";
        pose();
      }
    } else if (id === "advance") return openDoor();
    else if (id === "reset") {
      placement = "spread";
      previewRubble = false;
      resetRooms();
      for (const stand of sprites.children)
        stand.rotation.y = stand.userData.heading;
      view = "table";
      pose();
    } else if (["cut", "fade", "low", "full"].includes(id)) mode = id;
    else if (["bare", "brass", "plain"].includes(id)) style = id;
    else if (["spread", "gate1", "gate2"].includes(id)) placement = id;
    else if (id === "cast") {
      party.visible = !party.visible;
    } else if (id === "rgb" || id === "wad") variant = id;
    else if (id === "grid") showGrid = !showGrid;
    else if (id === "light") light = !light;
    else {
      view = id;
      showGrid = view === "table";
      pose();
    }
    sync();
  };
}
window.onkeydown = (e) => {
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.repeat &&
    e.key.length === 1 &&
    /^[a-z0-5]$/i.test(e.key)
  )
    document
      .querySelector('button[data-key="' + e.key.toLowerCase() + '"]')
      ?.click();
};
// Model data stays in the browser for this page's lifetime.
const party = new T.Group();
party.visible = false;
scene.add(party, new T.HemisphereLight(0xf9faff, 0xbab1a5, 2.15));
const sun = new T.DirectionalLight(0xffebce, 2.6);
sun.position.set(-1, 2, 1);
scene.add(sun);
function markElite(stand, c) {
  if (c.elite) {
    const rim = new T.Mesh(
      new T.TorusGeometry(16, 1.25, 5, 32),
      new T.MeshBasicMaterial({ color: 0xffc043 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 2.2;
    stand.add(rim);
  }
}
if (crypt) {
  scene.add(sprites);
  const images = [...document.querySelectorAll("img[data-unit]")];
  Promise.all(
    images.map(async (img) => [img.dataset.unit, await loadTurnaround(img)]),
  ).then((entries) => {
    const atlas = Object.fromEntries(entries);
    const cells = rooms.crypt.cells;
    const assigned = new Set();
    for (const c of cells.filter((c) => atlas[c.unit])) {
      const sprite = cutout(atlas[c.unit]);
      const stand = miniature(sprite, c.unit);
      stand.position.set(c.x, 0, c.z);
      stand.rotation.y =
        c.room === 0
          ? c.z > 0
            ? -Math.PI / 3
            : (-Math.PI * 2) / 3
          : c.room === 1
            ? 0.4
            : Math.PI - 0.4;
      if (c.room && assigned.has(c.room)) stand.rotation.y += 0.23 * c.q;
      stand.userData.cell = c;
      stand.userData.face = sprite.userData.face;
      stand.userData.heading = stand.rotation.y;
      if (c.room && !assigned.has(c.room)) {
        stand.userData.trial = cells.find(
          (p) => p.room === c.room && p.kind === "rubble",
        );
        assigned.add(c.room);
      }
      markElite(stand, c);
      sprites.add(stand);
    }
    sync();
  });
}
const upload = document.querySelector("input");
const label = document.querySelector("label");
const toggle = document.querySelector("#cast");
upload.onchange = async () => {
  const file = upload.files[0];
  if (!file) return;
  try {
    if (file.size > 64 * 1024 * 1024) throw Error("Oversize ZIP");
    let total = 0;
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter(entry) {
        if (!/^models\/[a-z-]+\.glb$/i.test(entry.name)) return false;
        total += entry.originalSize;
        if (total > 12000000) throw Error("Oversize models");
        return true;
      },
    });
    const loader = new GLTFLoader();
    const roster = Object.entries(files)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 32);
    if (!roster.length) throw Error("No models");
    const figures = await Promise.all(
      roster.map(async ([name, buf]) => {
        const n = new DataView(buf.buffer, buf.byteOffset).getUint32(12, true);
        const json = JSON.parse(
          new TextDecoder().decode(buf.subarray(20, 20 + n)),
        );
        if (
          [...(json.images ?? []), ...(json.buffers ?? [])].some((x) => x.uri)
        )
          throw Error("External files");
        const model = (await loader.parseAsync(buf.slice().buffer, "")).scene;
        model.scale.setScalar(17.2);
        return camp || crypt ? { model, name } : miniature(model, name);
      }),
    );
    party.clear();
    if (camp || crypt) {
      const heroes = ["Bruiser", "Tinkerer", "Cragheart", "Spellweaver"];
      for (const c of rooms[locationId].cells) {
        if (crypt && c.unit && c.unit !== "Living-Bones") continue;
        const id = c.start
          ? heroes.shift()
          : c.unit
            ? (camp ? "Bandit-" : "") + c.unit
            : null;
        if (!id) continue;
        const f = figures.find((f) => f.name.endsWith("/" + id + ".glb"));
        if (!f) continue;
        const stand = miniature(clone(f.model), f.name);
        stand.userData.cell = c;
        stand.rotation.y = c.start ? 1.7 : -1.15;
        markElite(stand, c);
        party.add(stand);
      }
    } else {
      // Spread the two sides across the revealed rooms, even with a partial roster.
      const heroes = figures.filter((s) => s.userData.hero);
      const enemies = figures.filter((s) => !s.userData.hero);
      while (heroes.length || enemies.length) {
        if (heroes.length) party.add(heroes.shift());
        if (enemies.length) party.add(enemies.shift());
      }
    }
    document.querySelector("#bases").hidden = false;
    label.hidden = true;
    toggle.hidden = false;
    toggle.textContent = crypt
      ? "Other figures"
      : camp
        ? "Figures"
        : party.children.length + " figures";
    party.visible = true;
    sync();
  } catch (e) {
    label.firstChild.textContent = "Retry pack";
    console.warn(e.message);
  }
  upload.value = "";
};
// Wrapping controls can change the viewport even without a window resize.
new ResizeObserver(() => {
  if (
    canvas.clientWidth === stage.clientWidth &&
    canvas.clientHeight === stage.clientHeight
  )
    return;
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  camera.aspect = stage.clientWidth / Math.max(1, stage.clientHeight);
  camera.updateProjectionMatrix();
  draw();
}).observe(stage);
window.onresize = resize;
sync();
resize();

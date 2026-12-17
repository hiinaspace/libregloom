import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { unzipSync } from "fflate";
const rooms = JSON.parse(document.querySelector("#room").textContent);
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(36, 1, 1, 2800);
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
const stage = document.querySelector("main");
stage.append(renderer.domElement);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const controls = new OrbitControls(camera, renderer.domElement);
controls.minDistance = 12;
controls.maxDistance = 1600;
controls.maxPolarAngle = Math.PI * 0.56;
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function texture(s, light = false) {
  const n = light ? 512 : 64;
  const t = new T.DataTexture(bytes(s), n, n);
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
  for (const [key, data] of Object.entries(room.mesh)) {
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
    uniforms[key] = {
      tile: { value: maps.wad[key] },
      atlas: { value: baked },
      lit: { value: true },
      lamp: { value: key === "lamp" },
    };
    const mat = new T.ShaderMaterial({
      uniforms: uniforms[key],
      side: T.DoubleSide,
      vertexShader: `
      attribute vec2 bakeUV;
      varying vec2 st, lm;
      void main(){
        st=uv; lm=bakeUV;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      varying vec2 st,lm;
      uniform sampler2D tile,atlas;
      uniform bool lit,lamp;
      void main(){
        vec3 rgb=texture2D(tile,st).rgb;
        vec3 l=pow(texture2D(atlas,lm).rgb*2.25,vec3(.69));
        gl_FragColor=vec4(rgb*(lamp?vec3(1.25):lit?l:vec3(.85)),1.);
      }`,
    });
    group.add(new T.Mesh(geo, mat));
  }
  return { group, maps, uniforms };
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
function draw() {
  renderer.render(scene, camera);
}
controls.addEventListener("change", draw);
let view = "table",
  variant = "rgb",
  locationId = "tomb",
  light = true;
function pose() {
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
  camera.position.set(...eye);
  controls.target.set(...aim);
  controls.update();
}
function resize() {
  renderer.setSize(stage.clientWidth, stage.clientHeight);
  camera.aspect = stage.clientWidth / stage.clientHeight;
  camera.updateProjectionMatrix();
  pose();
  draw();
}
function sync() {
  if (!loaded.has(locationId))
    loaded.set(locationId, makeRoom(rooms[locationId]));
  if (current) scene.remove(current.group);
  current = loaded.get(locationId);
  scene.add(current.group);
  const { maps, uniforms } = current;
  for (const [key, u] of Object.entries(uniforms)) {
    u.tile.value = maps[variant][key] ?? maps.wad[key];
    u.lit.value = light;
  }
  for (const b of document.querySelectorAll("button")) {
    const id = b.id;
    b.setAttribute(
      "aria-pressed",
      (id === "cast" && party.visible) ||
        id === locationId ||
        id === variant ||
        id === view ||
        (id === "grid" && grid.visible) ||
        (id === "light" && light),
    );
  }
  draw();
}
for (const b of document.querySelectorAll("button")) {
  b.onclick = () => {
    const id = b.id;
    if (rooms[id]) locationId = id;
    else if (id === "cast") {
      party.visible = !party.visible;
    } else if (id === "rgb" || id === "wad") variant = id;
    else if (id === "grid") grid.visible = !grid.visible;
    else if (id === "light") light = !light;
    else {
      view = id;
      grid.visible = view === "table";
      pose();
    }
    sync();
  };
}
window.onkeydown = (e) => {
  if (!e.repeat && e.key.length === 1 && /^[a-z1-5]$/i.test(e.key))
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
const upload = document.querySelector("input");
const label = document.querySelector("label");
const toggle = document.querySelector("#cast");
upload.onchange = async () => {
  const file = upload.files[0];
  if (!file) return;
  try {
    if (file.size > 32000000) throw Error("Oversize ZIP");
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
      .slice(0, 16);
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
        model.position.y = 2.8;
        const stand = new T.Group();
        const foot = new T.Mesh(
          new T.CylinderGeometry(15, 16, 2.8, 24),
          new T.MeshStandardMaterial({
            color:
              /Bruiser|Wildfury|Hatchet|Tinkerer|Spellweaver|Cragheart|Silent-Knife/.test(
                name,
              )
                ? 0x246763
                : 0x4d4140,
          }),
        );
        foot.position.y = 1.45;
        stand.add(foot, model);
        return stand;
      }),
    );
    party.clear();
    figures.forEach((stand, i) => {
      const row = Math.floor(i / 4);
      stand.position.set(
        ((i % 4) - 1.5) * 48 + (row % 2 ? 24 : 0),
        0,
        (1 - row) * 24 * Math.sqrt(3),
      );
      party.add(stand);
    });
    label.hidden = true;
    toggle.hidden = false;
    toggle.textContent = figures.length + " figures";
    party.visible = true;
    sync();
  } catch (e) {
    label.firstChild.textContent = "Retry pack";
    console.warn(e.message);
  }
  upload.value = "";
};
window.onresize = resize;
resize();
sync();

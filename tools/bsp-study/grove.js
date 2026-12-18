// Small clusters of cutout leaves. The printed footprint and root cap stay
// on the table when we lift an entire crown, including its branches.
import * as T from "three";

function leafMap() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  let seed = 25;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < 260; i++) {
    const a = rand() * Math.PI * 2,
      r = rand() ** 0.65 * 29;
    const x = 32 + r * Math.cos(a),
      y = 32 + r * Math.sin(a);
    const shade = 35 + rand() * 50 + (64 - y) * 0.75;
    ctx.fillStyle = "hsl(0,0%," + shade * 0.68 + "%)";
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + rand() * 4, 1 + rand() * 2, a, 0, 7);
    ctx.fill();
  }
  const map = new T.CanvasTexture(canvas);
  map.magFilter = T.NearestFilter;
  return map;
}
let map;
export function grove(c, base, upper) {
  let seed = 1 + Math.floor(Math.abs(c.z * 23 + c.x * 71));
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  const crown = !!c.crown;
  const pos = [],
    uv = [],
    rgb = [];
  function spray(x, y, z, r, n, bush) {
    for (let i = 0; i < n; i++) {
      const a = i * 2.4,
        u = Math.cos(a),
        v = Math.sin(a),
        d = r * rand() * 0.77;
      const px = x + u * d,
        py = y + r * (1 - d / r) * (0.2 + rand() * 0.65),
        pz = z + v * d;
      const w = r * (0.43 + rand() * 0.27),
        h = w * (0.48 + rand() * 0.5);
      const tone = new T.Color().setHSL(
        (bush ? 0.226 : 0.139) + rand() * 0.065,
        0.65 + rand() * 0.33,
        0.29 + rand() * 0.22 + ((py - y) / r) * 0.12,
      );
      const pitch = rand() * 1.15;
      for (const [du, dv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [1, 1],
        [-1, 1],
        [-1, -1],
      ]) {
        const s = h * dv * Math.cos(pitch);
        pos.push(
          px + du * w * v - s * u,
          py + dv * h * Math.sin(pitch),
          pz - du * w * u - s * v,
        );
        uv.push((du + 1) / 2, (dv + 1) / 2);
        const f = (dv < 0 ? 0.13 : 0.52) * (crown ? 1 : 0.72);
        rgb.push(tone.r * f, tone.g * f, tone.b * f);
      }
    }
  }
  if (crown) {
    const r = c.crown > 56 ? 24 : 16;
    for (let i = 0; i < 4; i++) {
      const a = i * 2.1 + (seed % 5);
      spray(
        c.x + (i ? Math.cos(a) * r * 0.67 : 0),
        c.crown + (i ? -6 : 7),
        c.z + (i ? Math.sin(a) * r * 0.67 : 0),
        r * (i ? 0.74 : 1),
        21,
        false,
      );
    }
  } else if (c.kind === "tree") {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      spray(
        c.x + 14 * Math.cos(a),
        3,
        c.z + 14 * Math.sin(a),
        6 + rand() * 4,
        8,
        true,
      );
    }
  } else if (c.kind === "bush") spray(c.x, 7, c.z, 17, 34, true);
  else if (c.meadow)
    for (const [x, z] of c.meadow) {
      for (let j = 0; j < 10; j++)
        spray(
          x + rand() * 39 - 19,
          3,
          z + rand() * 37 - 18,
          5 + rand() * 11,
          7,
          j % 2,
        );
    }
  else return;
  const geo = new T.BufferGeometry();
  for (const [name, data, size] of [
    ["position", pos, 3],
    ["uv", uv, 2],
    ["color", rgb, 3],
  ])
    geo.setAttribute(name, new T.Float32BufferAttribute(data, size));
  map ??= leafMap();
  const mesh = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      map,
      side: T.DoubleSide,
      alphaTest: 0.39,
      vertexColors: true,
    }),
  );
  const fade = mesh.material.clone();
  fade.transparent = true;
  fade.opacity = 0.19;
  fade.depthWrite = false;
  mesh.userData = { solid: mesh.material, fade };
  (crown ? upper : base).add(mesh);
}

export function mist(c, gate) {
  const group = new T.Group();
  gate.add(group);
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `varying vec2 p; void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 p; void main(){float f=length(p)+.09*sin(7.*p.x+4.*p.y)+.06*cos(11.*p.y-6.*p.x);
      gl_FragColor=vec4(.79,.88,.95,.48*(1.-smoothstep(.09,.95,f)));}`,
  });
  for (let i = 0; i < 8; i++) {
    const m = new T.Mesh(new T.PlaneGeometry(44, 34), mat);
    m.position.set(
      c.x + 11 * Math.sin(i * 2),
      13 + i * 2,
      c.z + 7 * Math.cos(i * 3),
    );
    m.rotation.y = i * 2.4;
    m.rotation.x = -0.55;
    group.add(m);
  }
  return (t) => {
    group.visible = t < 1;
    group.scale.y = 1 - t;
  };
}

// Axis-aligned footprint of the physical slab, excluding overhanging leaves.
export function dimensions(cells, seen, border, pitch = 32) {
  const points = cells
    .filter((c) => seen.has(c.room))
    .flatMap((c) =>
      c.north != null ? [[c.x, -c.z]] : border ? (c.perimeter ?? []) : [],
    );
  const span = (i, d) => {
    const values = points.map((p) => p[i]);
    return Math.round(
      ((Math.max(...values) - Math.min(...values) + d) * pitch) / 480,
    );
  };
  return (
    span(0, 48) +
    " × " +
    span(1, 96 / Math.sqrt(3)) +
    " cm base · " +
    pitch +
    " mm pitch"
  );
}

import * as T from "three";

// Source windows are hand registered to the boots. Uneven gutters and
// broad shoulders mean equal fifths would cut off parts of adjacent poses.
const sheets = {
  Cultist: {
    height: 42,
    top: 10,
    bottom: 714,
    anchors: [238, 660, 1057, 1496, 1938],
    edges: [0, 453, 880, 1270, 1700, 2172],
  },
  Earth: {
    height: 38,
    top: 125,
    bottom: 588,
    anchors: [226, 670, 1064, 1512, 1942],
    edges: [0, 467, 910, 1255, 1692, 2172],
  },
  Night: {
    height: 52,
    top: 0,
    bottom: 720,
    anchors: [222, 652, 1064, 1504, 1954],
    edges: [0, 455, 876, 1268, 1701, 2172],
  },
  Frost: {
    height: 55,
    top: 0,
    bottom: 705,
    anchors: [215, 650, 1072, 1512, 1957],
    edges: [0, 445, 883, 1260, 1715, 2172],
  },
};
const turn = Math.PI / 4;

export async function loadTurnaround(image) {
  await image.decode();
  const { height, top, bottom, anchors, edges } = sheets[image.dataset.unit];
  const width =
    Math.max(
      ...anchors.map((x, i) => Math.max(x - edges[i], edges[i + 1] - x)),
    ) * 2;
  const geometry = new T.PlaneGeometry(
    (height * width) / (bottom - top),
    height,
  ).translate(0, height / 2, 0);
  const materials = anchors.map((x, i) => {
    const canvas = document.createElement("canvas");
    canvas.height = 140;
    const scale = canvas.height / (bottom - top);
    canvas.width = Math.round(width * scale);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    const w = edges[i + 1] - edges[i];
    ctx.drawImage(
      image,
      edges[i],
      top,
      w,
      bottom - top,
      canvas.width / 2 + (edges[i] - x) * scale,
      0,
      w * scale,
      canvas.height,
    );
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.magFilter = T.NearestFilter;
    tex.minFilter = T.LinearMipmapLinearFilter;
    return new T.MeshBasicMaterial({
      map: tex,
      alphaTest: 0.47,
      side: T.DoubleSide,
    });
  });
  return { geometry, materials };
}

export function cutout({ geometry, materials }) {
  const root = new T.Group();
  const card = new T.Mesh(geometry, materials[0]);
  root.add(card);
  let last, heading;
  root.userData.face = (stand, camera, flat) => {
    const dx = camera.position.x - stand.position.x;
    const dz = camera.position.z - stand.position.z;
    const yaw = Math.atan2(dx, dz) - stand.rotation.y;
    const delta = Math.atan2(Math.sin(-yaw), Math.cos(-yaw));
    // A small angular dead band prevents flicker on sector boundaries.
    const change = delta - last * turn;
    if (
      last === undefined ||
      heading !== stand.rotation.y ||
      Math.abs(Math.atan2(Math.sin(change), Math.cos(change))) > turn * 0.56
    )
      last = Math.round(delta / turn);
    heading = stand.rotation.y;
    const slot = flat ? (Math.cos(yaw) < 0 ? 4 : 0) : last;
    card.material = materials[Math.abs(slot)];
    card.scale.x = slot < 0 ? -1 : 1;
    // Tilt partway toward high cameras so overhead figures stay legible.
    // Rotation is around the feet. The brass ring remains on the floor.
    const pitch = Math.atan2(
      camera.position.y - stand.position.y,
      Math.hypot(dx, dz),
    );
    card.rotation.set(flat ? 0 : -pitch * 0.53, flat ? 0 : yaw, 0, "YXZ");
    return (slot + 8) % 8;
  };
  return root;
}

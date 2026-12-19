import * as T from "three";

// Five right-facing views. Pivot on the boots, not the dagger or cloak.
const centres = [238, 660, 1057, 1496, 1938];
const turn = Math.PI / 4;
const geometry = new T.PlaneGeometry(24, 42).translate(0, 21, 0);

export function loadTurnaround(url, ready) {
  const image = new Image();
  const materials = [];
  image.onload = () => {
    for (const x of centres) {
      const canvas = document.createElement("canvas");
      canvas.width = 80;
      canvas.height = 140;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, x - 200, 10, 400, 704, 0, 0, 80, 140);
      const tex = new T.CanvasTexture(canvas);
      tex.colorSpace = T.SRGBColorSpace;
      tex.magFilter = T.NearestFilter;
      tex.minFilter = T.LinearMipmapLinearFilter;
      materials.push(
        new T.MeshBasicMaterial({
          map: tex,
          alphaTest: 0.47,
          side: T.DoubleSide,
        }),
      );
    }
    ready();
  };
  image.src = url;
  return materials;
}

export function cutout(materials) {
  const root = new T.Group();
  const card = new T.Mesh(geometry, materials[0]);
  root.add(card);
  let last;
  root.userData.face = (stand, camera, flat) => {
    const dx = camera.position.x - stand.position.x;
    const dz = camera.position.z - stand.position.z;
    const yaw = Math.atan2(dx, dz) - stand.rotation.y;
    const delta = Math.atan2(Math.sin(-yaw), Math.cos(-yaw));
    // A small angular dead band prevents flicker on sector boundaries.
    const change = delta - last * turn;
    if (
      last === undefined ||
      Math.abs(Math.atan2(Math.sin(change), Math.cos(change))) > turn * 0.56
    )
      last = Math.round(delta / turn);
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

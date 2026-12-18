// A stand-in table backdrop: a small hex board with a figure per character and a floating name label.
// Not the real PlayScene (that needs a loaded scenario); it only shows how an overlay or hand-off sits
// on a 3D table, and that assignments can show up on the figures.
import * as THREE from 'three';
import { HEROES } from './sim';

export interface Standee { id: string; name: string; color: string; player: string | null; away?: boolean }

export function mountTable(host: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  host.appendChild(renderer.domElement);
  renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#080b10');
  scene.fog = new THREE.Fog('#080b10', 14, 30);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  scene.add(new THREE.HemisphereLight('#aab8d0', '#1a1410', 1.1));
  const key = new THREE.DirectionalLight('#ffe2a8', 1.6); key.position.set(4, 9, 5); scene.add(key);
  const slab = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.4, 0.5, 64), new THREE.MeshStandardMaterial({ color: '#10141c', roughness: 0.9 }));
  slab.position.y = -0.55; scene.add(slab);
  // hexes
  const R = 0.62; const hexGeo = new THREE.CylinderGeometry(R, R, 0.14, 6);
  const walls = new Set(['2,-1', '-1,2', '3,0', '-3,1', '0,-3', '1,3']);
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    if (Math.abs(q + r) > 4) continue;
    const x = R * 1.74 * (q + r / 2), z = R * 1.5 * r;
    const wall = walls.has(`${q},${r}`);
    const m = new THREE.Mesh(hexGeo, new THREE.MeshStandardMaterial({ color: wall ? '#2d3340' : (q + r + 8) % 2 ? '#1c222d' : '#202734', roughness: 0.85 }));
    m.position.set(x, wall ? 0.12 : 0, z); m.scale.y = wall ? 3 : 1; m.rotation.y = Math.PI / 6; scene.add(m);
  }
  const hex = (q: number, r: number) => new THREE.Vector3(R * 1.74 * (q + r / 2), 0.07, R * 1.5 * r);
  // monsters
  for (const [q, r] of [[1, -2], [2, -2], [-2, -1]] as const) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.7, 12), new THREE.MeshStandardMaterial({ color: '#8c2838', roughness: 0.6 }));
    c.position.copy(hex(q, r)).add(new THREE.Vector3(0, 0.42, 0)); scene.add(c);
  }
  // heroes
  const spots = [[-3, 2], [0, 2], [-2, 0], [1, 0]] as const;
  const figs = new Map<string, { body: THREE.Mesh; label: THREE.Sprite; key: string }>();
  HEROES.forEach((h, i) => {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.8, 16), new THREE.MeshStandardMaterial({ color: h.color, roughness: 0.5 }));
    body.position.copy(hex(spots[i][0], spots[i][1])).add(new THREE.Vector3(0, 0.47, 0));
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, opacity: 0 }));
    label.position.copy(body.position).add(new THREE.Vector3(0, 0.95, 0)); label.scale.set(2.2, 0.55, 1);
    scene.add(body, label); figs.set(h.id, { body, label, key: '' });
  });
  function labelTexture(s: Standee) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(10,14,20,0.88)'; g.strokeStyle = s.player ? '#c9a24d' : '#4a5568'; g.lineWidth = 3;
    g.beginPath(); g.roundRect(6, 6, 500, 116, 14); g.fill(); g.stroke();
    g.textAlign = 'center'; g.fillStyle = '#eef1f6'; g.font = '600 38px Cinzel, Georgia, serif'; g.fillText(s.name, 256, 56);
    g.font = '500 30px Roboto, sans-serif'; g.fillStyle = s.player ? (s.away ? '#9aa4b4' : '#d8b45c') : '#6c7687';
    g.fillText(s.player ? s.player + (s.away ? '  (away)' : '') : 'unassigned', 256, 98);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  function setStandees(list: Standee[]) {
    for (const s of list) {
      const f = figs.get(s.id); if (!f) continue;
      const k = `${s.player}|${s.away}`; if (k === f.key) continue; f.key = k;
      (f.label.material as THREE.SpriteMaterial).map?.dispose(); f.label.material.dispose();
      f.label.material = new THREE.SpriteMaterial({ map: labelTexture(s), transparent: true, depthTest: false });
      (f.body.material as THREE.MeshStandardMaterial).opacity = 1;
      (f.body.material as THREE.MeshStandardMaterial).emissive.set(s.player ? '#000000' : '#000000');
    }
  }
  let w = 0, h = 0, t0 = performance.now(), raf = 0;
  /** Camera framing; `shiftX` moves the board's centre right so a left panel does not cover it. */
  let shiftX = 0;
  function frame() {
    const rect = host.getBoundingClientRect();
    if (rect.width !== w || rect.height !== h) { w = rect.width; h = rect.height; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    const t = (performance.now() - t0) / 1000, a = 0.55 + Math.sin(t * 0.07) * 0.12;
    camera.position.set(Math.sin(a) * 4, 8.4, 9.6); camera.lookAt(0, 0, 0.3);
    camera.setViewOffset(w, h, -shiftX * w, 0, w, h);
    renderer.render(scene, camera); raf = requestAnimationFrame(frame);
  }
  frame();
  return { setStandees, shift(v: number) { shiftX = v; }, dispose() { cancelAnimationFrame(raf); renderer.dispose(); renderer.domElement.remove(); } };
}

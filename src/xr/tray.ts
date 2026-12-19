import * as T from 'three';

const cards = [
  ['14', 'Ember', 'Strike 3', 'Step 2', '#b14f39'],
  ['28', 'Tide', 'Pull 2', 'Flow 4', '#286876'],
  ['53', 'Briar', 'Root 1', 'Heal 3', '#52683d'],
  ['76', 'Dusk', 'Guard 2', 'Leap 3', '#624d73'],
];

export function tray(action: (id: string) => void) {
  const root = new T.Group(),
    hand = new T.Group();
  root.add(hand);
  const selected: number[] = [];
  const labels = new Map<string, () => void>();
  let mode = 'Cut',
    scene = 'Crypt',
    status = 'Select two cards',
    fan = false;
  function panel(
    parent: T.Group,
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    paint: (c: CanvasRenderingContext2D) => void,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(5000 * w);
    canvas.height = Math.round(5000 * h);
    const c = canvas.getContext('2d')!,
      tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    const obj = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tex, toneMapped: false }));
    obj.position.set(x, y, 0);
    obj.name = id;
    parent.add(obj);
    labels.set(id, () => {
      c.save();
      c.translate(canvas.width / 2, canvas.height / 2);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      paint(c);
      c.restore();
      tex.needsUpdate = true;
    });
    return obj;
  }
  function back(c: CanvasRenderingContext2D, bg: string, line = '#bb9764') {
    const { width: w, height: h } = c.canvas;
    c.fillStyle = bg;
    c.fillRect(-w / 2, -h / 2, w, h);
    c.strokeStyle = line;
    c.lineWidth = 6;
    c.strokeRect(5 - w / 2, 5 - h / 2, w - 10, h - 10);
  }
  function text(c: CanvasRenderingContext2D, t: string, y: number, size: number, color = '#f8eacf') {
    c.fillStyle = color;
    c.font = 'bold ' + size + 'px Georgia';
    c.fillText(t, 0, y, c.canvas.width - 24);
  }
  const pieces = cards.map(([n, name, a, b, color], i) =>
    panel(hand, 'card' + i, (i - 1.5) * 0.077, 0, 0.071, 0.104, (c) => {
      back(c, '#182124', selected.includes(i) ? '#fff2a1' : '#b79768');
      c.fillStyle = color;
      c.fillRect(-162, -244, 324, 180);
      text(c, n, -186, 80);
      text(c, name, -104, 52);
      text(c, a, 26, 49);
      text(c, '◆', 93, 36, '#deaf68');
      text(c, b, 171, 49);
    }),
  );
  const keys = ['Walls', 'Scene', 'Rooms', 'Fan', 'Place', 'Reset', 'Exit'];
  keys.forEach((id, i) =>
    panel(root, id, (i - 3) * 0.071, 0.08, 0.067, 0.04, (c) => {
      back(c, '#1b3032', '#748f88');
      text(c, id === 'Walls' ? mode : id === 'Scene' ? scene : id, 0, 47);
    }),
  );
  for (const i of [0, 1])
    panel(root, 'slot' + i, (i ? 1 : -1) * 0.201, 0, 0.078, 0.104, (c) => {
      const card = cards[selected[i]];
      back(c, card ? card[4] : '#162124');
      text(c, card ? card[0] : i ? 'II' : 'I', -45, 84);
      text(c, card ? card[1] : 'Empty', 49, 51);
    });
  panel(root, 'info', 0, -0.075, 0.48, 0.034, (c) => {
    back(c, '#142124', '#425655');
    text(c, status, 0, 46);
  });
  function paint() {
    labels.forEach((draw) => draw());
  }
  function note(t: string) {
    if (t !== status) {
      status = t;
      labels.get('info')!();
    }
  }
  function attach(wrist?: T.Object3D) {
    (wrist ?? root).add(hand);
    hand.position.set(0, wrist ? 0.095 : 0, wrist ? -0.09 : 0);
    hand.rotation.set(wrist ? -0.7 : 0, 0, 0);
    pieces.forEach((p, i) => {
      const k = i - 1.5;
      p.position.set(k * (wrist ? 0.045 : 0.077), wrist ? -0.009 * k * k : 0, wrist ? i * 0.002 : 0);
      p.rotation.z = wrist ? -0.19 * k : 0;
    });
  }
  function press(id: string, wrist?: T.Object3D) {
    if (id === 'Fan') {
      fan = !fan && !!wrist;
      attach(fan ? wrist : undefined);
      note(fan ? 'Off-hand · Fan returns cards to tray' : wrist ? 'Tray' : 'Fan needs a second controller');
    } else if (id.startsWith('card') || id.startsWith('slot')) {
      const i = id.startsWith('card') ? Number(id.slice(4)) : selected[Number(id.slice(4))];
      if (i === undefined) return;
      if (selected.includes(i)) selected.splice(selected.indexOf(i), 1);
      else if (selected.length < 2) selected.push(i);
      note(selected.length === 2 ? 'Pair ready · Select a slot to clear' : 'Select two cards');
    } else if (id !== 'info') action(id);
    paint();
  }
  paint();
  return {
    root,
    hand,
    press,
    note,
    selected,
    reset() {
      fan = false;
      attach();
      selected.length = 0;
      paint();
    },
    update(m: string, s: string) {
      mode = m;
      scene = s;
      paint();
    },
  };
}

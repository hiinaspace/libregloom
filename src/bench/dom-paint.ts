// A small, dependency-free picture of a page's panels: walks the DOM and paints background boxes, straight gradients,
// borders, text, icons (inline SVG shapes) and images onto a 2D canvas. It is not a browser screenshot (no shadows, round
// gradients, pseudo-elements or fonts that failed to load), but it is enough to show where a panel was and what it said when a redline was drawn on top of it.
const rgba = (css: string) => {
  const m = css.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return { r, g, b, a: Number.isFinite(a) ? a : 1 };
};

/** A straight gradient as a fill for the box, or null for anything this does not read. */
function gradient(ctx: CanvasRenderingContext2D, css: string, x: number, y: number, w: number, h: number): CanvasGradient | null {
  const m = css.match(/^linear-gradient\((?:(-?[\d.]+)deg, |to (right|left|top|bottom), )?((?:[^()]|\([^()]*\))*)\)/);
  if (!m) return null;
  const angle = ((m[1] !== undefined ? Number(m[1]) : { right: 90, left: 270, top: 0, bottom: 180 }[m[2] ?? 'bottom'] ?? 180) * Math.PI) / 180;
  const half = (Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle))) / 2, cx = x + w / 2, cy = y + h / 2;
  const stops = m[3].split(/, (?![^(]*\))/).map(t => t.match(/^(rgba?\([^)]*\))(?: (-?[\d.]+)(%|px))?$/));
  if (stops.length < 2 || stops.some(t => !t)) return null;
  const g = ctx.createLinearGradient(cx - Math.sin(angle) * half, cy + Math.cos(angle) * half, cx + Math.sin(angle) * half, cy - Math.cos(angle) * half);
  let last = 0;
  stops.forEach((t, i) => {
    const at = t![2] === undefined ? i / (stops.length - 1) : Number(t![2]) / (t![3] === 'px' ? 2 * half || 1 : 100);
    last = Math.min(1, Math.max(last, at)); g.addColorStop(last, t![1]);
  });
  return g;
}

/** The outline of an SVG shape in its own coordinates. */
function outline(el: SVGElement): Path2D | null {
  const n = (name: string) => { const v = (el as unknown as Record<string, { baseVal?: { value?: number } }>)[name]?.baseVal?.value; return typeof v === 'number' ? v : 0; };
  const p = new Path2D();
  switch (el.tagName) {
    case 'path': return new Path2D(el.getAttribute('d') ?? '');
    case 'rect': p.roundRect(n('x'), n('y'), n('width'), n('height'), n('rx') || n('ry')); return p;
    case 'circle': p.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2); return p;
    case 'ellipse': p.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2); return p;
    case 'line': p.moveTo(n('x1'), n('y1')); p.lineTo(n('x2'), n('y2')); return p;
    case 'polygon': case 'polyline': {
      const at = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < at.length; i += 2) p[i ? 'lineTo' : 'moveTo'](at[i], at[i + 1]);
      if (el.tagName === 'polygon') p.closePath();
      return p;
    }
    default: return null;
  }
}
/** SVG parts that are used by others and not drawn where they stand. */
const NOT_DRAWN = new Set(['defs', 'clipPath', 'mask', 'symbol', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'title', 'desc', 'marker']);
/** An image from elsewhere would lock the canvas, and the whole picture with it. */
const ownImage = (img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && (/^(data|blob):/.test(img.currentSrc) || new URL(img.currentSrc, location.href).origin === location.origin);

export interface PaintOptions {
  /** Elements to leave out (the redline layer itself, an iframe painted separately). */
  skip?: (el: Element) => boolean;
  /** Elements whose own background is not painted (the page body, when something is drawn underneath it). */
  noBackground?: (el: Element) => boolean;
  /** Where the document's top-left sits on the canvas, in CSS pixels. */
  offset?: { x: number; y: number };
  /** The most characters to draw (a guard against enormous pages). */
  budget?: number;
}

export function paintDom(ctx: CanvasRenderingContext2D, root: Element, options: PaintOptions = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const { x: ox, y: oy } = options.offset ?? { x: 0, y: 0 };
  let budget = options.budget ?? 20000;

  const text = (node: Text, cs: CSSStyleDeclaration) => {
    const value = node.data;
    if (!value.trim()) return;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.fillStyle = cs.color;
    ctx.textBaseline = 'middle';
    const upper = cs.textTransform === 'uppercase';
    const range = doc.createRange();
    let run: { x: number; top: number; mid: number; chars: string } | null = null;
    const flush = () => { if (run) ctx.fillText(upper ? run.chars.toUpperCase() : run.chars, run.x + ox, run.mid + oy); run = null; };
    for (let i = 0; i < value.length && budget > 0; i++) {
      const ch = value[i];
      range.setStart(node, i); range.setEnd(node, i + 1);
      const rect = range.getClientRects()[0];
      if (!rect || rect.width === 0) continue;
      budget--;
      if (run && Math.abs(rect.top - run.top) > 3) flush();
      if (!run) run = { x: rect.left, top: rect.top, mid: rect.top + rect.height / 2, chars: '' };
      run.chars += ch;
    }
    flush();
  };

  const shape = (el: SVGGraphicsElement, cs: CSSStyleDeclaration) => {
    const path = outline(el), m = el.getScreenCTM();
    if (!path || !m) return;
    /** A colour as it is, a gradient by its middle stop. */
    const paint = (value: string) => {
      const ref = value.match(/^url\("?#([^")]+)/);
      if (!ref) return value === 'none' ? null : value;
      const stops = doc.getElementById(ref[1])?.querySelectorAll('stop');
      return stops?.length ? win.getComputedStyle(stops[stops.length >> 1]).stopColor : null;
    };
    const fill = paint(cs.fill), stroke = paint(cs.stroke), all = ctx.globalAlpha;
    ctx.save(); ctx.transform(m.a, m.b, m.c, m.d, m.e + ox, m.f + oy);
    if (fill) { ctx.globalAlpha = all * Number(cs.fillOpacity); ctx.fillStyle = fill; ctx.fill(path, cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'); }
    const width = parseFloat(cs.strokeWidth) || 0;
    if (stroke && width > 0) {
      ctx.globalAlpha = all * Number(cs.strokeOpacity); ctx.strokeStyle = stroke; ctx.lineWidth = width;
      ctx.lineCap = cs.strokeLinecap as CanvasLineCap; ctx.lineJoin = cs.strokeLinejoin as CanvasLineJoin;
      // A line that keeps its width however its drawing is stretched (the ticks of a hit point bar) is drawn on the page's own scale.
      if (cs.getPropertyValue('vector-effect') === 'non-scaling-stroke') { ctx.restore(); ctx.save(); ctx.globalAlpha = all * Number(cs.strokeOpacity); ctx.strokeStyle = stroke; ctx.lineWidth = width; const p = new Path2D(); p.addPath(path, new DOMMatrix([m.a, m.b, m.c, m.d, m.e + ox, m.f + oy])); ctx.stroke(p); }
      else ctx.stroke(path);
    }
    ctx.restore();
  };

  const walk = (el: Element, alpha: number) => {
    if (options.skip?.(el)) return;
    if (el instanceof SVGElement && NOT_DRAWN.has(el.tagName)) return;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || (el as HTMLElement).hidden) return;
    const own = Number(cs.opacity);
    if (own === 0) return;
    alpha *= Number.isFinite(own) ? own : 1;
    const r = el.getBoundingClientRect();
    const x = r.left + ox, y = r.top + oy;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (r.width > 0 && r.height > 0) {
      const radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
      const bg = rgba(cs.backgroundColor);
      if (bg && bg.a > 0 && el !== doc.documentElement && !options.noBackground?.(el)) {
        ctx.fillStyle = cs.backgroundColor;
        ctx.beginPath(); ctx.roundRect(x, y, r.width, r.height, radius); ctx.fill();
      }
      if (cs.backgroundImage !== 'none' && !options.noBackground?.(el)) {
        const g = gradient(ctx, cs.backgroundImage, x, y, r.width, r.height);
        if (g) { ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x, y, r.width, r.height, radius); ctx.fill(); }
      }
      const bw = parseFloat(cs.borderTopWidth) || 0;
      const bc = rgba(cs.borderTopColor);
      if (bw > 0 && cs.borderTopStyle !== 'none' && bc && bc.a > 0) {
        ctx.strokeStyle = cs.borderTopColor; ctx.lineWidth = bw;
        ctx.beginPath(); ctx.roundRect(x + bw / 2, y + bw / 2, r.width - bw, r.height - bw, radius); ctx.stroke();
      }
      if (cs.overflow !== 'visible' && el !== doc.body && el !== doc.documentElement) { ctx.beginPath(); ctx.rect(x, y, r.width, r.height); ctx.clip(); }
    }
    if (el instanceof SVGGraphicsElement && !(el instanceof SVGSVGElement)) { ctx.save(); shape(el, cs); ctx.restore(); }
    if (el instanceof HTMLImageElement) {
      if (r.width > 0 && r.height > 0 && ownImage(el)) {
        const fit = cs.objectFit === 'contain' ? Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight) : cs.objectFit === 'cover' ? Math.max(r.width / el.naturalWidth, r.height / el.naturalHeight) : 0;
        const w = fit ? el.naturalWidth * fit : r.width, h = fit ? el.naturalHeight * fit : r.height;
        ctx.beginPath(); ctx.rect(x, y, r.width, r.height); ctx.clip();
        ctx.drawImage(el, x + (r.width - w) / 2, y + (r.height - h) / 2, w, h);
      }
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const value = el.value || el.placeholder;
      if (value && r.width > 0) {
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        ctx.fillStyle = el.value ? cs.color : 'rgba(150,160,175,.8)';
        ctx.textBaseline = 'middle';
        ctx.fillText(value, x + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0), y + r.height / 2);
      }
    } else if (el instanceof HTMLSelectElement) {
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fillStyle = cs.color; ctx.textBaseline = 'middle';
      ctx.fillText(el.selectedOptions[0]?.text ?? '', x + (parseFloat(cs.paddingLeft) || 0) + 2, y + r.height / 2);
    } else {
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) text(child as Text, cs);
        else if (child.nodeType === Node.ELEMENT_NODE) walk(child as Element, alpha);
      }
    }
    ctx.restore();
  };
  walk(root, 1);
}

// Vue de dessus du circuit + voitures avec étiquette du nom.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

export class TrackView {
  constructor(svg) {
    this.svg = svg; this.cars = new Map(); this.outline = []; this.focus = [];
    new ResizeObserver(() => this.layout()).observe(svg);
  }

  setup(store) {
    this.store = store; this.focus = store.focus; this.svg.innerHTML = ''; this.cars.clear();
    this.gTrack = el('g', {}, this.svg); this.gCars = el('g', {}, this.svg); this.gFocus = el('g', {}, this.svg);
    this.outline = store.outline; this.outlineVer = store.outlineVer;
    this.layout();
  }

  /** Calcule l'échelle à partir du tracé (ou des positions déjà chargées). */
  layout() {
    if (!this.store) return;
    const r = (this.store.rotation || 0) * Math.PI / 180, cr = Math.cos(r), sr = Math.sin(r);
    this.rot = p => ({ x: p.x * cr - p.y * sr, y: p.x * sr + p.y * cr });
    let pts = this.outline;
    if (!pts.length) { pts = []; for (const s of this.store.loc.values()) for (let i = 0; i < s.length; i += 20) pts.push(s.v[i]); }
    if (!pts.length) return;
    const W = this.svg.clientWidth || 800, H = this.svg.clientHeight || 600, pad = 50;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    pts = pts.map(this.rot);
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const k = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * pad) / (y1 - y0 || 1));
    const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
    this.proj = q => { const p = this.rot(q); return [ox + (p.x - x0) * k, H - (oy + (p.y - y0) * k)]; };   // y vers le haut
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.drawOutline(this.outline.length > 0);
  }

  drawOutline(real) {
    this.gTrack.innerHTML = '';
    if (!real || !this.outline.length) return;
    const d = this.outline.map((p, i) => (i ? 'L' : 'M') + this.proj(p).map(v => v.toFixed(1)).join(',')).join('') + 'Z';
    el('path', { d, class: 'track-outline' }, this.gTrack);
    el('path', { d, class: 'track-inner' }, this.gTrack);
    // ligne de départ (premier point du tracé, perpendiculaire à la trajectoire)
    const [ax, ay] = this.proj(this.outline[0]), [bx, by] = this.proj(this.outline[Math.min(3, this.outline.length - 1)]);
    const L = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / L * 10, ny = (bx - ax) / L * 10;
    el('line', { x1: ax - nx, y1: ay - ny, x2: ax + nx, y2: ay + ny, class: 'start-line' }, this.gTrack);
  }

  car(code) {
    let c = this.cars.get(code);
    if (c) return c;
    const d = this.store.driver(code);
    const focus = this.focus.includes(code);
    const g = el('g', { class: 'car' + (focus ? ' focus' : '') }, focus ? this.gFocus : this.gCars);
    const r = focus ? 9 : 6.5;
    el('circle', { r, fill: d.color }, g);
    const tag = el('g', { class: 'tag' }, g);
    const rect = el('rect', { height: focus ? 18 : 15, y: focus ? -9 : -7.5 }, tag);
    const txt = el('text', { x: 4, y: 0.5 }, tag);
    txt.textContent = d.code;
    const bar = el('rect', { width: 3, height: focus ? 18 : 15, y: focus ? -9 : -7.5, fill: d.color }, tag);
    c = { g, tag, rect, txt, bar, r, w: 0 };
    this.cars.set(code, c);
    requestAnimationFrame(() => { c.w = txt.getBBox().width + 9; rect.setAttribute('width', c.w); });
    return c;
  }

  render(t) {
    if (!this.proj) { this.layout(); if (!this.proj) return; }
    if (this.store.outlineVer !== this.outlineVer) { this.outline = this.store.outline; this.outlineVer = this.store.outlineVer; this.layout(); }
    if (!this.outline.length && !this._laidOutFromLoc) { this.layout(); this._laidOutFromLoc = true; }
    const placed = [];
    const entries = [...this.store.loc].sort((a, b) => this.focus.includes(b[0]) - this.focus.includes(a[0]));
    for (const [code, s] of entries) {
      const p = s.lerp(t, ['x', 'y'], this.store.maxGap || 3000);
      const c = this.car(code);
      if (!p) { c.g.style.display = 'none'; continue; }
      c.g.style.display = '';
      const [x, y] = this.proj(p);
      c.g.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      // étiquettes : à droite par défaut, décalées si chevauchement
      let dy = 0;
      for (const q of placed) if (Math.abs(q.x - x) < 46 && Math.abs(q.y + q.dy - (y + dy)) < 15) dy += 15;
      placed.push({ x, y, dy });
      c.tag.setAttribute('transform', `translate(${c.r + 4},${dy})`);
    }
  }
}

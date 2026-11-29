// Classement (colonne du milieu) : position, pilote, tour en cours / total, écarts, pneu.
const TYRE = { SOFT: ['S', 'var(--soft)'], MEDIUM: ['M', 'var(--medium)'], HARD: ['H', 'var(--hard)'],
  INTERMEDIATE: ['I', 'var(--inter)'], WET: ['W', 'var(--wet)'] };
const gap = g => g == null || g === '' || (typeof g === 'number' && g < 0) ? '' : typeof g === 'string' ? g : `+${g.toFixed(g >= 100 ? 1 : 3)}`;

export class Tower {
  constructor(root) { this.root = root; this.rows = new Map(); }

  setup(store) {
    this.store = store; this.rows.clear();
    this.root.innerHTML = `<div class="tw-head"><span>Classement</span><span class="tw-laps">Tour – / –</span></div>
      <div class="tw-cols"><span>Pos</span><span>Pilote</span><span>Tour</span><span>Écart 1er</span><span>Devant</span><span>Pneu</span></div>
      <div class="tw-body"></div>`;
    this.body = this.root.querySelector('.tw-body'); this.laps = this.root.querySelector('.tw-laps');
  }

  row(code) {
    let r = this.rows.get(code);
    if (r) return r;
    const d = this.store.driver(code), el = document.createElement('div');
    el.className = 'tw-row' + (this.store.focus.includes(code) ? ' focus' : '');
    el.innerHTML = `<span class="p"></span><span class="n"><i style="background:${d.color}"></i>${d.code}</span>
      <span class="l"></span><span class="g"></span><span class="a"></span><span class="t"><b></b><small></small></span>`;
    const q = s => el.querySelector(s);
    r = { el, p: q('.p'), l: q('.l'), g: q('.g'), a: q('.a'), tb: q('.t b'), ts: q('.t small') };
    this.rows.set(code, r);
    return r;
  }

  render(t) {
    const st = this.store; if (!st) return;
    const order = st.order(t), total = st.totalLaps || '–';
    if (!order.length) for (const code of st.loc.keys()) order.push({ code, pos: null });
    const leadLap = order[0] ? st.lapAt(order[0].code, t)?.lap : null;
    this.laps.textContent = `Tour ${leadLap ?? '–'} / ${total}`;
    order.forEach(({ code, pos }, i) => {
      const r = this.row(code), info = st.lapAt(code, t), g = st.gap.get(code)?.at(t);
      set(r.p, pos ?? '–');
      set(r.l, info ? `${info.lap}/${total}` : '–');
      set(r.g, pos === 1 ? 'Leader' : gap(g?.leader));
      set(r.a, pos === 1 ? '' : gap(g?.ahead));
      const [c, col] = TYRE[info?.compound] || ['', '#666'];
      set(r.tb, c); r.tb.style.color = col; r.tb.style.borderColor = col;
      set(r.ts, info?.life != null ? String(info.life) : '');
      if (this.body.children[i] !== r.el) this.body.insertBefore(r.el, this.body.children[i] || null);
    });
  }
}
const set = (el, v) => { v = String(v); if (el.textContent !== v) el.textContent = v; };

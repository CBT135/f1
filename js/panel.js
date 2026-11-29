// Panneau télémétrie d'un pilote suivi.
import { lateralG, wingState } from './physics.js';

const COMPOUNDS = {
  SOFT: ['S', 'var(--soft)'], MEDIUM: ['M', 'var(--medium)'], HARD: ['H', 'var(--hard)'],
  INTERMEDIATE: ['I', 'var(--inter)'], WET: ['W', 'var(--wet)'],
};
const fmtGap = g => g == null || g === '' || (typeof g === 'number' && g < 0) ? '–' : typeof g === 'string' ? g : g === 0 ? '—' : `+${g.toFixed(3)}`;

export class DriverPanel {
  constructor(root) { this.root = root; }

  setup(store, code) {
    this.store = store; this.code = code;
    const d = store.driver(code);
    this.root.style.setProperty('--team', d.color);
    this.root.innerHTML = `
      <div class="dp-head">
        <div class="dp-pos" data-k="pos">–</div>
        ${d.headshot ? `<img src="${d.headshot}" alt="">` : ''}
        <div class="dp-name"><b>${d.name || d.code}</b><span>${d.num ? '#' + d.num + ' · ' : ''}${d.code}${d.team ? ' · ' + d.team : ''}</span></div>
        <div class="dp-lap"><b data-k="lap">–</b><small>tour</small></div>
        <div class="dp-tyre"><div class="tyre" data-k="tyre">?</div><div><span data-k="tyreLaps">–</span><br><small>tours</small></div></div>
      </div>
      <div class="dp-main">
        <div class="speedo"><div class="v" data-k="speed">–</div><div class="u">km/h</div></div>
        <div class="gear"><span data-k="gear">–</span><small data-k="rpm">– tr/min</small></div>
      </div>
      <div class="bars">
        ${bar('Accélérateur', 'thr')}${bar('Frein', 'brk')}
        ${bar('Moteur ICE', 'ice', true)}${bar('Batterie', 'ess', true, true)}${bar('Charge batt.', 'soc', true)}
      </div>
      <div class="gforce">
        <svg viewBox="-32 -32 64 64"><circle r="30" fill="none" stroke="#2a2e39"/><circle r="15" fill="none" stroke="#2a2e39"/>
          <line x1="-30" x2="30" stroke="#2a2e39"/><line y1="-30" y2="30" stroke="#2a2e39"/>
          <circle data-k="gdot" r="4" fill="var(--team)"/></svg>
        <div class="grid2" style="flex:1">
          <div class="cell"><div class="k">Acc. long.</div><div class="v" data-k="ax">–</div></div>
          <div class="cell"><div class="k">Acc. lat.</div><div class="v" data-k="ay">–</div></div>
          <div class="cell"><div class="k">Aileron AR</div><div class="v" data-k="wing">–</div></div>
        </div>
      </div>
      <div class="grid2">
        <div class="cell"><div class="k">Écart 1er</div><div class="v" data-k="gLead">–</div></div>
        <div class="cell"><div class="k">Devant</div><div class="v" data-k="gAhead">–</div></div>
        <div class="cell"><div class="k">Derrière</div><div class="v" data-k="gBehind">–</div></div>
      </div>`;
    this.k = {};
    this.root.querySelectorAll('[data-k]').forEach(e => { this.k[e.dataset.k] = e; });
  }

  set(k, v) { const e = this.k[k]; if (e && e.textContent !== v) e.textContent = v; }
  barSet(k, pct, txt, center) {
    const f = this.k[k + 'F']; if (!f) return;
    if (center) {
      const w = Math.min(50, Math.abs(pct) / 2);
      f.style.width = w + '%'; f.style.left = pct >= 0 ? '50%' : (50 - w) + '%';
      f.style.background = pct >= 0 ? 'var(--ok)' : '#3fa9f5';
    } else f.style.width = Math.max(0, Math.min(100, pct)) + '%';
    this.set(k + 'V', txt);
  }

  render(t, P) {
    const st = this.store, n = this.code, car = st.car.get(n), maxGap = st.maxGap || 3000;
    const s = car ? car.at(t) : null;
    if (s && t - car.timeAt(t) < maxGap) {
      this.set('speed', String(s.speed ?? '–'));
      this.set('gear', s.gear ? String(s.gear) : 'N');
      this.set('rpm', s.rpm != null ? `${s.rpm} tr/min` : 'régime n.d.');
      this.barSet('thr', s.throttle ?? 0, `${s.throttle ?? 0} %`);
      this.barSet('brk', s.brake ? 100 : 0, s.brake ? 'ON' : '–');
      this.barSet('ice', 100 * (s.iceKw ?? 0) / P.iceMaxKw, `${Math.round(s.iceKw ?? 0)} kW`);
      this.barSet('ess', 100 * (s.essKw ?? 0) / P.mgukMaxKw, `${(s.essKw ?? 0) > 0 ? '+' : ''}${Math.round(s.essKw ?? 0)} kW`, true);
      this.barSet('soc', s.socPct ?? 0, `${(s.soc ?? 0).toFixed(2)} MJ`);
      const loc = st.loc.get(n), ay = loc ? lateralG(loc, t, s.speed) : 0, ax = s.ax ?? 0;
      this.set('ax', `${ax >= 0 ? '+' : ''}${ax.toFixed(1)} g`);
      this.set('ay', `${Math.abs(ay).toFixed(1)} g`);
      this.k.gdot.setAttribute('cx', (Math.max(-6, Math.min(6, ay)) * 5).toFixed(1));
      this.k.gdot.setAttribute('cy', (Math.max(-6, Math.min(6, -ax)) * 5).toFixed(1));
      const w = wingState(s, st.year);
      this.set('wing', w.label + (w.est ? '*' : ''));
      this.k.wing.classList.toggle('open', w.open);
    } else {
      ['speed', 'gear', 'ax', 'ay', 'wing'].forEach(k => this.set(k, '–'));
    }

    const pos = st.pos.get(n)?.at(t);
    this.set('pos', pos ? `P${pos}` : '–');
    const ty = st.lapAt(n, t);
    this.set('lap', ty ? `${ty.lap}/${st.totalLaps || '–'}` : '–');
    if (ty) {
      const [c, col] = COMPOUNDS[ty.compound] || ['?', '#888'];
      this.set('tyre', c); this.k.tyre.style.setProperty('--c', col); this.k.tyre.title = ty.compound;
      this.set('tyreLaps', String(ty.life ?? '–'));
    }
    const g = st.gap.get(n)?.at(t);
    const est = g?.est ? '*' : '';
    this.set('gLead', pos === 1 ? 'Leader' : fmtGap(g?.leader) + est);
    this.set('gAhead', pos === 1 ? '—' : fmtGap(g?.ahead) + est);
    let behind = '–';
    if (pos) {
      for (const [m, ps] of st.pos) if (ps.at(t) === pos + 1) { const gb = st.gap.get(m)?.at(t); behind = fmtGap(gb?.ahead) + (gb?.est ? '*' : ''); break; }
    }
    this.set('gBehind', behind.replace('+', '−'));
  }
}

function bar(label, k, est = false, center = false) {
  return `<div class="bar"><span class="lbl">${label}${est ? '<span class="est">est.</span>' : ''}</span>
    <div class="track"><div class="fill${center ? ' center' : ''}" data-k="${k}F"></div></div><span class="val" data-k="${k}V">–</span></div>`;
}

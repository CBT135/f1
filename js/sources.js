// Sources de données basées sur f1-race-replay (IAmTomShaw/f1-race-replay, FastF1).
//  - SessionProvider : sessions exportées par python/export_session.py dans data/sessions/<id>/
//  - BridgeProvider  : synchro en direct avec l'appli f1-race-replay (flux --telemetry) via python/bridge.py
import { RaceStore, COMPOUND_BY_INT } from './store.js';

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  return r.json();
}

export async function listExported() {
  try { const idx = await getJSON('data/index.json'); return Array.isArray(idx) ? idx : []; }
  catch { return []; }
}

const fmtLapped = n => `+${n} T`;

// ---------------------------------------------------------------- sessions exportées
export class SessionProvider {
  constructor(id) { this.id = id; this.base = `data/sessions/${id}/`; this.store = new RaceStore(); this.onStatus = () => {}; }

  async init(focus) {
    const st = this.store; st.focus = focus;
    this.onStatus('Chargement de la session…');
    const m = await getJSON(this.base + 'session.json');
    st.year = m.year; st.rotation = m.rotation || 0; st.totalLaps = m.total_laps || 0;
    st.title = `${m.event}`; st.subtitle = `${m.session_name} ${m.year} · f1-race-replay / FastF1`;
    st.outline = m.track.x.map((x, i) => ({ x, y: m.track.y[i] }));
    for (const d of m.drivers) st.drivers.set(d.code, { ...d, color: d.color || '#888888' });
    const dt = 1000 / m.hz; st.t0 = 0; st.t1 = (m.n - 1) * dt;

    for (const [code, laps] of Object.entries(m.laps || {})) {
      const s = st.S(st.info, code);
      for (const [lap, t, comp, life] of laps) s.push(t * 1000, { lap, compound: COMPOUND_BY_INT[comp] || '?', life });
    }

    this.onStatus('Chargement des positions…');
    const P = await getJSON(this.base + 'positions.json');
    for (const [code, d] of Object.entries(P)) {
      const L = st.S(st.loc, code), Ps = st.S(st.pos, code), G = st.S(st.gap, code);
      let lastP = null, lastG = null;
      for (let j = 0; j < d.x.length; j++) {
        const t = j * dt;
        if (d.x[j] != null) L.push(t, { x: d.x[j], y: d.y[j] });
        if (d.p[j] !== lastP) { Ps.push(t, d.p[j]); lastP = d.p[j]; }
        const gl = d.gl[j], ga = d.ga[j], key = gl + '/' + ga;
        if (key !== lastG) {
          G.push(t, {
            leader: gl == null ? null : gl < 0 ? fmtLapped(-gl) : gl / 1000,
            ahead: ga == null ? null : ga < 0 ? fmtLapped(-ga) : ga / 1000,
          });
          lastG = key;
        }
      }
    }

    this.onStatus('Chargement de la télémétrie…');
    for (const code of focus) {
      try {
        const T = await getJSON(this.base + `tel/${code}.json`), C = st.S(st.car, code);
        for (let j = 0; j < T.s.length; j++) {
          if (T.s[j] == null) continue;
          C.push(j * dt, { speed: T.s[j], rpm: T.r?.[j] ?? null, gear: T.g[j], throttle: T.th[j], brake: T.b[j], drs: T.d[j] });
        }
      } catch (e) { this.onStatus(`Pas de télémétrie pour ${code} dans cette session.`, 'warn'); }
    }
  }
  ensure() {}
}

// ---------------------------------------------------------------- synchro f1-race-replay
export class BridgeProvider {
  constructor(url) {
    this.url = url; this.store = new RaceStore(); this.store.maxGap = 60000;
    this.onStatus = () => {}; this.latest = 0; this.lastMsg = 0; this.paused = false;
  }

  init(focus) {
    const st = this.store; st.focus = focus;
    st.title = 'f1-race-replay'; st.subtitle = 'Synchro avec l’appli de bureau';
    return new Promise((resolve, reject) => {
      const es = this.es = new EventSource(this.url);
      const to = setTimeout(() => { es.close(); reject(new Error(
        `aucun flux sur ${this.url}. Lance « python python/bridge.py » puis « python main.py --telemetry » dans f1-race-replay.`)); }, 15000);
      es.onmessage = e => {
        try { this.handle(JSON.parse(e.data)); } catch (err) { console.error(err); }
        if (to) { clearTimeout(to); resolve(); }
      };
      es.addEventListener('status', e => this.onStatus(e.data, 'warn'));
      es.onerror = () => { if (Date.now() - this.lastMsg > 5000) this.onStatus('Flux f1-race-replay interrompu, reconnexion…', 'warn'); };
    });
  }

  handle(msg) {
    const st = this.store, f = msg.frame;
    this.lastMsg = Date.now();
    if (msg.year) st.year = msg.year;
    if (msg.event) st.title = msg.event;
    if (msg.driver_colors) for (const [code, col] of Object.entries(msg.driver_colors)) {
      const d = st.drivers.get(code) || { code, num: '', name: code, team: '' };
      d.color = col; st.drivers.set(code, d);
    }
    if (msg.drivers_info) for (const d of msg.drivers_info) st.drivers.set(d.code, { ...st.drivers.get(d.code), ...d });
    if (msg.track_geometry && !st.outline.length) {
      const g = msg.track_geometry;
      st.outline = g.x.map((x, i) => ({ x, y: g.y[i] })); st.rotation = g.rotation_deg || 0; st.outlineVer = (st.outlineVer || 0) + 1;
    }
    this.paused = !!msg.is_paused; this.speed = msg.playback_speed;
    if (msg.session_data) st.totalLaps = msg.session_data.total_laps || st.totalLaps;
    if (!f || !f.drivers) return;
    const t = f.t * 1000;
    if (t < this.latest - 1500) {                                   // retour arrière / redémarrage
      for (const m of [st.loc, st.car, st.pos, st.gap, st.info]) for (const s of m.values()) s.clear();
    }
    this.latest = t; st.t1 = Math.max(st.t1, t);

    const L = msg.circuit_length_m || 5000, rows = Object.entries(f.drivers);
    const prog = ([, d]) => (d.fraction != null ? d.fraction * L : ((d.lap || 1) - 1) * L + (d.dist || 0));
    rows.sort((a, b) => (a[1].position || 99) - (b[1].position || 99));
    const leadP = rows.length ? prog(rows[0]) : 0;
    rows.forEach(([code, d], i) => {
      st.S(st.loc, code).push(t, { x: d.x, y: d.y });
      st.S(st.pos, code).push(t, d.position);
      st.S(st.info, code).push(t, { lap: d.lap, compound: COMPOUND_BY_INT[Math.round(d.tyre)] || '?', life: Math.round(d.tyre_life || 0) });
      st.S(st.car, code).push(t, { speed: Math.round(d.speed), rpm: null, gear: d.gear, throttle: Math.round(d.throttle), brake: d.brake > 0 ? 1 : 0, drs: d.drs });
      // écarts estimés à partir de la distance parcourue et de la vitesse
      const p = prog([code, d]), v = Math.max(20, (d.speed || 0) / 3.6);
      const gapTo = q => { const dd = q - p; return dd >= L ? fmtLapped(Math.floor(dd / L)) : +(dd / v).toFixed(3); };
      st.S(st.gap, code).push(t, { leader: i ? gapTo(leadP) : 0, ahead: i ? gapTo(prog(rows[i - 1])) : null, est: true });
    });
    if (Math.random() < 0.02) for (const m of [st.loc, st.car, st.info, st.gap]) for (const s of m.values()) s.dropBefore(t - 180000);
  }

  now() { return this.latest; }
  ensure() {}
}

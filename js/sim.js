// Mode Démo : course simulée sur un circuit fictif (aucune requête réseau).
import { RaceStore } from './providers.js';

const GRID = [
  ['NOR', 'Lando Norris', 'McLaren', 'FF8000', 4], ['PIA', 'Oscar Piastri', 'McLaren', 'FF8000', 81],
  ['LEC', 'Charles Leclerc', 'Ferrari', 'E8002D', 16], ['HAM', 'Lewis Hamilton', 'Ferrari', 'E8002D', 44],
  ['VER', 'Max Verstappen', 'Red Bull Racing', '3671C6', 3], ['HAD', 'Isack Hadjar', 'Red Bull Racing', '3671C6', 6],
  ['RUS', 'George Russell', 'Mercedes', '27F4D2', 63], ['ANT', 'Kimi Antonelli', 'Mercedes', '27F4D2', 12],
  ['ALO', 'Fernando Alonso', 'Aston Martin', '229971', 14], ['STR', 'Lance Stroll', 'Aston Martin', '229971', 18],
  ['GAS', 'Pierre Gasly', 'Alpine', 'FF87BC', 10], ['COL', 'Franco Colapinto', 'Alpine', 'FF87BC', 43],
  ['ALB', 'Alexander Albon', 'Williams', '64C4FF', 23], ['SAI', 'Carlos Sainz', 'Williams', '64C4FF', 55],
  ['HUL', 'Nico Hulkenberg', 'Audi', 'F50537', 27], ['BOR', 'Gabriel Bortoleto', 'Audi', 'F50537', 5],
  ['OCO', 'Esteban Ocon', 'Haas', 'B6BABD', 31], ['BEA', 'Oliver Bearman', 'Haas', 'B6BABD', 87],
  ['LAW', 'Liam Lawson', 'Racing Bulls', '6692FF', 30], ['PER', 'Sergio Perez', 'Cadillac', 'AAAAAD', 11],
];

// Points de contrôle d'un circuit fictif (m)
const CTRL = [[0, 0], [900, 0], [1150, 120], [1180, 380], [1000, 520], [760, 480], [620, 640], [700, 900],
  [980, 980], [1250, 1100], [1240, 1380], [900, 1450], [400, 1420], [150, 1250], [260, 980], [120, 700],
  [-180, 620], [-300, 380], [-200, 120]];

function catmull(pts, perSeg = 40) {
  const out = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0[0], p1[0], p2[0], p3[0]), y: f(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  return out;
}

function buildProfile() {
  const p = catmull(CTRL), n = p.length, s = [0], kap = [];
  for (let i = 1; i <= n; i++) s.push(s[i - 1] + Math.hypot(p[i % n].x - p[i - 1].x, p[i % n].y - p[i - 1].y));
  for (let i = 0; i < n; i++) {
    const a = p[(i - 2 + n) % n], b = p[i], c = p[(i + 2) % n];
    const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
    const ar = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    kap.push(ar < 1e-6 ? 0 : 2 * ar / (ab * bc * ca));
  }
  const vmax = 335 / 3.6, v = kap.map(k => Math.min(vmax, k > 0 ? Math.sqrt(4.2 * 9.81 / k) : vmax));
  for (let it = 0; it < 2; it++) {
    for (let i = 1; i < n * 2; i++) {                      // accélération
      const a = i % n, b = (i - 1) % n, ds = s[a + 1] - s[a] || 5, acc = Math.max(1.5, 13 * (1 - v[b] / 100));
      v[a] = Math.min(v[a], Math.sqrt(v[b] ** 2 + 2 * acc * ds));
    }
    for (let i = n * 2; i > 0; i--) {                       // freinage
      const a = i % n, b = (i + 1) % n, ds = s[a + 1] - s[a] || 5;
      v[a] = Math.min(v[a], Math.sqrt(v[b] ** 2 + 2 * 45 * ds));
    }
  }
  const t = [0];
  for (let i = 1; i <= n; i++) t.push(t[i - 1] + (s[i] - s[i - 1]) / ((v[i - 1] + v[i % n]) / 2));
  return { p, s, v, t, n, L: s[n], T: t[n] };
}

export class DemoProvider {
  constructor() { this.store = new RaceStore(); this.onStatus = () => {}; this.genTo = 0; }

  async init(focus) {
    const st = this.store, P = this.prof = buildProfile();
    st.focus = focus; st.year = 2026; st.isRace = true;
    st.title = 'Circuit de démonstration'; st.subtitle = 'Course simulée · 2026';
    st.t0 = Date.UTC(2026, 2, 8, 14, 0, 0); st.totalLaps = 30;
    st.addDrivers(GRID.map(([code, name, team, col, num]) => ({
      driver_number: num, name_acronym: code, full_name: name, team_name: team, team_colour: col,
      first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' '),
    })));
    // pace, pit-stop (tour, perte), pneus
    this.cars = GRID.map(([, , , , num], i) => ({
      num, f: 1 + i * 0.0012 + ((i * 7919) % 13) * 0.0004, d0: -i * 9,
      pitLap: 10 + ((i * 3) % 9), pitLoss: 21 + (i % 4),
    }));
    st.outline = P.p.map(q => ({ x: q.x * 10, y: q.y * 10 }));
    const stints = [];
    for (const c of this.cars) {
      const startC = c.num % 3 === 0 ? 'SOFT' : 'MEDIUM', endC = startC === 'SOFT' ? 'MEDIUM' : 'HARD';
      stints.push({ driver_number: c.num, stint_number: 1, compound: startC, lap_start: 1, lap_end: c.pitLap, tyre_age_at_start: c.num % 2 ? 0 : 3 });
      stints.push({ driver_number: c.num, stint_number: 2, compound: endC, lap_start: c.pitLap + 1, lap_end: null, tyre_age_at_start: 0 });
    }
    st.setStints(stints);
    const laps = [];
    for (const c of this.cars) for (let l = 1; l <= st.totalLaps; l++) {
      const tStart = this.timeAtDist(c, (l - 1) * P.L);
      laps.push({ driver_number: c.num, lap_number: l, date_start: new Date(tStart).toISOString(),
        lap_duration: (this.timeAtDist(c, l * P.L) - tStart) / 1000, is_pit_out_lap: l === c.pitLap + 1 });
    }
    st.addLaps(laps);
    st.t1 = Math.max(...this.cars.map(c => this.timeAtDist(c, st.totalLaps * P.L))) + 10000;
    this.genTo = st.t0;
  }

  // temps absolu (ms) auquel la voiture c atteint la distance D (m)
  timeAtDist(c, D) {
    const P = this.prof, d = D - c.d0, lap = Math.floor(d / P.L), rem = d - lap * P.L;
    let i = bs(P.s, rem); const k = (rem - P.s[i]) / ((P.s[i + 1] - P.s[i]) || 1);
    let tt = (lap * P.T + P.t[i] + k * (P.t[i + 1] - P.t[i])) * c.f;
    if (d > (c.pitLap) * P.L + 50) tt += c.pitLoss;
    return this.store.t0 + 4000 + tt * 1000;
  }
  // distance parcourue à l'instant t
  distAt(c, t) {
    const P = this.prof; let te = (t - this.store.t0 - 4000) / 1000;
    if (te <= 0) return { D: c.d0, v: 0, i: 0 };
    const pitT = (this.timeAtDist(c, c.pitLap * P.L + 50) - this.store.t0 - 4000) / 1000 - c.pitLoss;
    let pit = false;
    if (te > pitT) { if (te < pitT + c.pitLoss) { te = pitT; pit = true; } else te -= c.pitLoss; }
    te /= c.f;
    const lap = Math.floor(te / P.T), rem = te - lap * P.T;
    const i = bs(P.t, rem), k = (rem - P.t[i]) / ((P.t[i + 1] - P.t[i]) || 1);
    const s = P.s[i] + k * (P.s[i + 1] - P.s[i]);
    return { D: lap * P.L + s + c.d0, v: pit ? 22 : P.v[i % P.n] / c.f, i: i % P.n, pit };
  }
  xyAt(D) {
    const P = this.prof, rem = ((D % P.L) + P.L) % P.L, i = bs(P.s, rem), k = (rem - P.s[i]) / ((P.s[i + 1] - P.s[i]) || 1);
    const a = P.p[i % P.n], b = P.p[(i + 1) % P.n];
    return { x: (a.x + (b.x - a.x) * k) * 10, y: (a.y + (b.y - a.y) * k) * 10 };
  }

  async ensure(t) {
    const st = this.store;
    if (t < this.genTo - 70000 || t > this.genTo + 5000) {           // saut
      for (const m of [st.loc, st.car, st.pos, st.gap]) for (const s of m.values()) s.clear();
      this.genTo = Math.max(st.t0, t - 3000);
    }
    const end = Math.min(st.t1, t + 60000);
    if (this.genTo >= end - 20000) return;
    const P = this.prof;
    for (let tt = this.genTo; tt < end; tt += 270) {
      const states = this.cars.map(c => ({ c, ...this.distAt(c, tt) }));
      for (const s of states) {
        const xy = this.xyAt(s.D);
        st.S(st.loc, s.c.num).push(tt, xy);
        if (st.focus.includes(s.c.num)) {
          const kmh = s.v * 3.6, nxt = P.v[(s.i + 3) % P.n] / s.c.f, dv = nxt - s.v;
          const brake = dv < -3 ? 100 : 0, throttle = brake || dv < -0.4 ? 0 : dv > 0.3 || kmh > 320 ? 100 : 45;
          const gear = Math.max(1, Math.min(8, Math.ceil(kmh / 42)));
          const lo = (gear - 1) * 42, rpm = Math.round(7000 + 4800 * Math.min(1, (kmh - lo) / 42));
          st.S(st.car, s.c.num).push(tt, { speed: Math.round(kmh), rpm, gear, throttle, brake, drs: 0 });
        }
      }
      if (Math.round(tt) % 1080 < 270) {                       // classement + écarts ~1 Hz
        states.sort((a, b) => b.D - a.D);
        const lead = states[0];
        states.forEach((s, idx) => {
          st.S(st.pos, s.c.num).push(tt, idx + 1);
          const gL = idx ? (tt - this.timeAtDist(lead.c, s.D)) / 1000 : 0;
          const gA = idx ? (tt - this.timeAtDist(states[idx - 1].c, s.D)) / 1000 : null;
          const lapsDown = Math.floor((lead.D - s.D) / P.L);
          st.S(st.gap, s.c.num).push(tt, { leader: idx ? (lapsDown >= 1 ? `+${lapsDown} LAP` : gL) : 0, ahead: gA });
        });
      }
    }
    this.genTo = end;
  }
}

function bs(a, x) { let lo = 0, hi = a.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= x) lo = m; else hi = m - 1; } return lo; }

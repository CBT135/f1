// Différé OpenF1 : sessions depuis 2023, gratuites et sans compte (api.openf1.org).
// Positions (/location) et télémétrie (/car_data) chargées par tranches autour de la tête de lecture.
import { OpenF1, iso, ts } from './api.js';
import { RaceStore } from './store.js';

export async function listSessions(year) {
  const s = await new OpenF1().get('sessions', [['year', year]]);
  return s.filter(x => !x.is_cancelled && Date.parse(x.date_end) < Date.now())
    .sort((a, b) => ts(b.date_start) - ts(a.date_start));
}

export class OpenF1Provider {
  constructor(session) {
    this.api = new OpenF1(); this.session = session; this.key = session.session_key;
    this.store = new RaceStore(); this.onStatus = () => {};
    this.locFrom = 0; this.locTo = 0; this.loading = false;
    this.code = new Map();    // driver_number -> code
    this.num = new Map();     // code -> driver_number
  }

  async init(focus) {
    const st = this.store, s = this.session, k = ['session_key', this.key];
    st.focus = focus; st.year = s.year;
    st.title = `${s.country_name || ''} · ${s.circuit_short_name || ''}`;
    st.subtitle = `${s.session_name} ${s.year} · OpenF1 (différé)`;
    const isRace = /race|sprint/i.test(`${s.session_type} ${s.session_name}`) && !/qualif|shootout/i.test(s.session_name);

    this.onStatus('Chargement des pilotes, tours et pneus…');
    for (const d of await this.api.get('drivers', [k])) {
      const code = d.name_acronym || String(d.driver_number);
      this.code.set(d.driver_number, code); this.num.set(code, d.driver_number);
      st.drivers.set(code, {
        code, num: String(d.driver_number), name: d.full_name || d.broadcast_name || code, team: d.team_name || '',
        color: '#' + String(d.team_colour || '888888').replace('#', ''), headshot: d.headshot_url || '',
      });
    }
    const missing = focus.filter(c => !this.num.has(c));
    if (missing.length) this.onStatus(`${missing.join(', ')} absent(s) de cette session.`, 'warn');

    const laps = await this.api.get('laps', [k]);
    const stints = await this.api.get('stints', [k]);
    this.buildLaps(laps, stints);

    this.onStatus('Chargement des positions et écarts…');
    for (const r of await this.api.get('position', [k])) {
      const c = this.code.get(r.driver_number); if (c) st.S(st.pos, c).push(ts(r.date), r.position);
    }
    if (isRace) {
      for (const r of await this.api.get('intervals', [k])) {
        const c = this.code.get(r.driver_number); if (!c) continue;
        const f = v => (typeof v === 'string' ? v.replace(/LAPS?/i, 'T') : v);
        st.S(st.gap, c).push(ts(r.date), { leader: f(r.gap_to_leader), ahead: f(r.interval) });
      }
    }
    this.onStatus('Tracé du circuit…');
    await this.buildOutline();
  }

  buildLaps(laps, stints) {
    const st = this.store, byDrv = new Map();
    for (const l of laps) {
      const c = this.code.get(l.driver_number); if (!c) continue;
      if (!byDrv.has(c)) byDrv.set(c, []);
      byDrv.get(c).push({ lap: l.lap_number, start: ts(l.date_start), dur: l.lap_duration, pitOut: l.is_pit_out_lap });
      st.totalLaps = Math.max(st.totalLaps, l.lap_number);
    }
    const stintsBy = new Map();
    for (const s of stints) {
      const c = this.code.get(s.driver_number); if (!c) continue;
      if (!stintsBy.has(c)) stintsBy.set(c, []);
      stintsBy.get(c).push(s);
    }
    let a = Infinity, b = -Infinity;
    for (const [c, arr] of byDrv) {
      arr.sort((x, y) => x.lap - y.lap);
      // OpenF1 ne date pas toujours le 1er tour d'une course : on le déduit du 2e
      if (arr[0]?.lap === 1 && isNaN(arr[0].start) && arr[1] && !isNaN(arr[1].start)) {
        arr[0].start = arr[1].start - (arr[0].dur || 120) * 1000;
      }
      const sts = (stintsBy.get(c) || []).sort((x, y) => x.lap_start - y.lap_start);
      const info = st.S(st.info, c);
      for (const l of arr) {
        if (isNaN(l.start)) continue;
        a = Math.min(a, l.start); b = Math.max(b, l.start + (l.dur || 100) * 1000);
        const s = sts.find(s => l.lap >= s.lap_start && l.lap <= (s.lap_end ?? 1e9)) || sts[sts.length - 1];
        info.push(l.start, {
          lap: l.lap, compound: s?.compound || '?',
          life: s ? (s.tyre_age_at_start ?? 0) + (l.lap - s.lap_start) + 1 : null,
        });
      }
    }
    this.lapsBy = byDrv;
    st.t0 = isFinite(a) ? a - 30000 : ts(this.session.date_start);
    st.t1 = isFinite(b) ? b + 30000 : ts(this.session.date_end);
  }

  async buildOutline() {
    let best = null, bestC = null;
    for (const [c, arr] of this.lapsBy) for (const l of arr) {
      if (l.dur && !l.pitOut && l.lap > 1 && !isNaN(l.start) && (!best || l.dur < best.dur)) { best = l; bestC = c; }
    }
    if (!best) return;
    const pts = await this.api.get('location', [['session_key', this.key], ['driver_number', this.num.get(bestC)],
      `date>=${iso(best.start)}`, `date<=${iso(best.start + best.dur * 1000 + 300)}`]);
    this.store.outline = pts.filter(p => p.x || p.y).map(p => ({ x: p.x, y: p.y }));
  }

  /** Précharge positions (tous) + télémétrie (pilotes suivis) autour de t. */
  async ensure(t, speed = 1) {
    const st = this.store;
    if (this.loading) return;
    const chunk = Math.min(300000, Math.max(60000, 45000 * speed));
    if (t < this.locFrom || t > this.locTo + 5000) {           // saut dans la timeline
      for (const s of st.loc.values()) s.clear();
      for (const s of st.car.values()) s.clear();
      this.locFrom = this.locTo = Math.max(st.t0, t - 5000);
    }
    if (this.locTo - t > chunk * 0.6 || this.locTo >= st.t1) return;
    this.loading = true;
    const a = this.locTo, b = Math.min(st.t1, a + chunk), k = ['session_key', this.key];
    try {
      const range = [`date>${iso(a)}`, `date<=${iso(b)}`];
      const focus = st.focus.filter(c => this.num.has(c));
      const [loc, ...cars] = await Promise.all([
        this.api.get('location', [k, ...range]),
        ...focus.map(c => this.api.get('car_data', [k, ['driver_number', this.num.get(c)], ...range])),
      ]);
      for (const r of loc) {
        const c = this.code.get(r.driver_number);
        if (c && (r.x || r.y)) st.S(st.loc, c).push(ts(r.date), { x: r.x, y: r.y });
      }
      cars.forEach((list, i) => {
        const S = st.S(st.car, focus[i]);
        for (const r of list) S.push(ts(r.date), {
          speed: r.speed, rpm: r.rpm, gear: r.n_gear, throttle: r.throttle, brake: r.brake, drs: r.drs,
        });
      });
      this.locTo = b;
      for (const s of st.loc.values()) s.dropBefore(t - 600000);  // ~10 min gardées derrière la tête de lecture
      this.locFrom = Math.max(this.locFrom, t - 600000);
      if (!loc.length) this.onStatus('Pas de données de position sur cette plage.', 'warn');
    } catch (e) {
      this.onStatus('OpenF1 : ' + e.message, 'err');
    } finally { this.loading = false; }
  }
}

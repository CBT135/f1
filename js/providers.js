// Sources de données : Replay (historique OpenF1), Live (session en cours), Démo (simulation).
import { OpenF1, iso, ts } from './api.js';
import { Series } from './series.js';

export class RaceStore {
  constructor() {
    this.drivers = new Map(); this.loc = new Map(); this.car = new Map();
    this.pos = new Map(); this.gap = new Map(); this.laps = new Map(); this.stints = new Map();
    this.outline = []; this.t0 = 0; this.t1 = 0; this.year = new Date().getFullYear();
    this.focus = [44, 16]; this.title = ''; this.subtitle = ''; this.totalLaps = 0; this.isRace = true;
  }
  S(map, n) { let s = map.get(n); if (!s) { s = new Series(); map.set(n, s); } return s; }

  addDrivers(list) {
    for (const d of list) {
      this.drivers.set(d.driver_number, {
        num: d.driver_number, code: d.name_acronym || String(d.driver_number),
        name: d.full_name || d.broadcast_name || '', first: d.first_name || '', last: d.last_name || '',
        team: d.team_name || '', color: '#' + (d.team_colour || '888888').replace('#', ''),
        headshot: d.headshot_url || '',
      });
    }
  }
  addLocations(list) { for (const r of list) if (r.x || r.y) this.S(this.loc, r.driver_number).push(ts(r.date), { x: r.x, y: r.y }); }
  addCar(list) {
    for (const r of list) this.S(this.car, r.driver_number).push(ts(r.date), {
      speed: r.speed, rpm: r.rpm, gear: r.n_gear, throttle: r.throttle, brake: r.brake, drs: r.drs,
    });
  }
  addPositions(list) { for (const r of list) this.S(this.pos, r.driver_number).push(ts(r.date), r.position); }
  addIntervals(list) {
    for (const r of list) this.S(this.gap, r.driver_number).push(ts(r.date), { leader: r.gap_to_leader, ahead: r.interval });
  }
  addLaps(list) {
    for (const r of list) {
      const arr = this.laps.get(r.driver_number) || [];
      const i = arr.findIndex(l => l.lap === r.lap_number);
      const lap = { lap: r.lap_number, start: ts(r.date_start), dur: r.lap_duration, pitOut: r.is_pit_out_lap };
      if (i >= 0) arr[i] = lap; else arr.push(lap);
      arr.sort((a, b) => a.lap - b.lap);
      this.laps.set(r.driver_number, arr);
      this.totalLaps = Math.max(this.totalLaps, r.lap_number);
    }
  }
  setStints(list) {
    this.stints.clear();
    for (const r of list) {
      const arr = this.stints.get(r.driver_number) || [];
      arr.push({ n: r.stint_number, compound: r.compound, start: r.lap_start, end: r.lap_end, age0: r.tyre_age_at_start ?? 0 });
      arr.sort((a, b) => a.n - b.n);
      this.stints.set(r.driver_number, arr);
    }
  }

  lapAt(num, t) {
    const arr = this.laps.get(num); if (!arr) return null;
    let cur = null;
    for (const l of arr) { if (!isNaN(l.start) && l.start <= t) cur = l; else if (!isNaN(l.start)) break; }
    if (!cur && arr.length && t >= this.t0) cur = arr[0];
    return cur;
  }
  tyreAt(num, lap) {
    const arr = this.stints.get(num); if (!arr || !arr.length) return null;
    let s = arr.find(s => lap >= s.start && lap <= (s.end ?? 1e9)) || (lap < arr[0].start ? arr[0] : arr[arr.length - 1]);
    return { compound: s.compound, laps: s.age0 + Math.max(0, lap - s.start), stint: s.n };
  }
  /** Classement à l'instant t : [{num, pos}] trié. */
  order(t) {
    const out = [];
    for (const [n, s] of this.pos) { const p = s.at(t); if (p != null) out.push({ num: n, pos: p }); }
    return out.sort((a, b) => a.pos - b.pos);
  }
}

// ---------------------------------------------------------------- Replay
export class ReplayProvider {
  constructor(base, session) {
    this.api = new OpenF1(base); this.session = session; this.key = session.session_key;
    this.store = new RaceStore(); this.locFrom = 0; this.locTo = 0; this.loading = false; this.onStatus = () => {};
  }

  async init(focus) {
    const st = this.store, k = ['session_key', this.key];
    st.focus = focus; st.year = this.session.year;
    st.title = `${this.session.country_name || ''} · ${this.session.circuit_short_name || ''}`;
    st.subtitle = `${this.session.session_name} ${this.session.year}`;
    st.isRace = /race|sprint/i.test(this.session.session_type || this.session.session_name);
    this.onStatus('Chargement des pilotes, tours et pneus…');
    st.addDrivers(await this.api.get('drivers', [k]));
    st.addLaps(await this.api.get('laps', [k]));
    st.setStints(await this.api.get('stints', [k]));
    this.onStatus('Chargement des positions et écarts…');
    st.addPositions(await this.api.get('position', [k]));
    if (st.isRace) st.addIntervals(await this.api.get('intervals', [k]));
    this.computeRange();
    this.onStatus('Tracé du circuit…');
    await this.buildOutline();
  }

  computeRange() {
    const st = this.store; let a = Infinity, b = -Infinity;
    for (const arr of st.laps.values()) for (const l of arr) {
      if (!isNaN(l.start)) { a = Math.min(a, l.start); b = Math.max(b, l.start + (l.dur || 90) * 1000); }
    }
    const s0 = ts(this.session.date_start), s1 = ts(this.session.date_end);
    st.t0 = isFinite(a) ? a - 30000 : s0;
    st.t1 = isFinite(b) ? b + 30000 : s1;
  }

  async buildOutline() {
    const st = this.store; let best = null, bestNum = null;
    for (const [n, arr] of st.laps) for (const l of arr) {
      if (l.dur && !l.pitOut && l.lap > 1 && !isNaN(l.start) && (!best || l.dur < best.dur)) { best = l; bestNum = n; }
    }
    if (!best) return;
    const pts = await this.api.get('location', [['session_key', this.key], ['driver_number', bestNum],
      `date>=${iso(best.start)}`, `date<=${iso(best.start + best.dur * 1000 + 300)}`]);
    st.outline = pts.filter(p => p.x || p.y).map(p => ({ x: p.x, y: p.y }));
  }

  /** Précharge location (tous) + car_data (pilotes suivis) autour de t. */
  async ensure(t, speed = 1) {
    if (this.loading) return;
    const chunk = Math.min(300000, Math.max(60000, 45000 * speed));
    if (t < this.locFrom || t > this.locTo + 5000) {           // saut dans la timeline
      for (const s of this.store.loc.values()) s.clear();
      for (const s of this.store.car.values()) s.clear();
      this.locFrom = this.locTo = Math.max(this.store.t0, t - 5000);
    }
    if (this.locTo - t > chunk * 0.6 || this.locTo >= this.store.t1) return;
    this.loading = true;
    const a = this.locTo, b = Math.min(this.store.t1, a + chunk), k = ['session_key', this.key];
    try {
      const range = [`date>${iso(a)}`, `date<=${iso(b)}`];
      const [loc, ...cars] = await Promise.all([
        this.api.get('location', [k, ...range]),
        ...this.store.focus.map(n => this.api.get('car_data', [k, ['driver_number', n], ...range])),
      ]);
      this.store.addLocations(loc); cars.forEach(c => this.store.addCar(c));
      this.locTo = b;
      // mémoire : on garde ~10 min derrière la tête de lecture
      for (const s of this.store.loc.values()) s.dropBefore(t - 600000);
      this.locFrom = Math.max(this.locFrom, t - 600000);
      this.onStatus(loc.length ? '' : 'Pas de données de position sur cette plage.', loc.length ? '' : 'warn');
      return true;
    } finally { this.loading = false; }
  }
}

// ---------------------------------------------------------------- Live
export class LiveProvider extends ReplayProvider {
  constructor(base, delayS) {
    super(base, { session_key: 'latest' }); this.delay = delayS * 1000; this.lastPoll = 0; this.cursor = {};
    this.lastStints = 0;
  }
  async init(focus) {
    const s = (await this.api.get('sessions', [['session_key', 'latest']]))[0];
    if (!s) throw new Error('Aucune session « latest » renvoyée par OpenF1.');
    this.session = s; this.key = s.session_key;
    await super.init(focus);
    this.store.subtitle += ' · LIVE';
    const now = Date.now();
    this.store.t1 = Math.max(this.store.t1, now);
    this.cursor = { loc: now - this.delay - 20000, car: now - this.delay - 20000 };
  }
  now() { return Date.now() - this.delay; }

  async ensure() {
    if (this.loading || Date.now() - this.lastPoll < 4000) return;
    this.loading = true; this.lastPoll = Date.now();
    const st = this.store, k = ['session_key', this.key];
    try {
      const since = c => `date>${iso(c)}`;
      const lastPos = Math.max(0, ...[...st.pos.values()].map(s => s.t[s.length - 1] || 0));
      const lastGap = Math.max(0, ...[...st.gap.values()].map(s => s.t[s.length - 1] || 0));
      const [loc, pos, gap, ...cars] = await Promise.all([
        this.api.get('location', [k, since(this.cursor.loc)]),
        this.api.get('position', [k, since(lastPos || st.t0)]),
        st.isRace ? this.api.get('intervals', [k, since(lastGap || st.t0)]) : Promise.resolve([]),
        ...st.focus.map(n => this.api.get('car_data', [k, ['driver_number', n], since(this.cursor.car)])),
      ]);
      st.addLocations(loc); st.addPositions(pos); st.addIntervals(gap); cars.forEach(c => st.addCar(c));
      if (loc.length) this.cursor.loc = ts(loc[loc.length - 1].date);
      const lastCar = cars.flat().map(r => ts(r.date)).reduce((a, b) => Math.max(a, b), 0);
      if (lastCar) this.cursor.car = lastCar;
      st.addLaps(await this.api.get('laps', [k, `lap_number>=${Math.max(1, st.totalLaps - 1)}`]));
      if (Date.now() - this.lastStints > 30000) { st.setStints(await this.api.get('stints', [k])); this.lastStints = Date.now(); }
      st.t1 = Date.now();
      for (const s of st.loc.values()) s.dropBefore(this.now() - 120000);
      if (!loc.length && !cars.flat().length) {
        this.onStatus('Flux live sans positions/télémétrie : OpenF1 réserve le temps réel aux abonnés et ' +
          'certains flux (/location, /car_data, /intervals) ne sont publiés qu’après la session. Utilise le relais Python ou le mode Replay.', 'warn');
      } else this.onStatus('');
    } catch (e) {
      this.onStatus('Live : ' + e.message, 'err');
    } finally { this.loading = false; }
  }
}

export async function listSessions(base, year) {
  const api = new OpenF1(base);
  const s = await api.get('sessions', [['year', year]]);
  return s.filter(x => !x.is_cancelled).sort((a, b) => ts(b.date_start) - ts(a.date_start));
}

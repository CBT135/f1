// Magasin de données commun à toutes les sources (session exportée, synchro, démo).
// Les pilotes sont identifiés par leur code (HAM, LEC…), comme dans f1-race-replay.
import { Series } from './series.js';

export const COMPOUND_BY_INT = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'];  // src/lib/tyres.py

export class RaceStore {
  constructor() {
    this.drivers = new Map();   // code -> {code, num, name, team, color, headshot}
    this.loc = new Map();       // code -> Series {x, y}
    this.car = new Map();       // code -> Series {speed, rpm, gear, throttle, brake, drs}
    this.pos = new Map();       // code -> Series position
    this.gap = new Map();       // code -> Series {leader, ahead} (s, ou texte « +1 T »)
    this.info = new Map();      // code -> Series {lap, compound, life}
    this.outline = []; this.rotation = 0;
    this.t0 = 0; this.t1 = 0; this.year = new Date().getFullYear();
    this.focus = ['HAM', 'LEC']; this.title = ''; this.subtitle = ''; this.totalLaps = 0;
  }
  S(map, k) { let s = map.get(k); if (!s) { s = new Series(); map.set(k, s); } return s; }

  driver(code) { return this.drivers.get(code) || { code, num: '', name: code, team: '', color: '#888888' }; }
  lapAt(code, t) { return this.info.get(code)?.at(t) ?? null; }
  /** Classement à l'instant t : [{code, pos}] trié. */
  order(t) {
    const out = [];
    for (const [c, s] of this.pos) { const p = s.at(t); if (p != null) out.push({ code: c, pos: p }); }
    return out.sort((a, b) => a.pos - b.pos);
  }
}

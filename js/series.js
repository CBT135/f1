// Séries temporelles triées, recherche binaire et interpolation.
export class Series {
  constructor() { this.t = []; this.v = []; this.ver = 0; }
  get length() { return this.t.length; }
  clear() { this.t.length = 0; this.v.length = 0; this.ver++; }

  /** Ajoute des points (t en ms). Gère l'arrivée dans le désordre et les doublons. */
  push(t, v) {
    this.ver++;
    const n = this.t.length;
    if (!n || t > this.t[n - 1]) { this.t.push(t); this.v.push(v); return n; }
    let i = this.idx(t);
    if (i >= 0 && this.t[i] === t) { this.v[i] = v; return i; }
    i += 1;
    this.t.splice(i, 0, t); this.v.splice(i, 0, v);
    return i;
  }

  /** Indice du dernier point <= t (ou -1). */
  idx(t) {
    const a = this.t;
    let lo = 0, hi = a.length - 1, r = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (a[m] <= t) { r = m; lo = m + 1; } else hi = m - 1;
    }
    return r;
  }

  at(t) { const i = this.idx(t); return i < 0 ? null : this.v[i]; }
  timeAt(t) { const i = this.idx(t); return i < 0 ? NaN : this.t[i]; }

  /** Interpolation linéaire des champs numériques `keys` (ex. x, y). */
  lerp(t, keys, maxGapMs = 3000) {
    const i = this.idx(t);
    if (i < 0) return null;
    const a = this.v[i];
    if (i + 1 >= this.t.length) return t - this.t[i] < maxGapMs ? a : null;
    const t0 = this.t[i], t1 = this.t[i + 1];
    if (t1 - t0 > maxGapMs) return t - t0 < maxGapMs ? a : null;
    const k = (t - t0) / (t1 - t0), b = this.v[i + 1], out = {};
    for (const key of keys) out[key] = a[key] + (b[key] - a[key]) * k;
    return out;
  }

  /** Supprime les points antérieurs à t (pour limiter la mémoire en live). */
  dropBefore(t) {
    const i = this.idx(t);
    if (i > 0) { this.t.splice(0, i); this.v.splice(0, i); }
  }
}

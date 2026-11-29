// Client OpenF1 minimal : file d'attente (respect du rate-limit), retries sur 429.
export const DEFAULT_BASE = (() => { try { return localStorage.getItem('openf1Base'); } catch { return null; } })() || 'https://api.openf1.org/v1';

export class OpenF1 {
  constructor(base = DEFAULT_BASE) {
    this.base = (base || DEFAULT_BASE).replace(/\/+$/, '');
    this.queue = Promise.resolve();
    this.minGapMs = 380;          // ~2,6 req/s max (limite publique ≈ 3 req/s)
    this.last = 0;
  }

  /**
   * @param {string} endpoint ex. 'location'
   * @param {Array<string|[string,string|number]>} filters
   *   - ['driver_number', 44] -> driver_number=44
   *   - 'date>2025-07-06T14:00:00Z' -> passé tel quel (opérateurs OpenF1)
   */
  get(endpoint, filters = []) {
    const qs = filters.map(f => {
      if (Array.isArray(f)) return `${f[0]}=${encodeURIComponent(f[1])}`;
      const m = f.match(/^([a-z_]+)(>=|<=|>|<)(.*)$/);
      return m ? `${m[1]}${m[2]}${encodeURIComponent(m[3])}` : f;
    }).join('&');
    const url = `${this.base}/${endpoint}${qs ? '?' + qs : ''}`;
    const run = async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const wait = this.last + this.minGapMs - Date.now();
        if (wait > 0) await sleep(wait);
        this.last = Date.now();
        let res;
        try { res = await fetch(url); }
        catch (e) { if (attempt === 4) throw e; await sleep(1000 * 2 ** attempt); continue; }
        if (res.status === 429 || res.status >= 500) { await sleep(1500 * 2 ** attempt); continue; }
        if (res.status === 404) return [];                 // OpenF1 : "No results found"
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          throw new Error(`OpenF1 ${res.status} sur /${endpoint} ${txt.slice(0, 160)}`);
        }
        const data = await res.json();
        return Array.isArray(data) ? data : [];
      }
      throw new Error(`OpenF1 : trop de requêtes refusées sur /${endpoint}`);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const iso = ms => new Date(ms).toISOString();
export const ts = s => (s ? Date.parse(s) : NaN);

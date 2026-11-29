// Modèle d'estimation : puissances ICE / MGU-K, état de charge batterie, accélérations, aileron.
// ⚠ Aucune API publique ne diffuse la puissance moteur, la puissance batterie ni l'état de charge :
// ces valeurs sont ESTIMÉES à partir de vitesse, régime, rapport, accélérateur, frein.

export function puParams(year) {
  if (year >= 2026) {
    return {
      era: '2026', iceMaxKw: 400, mgukMaxKw: 350, esMJ: 4.0, rpmLo: 4000, rpmHi: 12000,
      // Réduction réglementaire de la puissance MGU-K au-delà de 290 km/h (règlement 2026)
      mgukCap(v) {
        if (v <= 290) return 350;
        if (v <= 340) return Math.max(0, 1800 - 5 * v);
        if (v <= 345) return Math.max(0, 6900 - 20 * v);
        return 0;
      },
      superClip: true,
    };
  }
  return {
    era: '2014-2025', iceMaxKw: 600, mgukMaxKw: 120, esMJ: 4.0, rpmLo: 6000, rpmHi: 12500,
    mgukCap: () => 120, superClip: false,
  };
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * Recalcule les grandeurs dérivées de toute la série car_data d'un pilote.
 * Chaque point v reçoit : ax (g), iceKw, essKw (+ déploiement / − récupération), soc (MJ), socPct.
 */
export function computeDerived(series, P) {
  const T = series.t, V = series.v;
  let soc = P.esMJ * 0.6, axEma = 0, prev = null, prevT = 0;
  for (let i = 0; i < T.length; i++) {
    const s = V[i], t = T[i];
    const dt = prev ? (t - prevT) / 1000 : 0;
    if (!prev || dt > 4 || dt <= 0) { soc = P.esMJ * 0.6; axEma = 0; }
    else {
      const ax = ((s.speed - prev.speed) / 3.6) / dt / 9.81;
      axEma = axEma + 0.45 * (clamp(ax, -6.5, 3) - axEma);
    }
    const th = clamp(s.throttle ?? 0, 0, 100), brk = (s.brake ?? 0) > 0, v = s.speed ?? 0;
    const rpmF = s.rpm == null ? 0.9                // régime absent (flux synchro) : valeur typique
      : clamp(0.35 + 0.65 * (s.rpm - P.rpmLo) / (P.rpmHi - P.rpmLo), 0.2, 1);
    let ice = brk ? 0 : P.iceMaxKw * (th / 100) * rpmF;
    let ess = 0;                                   // kW, + = déploiement vers les roues
    const cap = P.mgukCap(v);
    // gestion d'énergie : le déploiement diminue quand la batterie se vide (réserve ~10 %)
    const budget = clamp((soc / P.esMJ - 0.1) / 0.3, 0, 1);
    if (!brk && th >= 95) ess = cap * budget;
    else if (!brk && th > 50) ess = cap * 0.6 * (th - 50) / 45 * budget;
    else if (brk && v > 60) ess = -P.mgukMaxKw;     // récupération au freinage
    else if (th <= 50 && v > 60) ess = -0.4 * P.mgukMaxKw; // lever de pied / mi-gaz en courbe
    if (P.superClip && !brk && th >= 95 && cap < 200 && soc < 0.7 * P.esMJ) {
      ess = -Math.min(150, ice * 0.35);              // « super-clipping » : l'ICE recharge en fin de ligne droite
    }
    if (dt > 0 && dt <= 4) {
      soc = clamp(soc - ess * dt / 1000, 0, P.esMJ); // kW·s = kJ -> MJ
      if (soc <= 0 && ess > 0) ess = 0;
      if (soc >= P.esMJ && ess < 0) ess = 0;
    }
    s.ax = axEma; s.iceKw = ice; s.essKw = ess; s.soc = soc; s.socPct = 100 * soc / P.esMJ;
    prev = s; prevT = t;
  }
}

/** Accélération latérale (g) via le rayon de courbure de la trajectoire (unités OpenF1 ≈ 0,1 m). */
export function lateralG(locSeries, t, speedKmh, unitM = 0.1) {
  let i = locSeries.idx(t);
  if (i + 2 >= locSeries.length) i = locSeries.length - 3;     // tête de flux (synchro) : points passés
  if (i < 2) return 0;
  const a = locSeries.v[i - 2], b = locSeries.v[i], c = locSeries.v[i + 2];
  const ab = Math.hypot(b.x - a.x, b.y - a.y) * unitM;
  const bc = Math.hypot(c.x - b.x, c.y - b.y) * unitM;
  const ca = Math.hypot(a.x - c.x, a.y - c.y) * unitM;
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const area2 = Math.abs(cross) * unitM * unitM;
  if (ab < 1 || bc < 1 || area2 < 1e-6) return 0;
  const k = 2 * area2 / (ab * bc * ca);            // courbure 1/R
  const v = speedKmh / 3.6;
  return Math.sign(cross) * clamp(v * v * k / 9.81, 0, 6.5);
}

/** État de l'aileron arrière : DRS (≤ 2025) ou aéro active X/Z-mode (2026). */
export function wingState(s, year) {
  const drs = s?.drs ?? 0;
  if ([10, 12, 14].includes(drs)) return { open: true, label: year >= 2026 ? 'Ouvert (X)' : 'DRS ouvert', est: false };
  if (year >= 2026) {
    const open = (s?.throttle ?? 0) >= 95 && (s?.speed ?? 0) >= 230 && !((s?.brake ?? 0) > 0);
    return { open, label: open ? 'Ouvert (X)' : 'Fermé (Z)', est: true };
  }
  if (drs === 8) return { open: false, label: 'DRS dispo', est: false };
  return { open: false, label: 'Fermé', est: false };
}

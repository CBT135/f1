#!/usr/bin/env python3
"""Exporte une session F1 pour la page web, en s'appuyant sur f1-race-replay.

Le chargement FastF1 et l'extraction de la télémétrie par pilote réutilisent le code du
projet IAmTomShaw/f1-race-replay (sous-module vendor/f1-race-replay) :
  - src.f1_data.load_session        -> session FastF1 (télémétrie + météo)
  - src.f1_data._process_single_driver -> x, y, distance, tour, pneu, vitesse, rapport, DRS,
                                         accélérateur, frein pour chaque pilote
  - src.f1_data.get_driver_colors / get_circuit_rotation

Ce script ajoute ce dont la page a besoin : rééchantillonnage léger (4 Hz), classement,
écarts au 1er et au pilote devant (calculés en temps, à distance égale), régime moteur,
tracé du circuit, tableau des tours/pneus, et l'écriture de fichiers JSON compacts :

  data/sessions/<id>/session.json   méta, pilotes, tracé, tours/pneus
  data/sessions/<id>/positions.json x, y, position, écarts de tous les pilotes
  data/sessions/<id>/tel/<CODE>.json vitesse, régime, rapport, accélérateur, frein, DRS
  data/index.json                   liste des sessions disponibles

Usage :
  python python/export_session.py 2025 "Silverstone"            # course
  python python/export_session.py 2026 5 --session Q            # qualifs, manche 5
Compte F1TV requis par FastF1 (variables F1_USERNAME / F1_PASSWORD ou
`python -m fastf1 auth f1tv --authenticate`).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from multiprocessing import Pool, cpu_count
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FRR_DEFAULT = ROOT / "vendor" / "f1-race-replay"
SESSION_NAMES = {"R": "Course", "S": "Sprint", "Q": "Qualifications", "SQ": "Qualifs sprint",
                 "FP1": "Essais libres 1", "FP2": "Essais libres 2", "FP3": "Essais libres 3"}


# ----------------------------------------------------------------------------- calculs purs
def _prev(timeline, t, v):
    """Valeur « en escalier » (dernière connue) de v(t) sur la timeline."""
    idx = np.searchsorted(t, timeline, side="right") - 1
    return v[np.clip(idx, 0, len(v) - 1)]


def build_export(raw: dict, hz: float = 4.0, lap_length: float | None = None):
    """raw : {code: dict(t, x, y, dist, lap, speed, gear, drs, throttle, brake[, rpm_t, rpm])}
    t en secondes de session ; dist = distance dans le tour (m), comme f1-race-replay.
    Retourne (n, positions, telemetry, t_min)."""
    codes = sorted(raw)
    t_min = min(float(np.min(raw[c]["t"])) for c in codes)
    t_max = max(float(np.max(raw[c]["t"])) for c in codes)
    timeline = np.arange(0.0, t_max - t_min + 1e-9, 1.0 / hz)
    n = len(timeline)

    if lap_length is None:   # longueur du tour : médiane des distances max par tour
        maxima = []
        for c in codes:
            d, lp = raw[c]["dist"], raw[c]["lap"]
            for L in np.unique(lp):
                m = d[lp == L]
                if len(m) > 20:
                    maxima.append(float(m.max()))
        lap_length = float(np.median(maxima)) if maxima else 5000.0

    prog, present, xs, ys, laps, last_t = {}, {}, {}, {}, {}, {}
    tel = {}
    for c in codes:
        r = raw[c]
        t = np.asarray(r["t"], float) - t_min
        o = np.argsort(t)
        t = t[o]
        lap = np.asarray(r["lap"], float)[o]
        p_raw = np.maximum.accumulate((lap - 1) * lap_length + np.asarray(r["dist"], float)[o])
        prog[c] = (t, p_raw)
        present[c] = (timeline >= t[0] - 1) & (timeline <= t[-1] + 1)
        xs[c] = np.interp(timeline, t, np.asarray(r["x"], float)[o])
        ys[c] = np.interp(timeline, t, np.asarray(r["y"], float)[o])
        laps[c] = _prev(timeline, t, lap)
        last_t[c] = t[-1]
        g = lambda k, step=False: (_prev(timeline, t, np.asarray(r[k], float)[o]) if step
                                   else np.interp(timeline, t, np.asarray(r[k], float)[o]))
        tel[c] = {
            "s": np.round(g("speed")).astype(int),
            "g": np.round(g("gear", True)).astype(int),
            "th": np.clip(np.round(g("throttle")), 0, 100).astype(int),
            "b": (g("brake", True) > 0.5).astype(int),
            "d": np.round(g("drs", True)).astype(int),
        }
        if r.get("rpm") is not None and len(r["rpm"]):
            rt = np.asarray(r["rpm_t"], float) - t_min
            ro = np.argsort(rt)
            tel[c]["r"] = np.round(np.interp(timeline, rt[ro], np.asarray(r["rpm"], float)[ro])).astype(int)

    # progression de course interpolée sur la timeline
    P = np.vstack([np.interp(timeline, *prog[c]) for c in codes])            # (K, n)
    alive = np.vstack([present[c] for c in codes])
    # classement : pilotes présents d'abord, puis par progression décroissante
    key = P + np.where(alive, 1e9, 0)
    order = np.argsort(-key, axis=0)                                          # (K, n)
    position = np.empty_like(order)
    position[order, np.arange(n)] = np.arange(1, len(codes) + 1)[:, None]

    # temps de passage : T[i][k][j] = instant où k a atteint la progression de i à j
    reach = np.empty((len(codes), len(codes), n))
    for k, c in enumerate(codes):
        tk, pk = prog[c]
        pk_u, idx = np.unique(pk, return_index=True)
        tk_u = tk[idx]
        for i in range(len(codes)):
            reach[i, k] = np.interp(P[i], pk_u, tk_u, left=np.nan, right=np.inf)
    with np.errstate(all="ignore"):
        first = np.nanmin(reach, axis=1)                                      # (K, n)
    gap_lead = timeline[None, :] - first
    ahead_idx = np.where(position > 1, order[np.clip(position - 2, 0, None), np.arange(n)[None, :]], -1)
    gap_ahead = np.full_like(gap_lead, np.nan)
    for i in range(len(codes)):
        m = ahead_idx[i] >= 0
        gap_ahead[i, m] = timeline[m] - reach[i, ahead_idx[i, m], np.arange(n)[m]]

    lead_P = np.max(np.where(alive, P, -np.inf), axis=0)
    positions = {}
    for i, c in enumerate(codes):
        ok = alive[i]
        lapped_lead = np.floor((lead_P - P[i]) / lap_length).astype(int)
        ahead_P = np.where(ahead_idx[i] >= 0, P[np.clip(ahead_idx[i], 0, None), np.arange(n)], P[i])
        lapped_ahead = np.floor((ahead_P - P[i]) / lap_length).astype(int)

        def enc(gap, lapped):
            out = []
            for j in range(n):
                if not ok[j] or not np.isfinite(gap[j]):
                    out.append(None)
                elif lapped[j] >= 1:
                    out.append(-int(lapped[j]))
                else:
                    out.append(int(round(max(0.0, gap[j]) * 1000)))
            return out

        positions[c] = {
            "x": [int(round(v)) if a else None for v, a in zip(xs[c], ok)],
            "y": [int(round(v)) if a else None for v, a in zip(ys[c], ok)],
            "p": [int(v) for v in position[i]],
            "gl": enc(gap_lead[i], lapped_lead),
            "ga": enc(gap_ahead[i], lapped_ahead),
        }
        for k in tel[c]:
            tel[c][k] = [int(v) if a else None for v, a in zip(tel[c][k], ok)]
    return n, positions, tel, t_min, lap_length


# ----------------------------------------------------------------------------- FastF1 / f1-race-replay
def load_with_frr(frr: Path, year: int, rnd, stype: str, cache: Path):
    sys.path.insert(0, str(frr))
    import fastf1
    import pandas as pd
    globals()["pd"] = pd
    from src.f1_data import load_session, _process_single_driver, get_driver_colors, get_circuit_rotation

    cache.mkdir(parents=True, exist_ok=True)
    fastf1.Cache.enable_cache(str(cache))
    session = load_session(year, rnd, stype)
    if session is None:
        raise SystemExit("Impossible de charger la session (compte F1TV ? manche ?).")

    codes = {num: session.get_driver(num)["Abbreviation"] for num in session.drivers}
    args = [(num, session, codes[num]) for num in session.drivers]
    with Pool(processes=max(1, min(cpu_count(), len(args)))) as pool:
        results = [r for r in pool.map(_process_single_driver, args) if r]

    raw = {}
    for r in results:
        d = r["data"]
        raw[r["code"]] = {k: np.asarray(d[k]) for k in ("t", "x", "y", "dist", "lap", "speed", "gear",
                                                       "drs", "throttle", "brake")}
    # régime moteur (non extrait par f1-race-replay) : car_data FastF1
    for num, code in codes.items():
        if code in raw:
            try:
                cd = session.car_data[num]
                raw[code]["rpm_t"] = cd["SessionTime"].dt.total_seconds().to_numpy()
                raw[code]["rpm"] = cd["RPM"].to_numpy()
            except Exception as e:  # noqa: BLE001
                print(f"  régime indisponible pour {code} : {e}")

    colors = {}
    try:
        colors = {c: "#{:02X}{:02X}{:02X}".format(*rgb) for c, rgb in get_driver_colors(session).items()}
    except Exception as e:  # noqa: BLE001
        print("couleurs indisponibles :", e)
    try:
        rotation = float(get_circuit_rotation(session))
    except Exception:  # noqa: BLE001
        rotation = 0.0

    drivers = []
    for num, code in codes.items():
        info = session.get_driver(num)
        drivers.append({
            "code": code, "num": str(info.get("DriverNumber", num)), "name": str(info.get("FullName", code)),
            "team": str(info.get("TeamName", "")), "color": colors.get(code) or ("#" + str(info.get("TeamColor", "888888"))),
            "headshot": str(info.get("HeadshotUrl", "") or ""),
        })

    fastest = session.laps.pick_fastest()
    tel = fastest.get_telemetry()
    step = max(1, len(tel) // 900)
    track = {"x": [int(v) for v in tel["X"].to_numpy()[::step]], "y": [int(v) for v in tel["Y"].to_numpy()[::step]]}

    laps_tbl = {}
    from src.lib.tyres import get_tyre_compound_int
    for _, lap in session.laps.iterrows():
        code = lap["Driver"]
        if code not in raw or pd.isna(lap["LapStartTime"]) or pd.isna(lap["LapNumber"]):
            continue
        life = lap["TyreLife"]
        laps_tbl.setdefault(code, []).append([
            int(lap["LapNumber"]), lap["LapStartTime"].total_seconds(),
            get_tyre_compound_int("" if pd.isna(lap["Compound"]) else str(lap["Compound"])),
            0 if pd.isna(life) else int(life),
        ])

    ev = session.event
    meta = {
        "year": int(year), "round": int(ev["RoundNumber"]), "event": str(ev["EventName"]),
        "country": str(ev.get("Country", "")), "location": str(ev.get("Location", "")),
        "session": stype, "session_name": SESSION_NAMES.get(stype, stype),
        "date": str(session.date.date()) if getattr(session, "date", None) is not None else "",
        "rotation": rotation, "drivers": drivers, "track": track,
        "total_laps": int(getattr(session, "total_laps", 0) or max((int(l[0]) for v in laps_tbl.values() for l in v), default=0)),
    }
    return raw, meta, laps_tbl


def write_export(out_root: Path, meta: dict, raw: dict, laps_tbl: dict, hz: float):
    sid = f"{meta['year']}-{meta['round']:02d}-{meta['session']}"
    n, positions, tel, t_min, L = build_export(raw, hz)
    meta = dict(meta, id=sid, hz=hz, n=n, lap_length_m=round(L, 1),
                laps={c: [[l, round(t - t_min, 2), comp, life] for l, t, comp, life in sorted(v)] for c, v in laps_tbl.items()},
                exported=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                source="FastF1 via IAmTomShaw/f1-race-replay")
    d = out_root / "sessions" / sid
    (d / "tel").mkdir(parents=True, exist_ok=True)
    dump = lambda p, o: p.write_text(json.dumps(o, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    dump(d / "session.json", meta)
    dump(d / "positions.json", positions)
    for c, v in tel.items():
        dump(d / "tel" / f"{c}.json", v)

    idx_p = out_root / "index.json"
    idx = json.loads(idx_p.read_text(encoding="utf-8")) if idx_p.exists() else []
    idx = [e for e in idx if e.get("id") != sid]
    idx.append({k: meta[k] for k in ("id", "year", "round", "event", "session", "session_name", "date")})
    idx.sort(key=lambda e: (e["year"], e["round"], e["session"]), reverse=True)
    idx_p.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")
    size = sum(f.stat().st_size for f in d.rglob("*.json")) / 1e6
    print(f"✔ {sid} écrit dans {d} ({size:.1f} Mo, {n} échantillons à {hz} Hz)")
    return sid


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("year", type=int)
    ap.add_argument("round", help="numéro de manche ou nom du Grand Prix")
    ap.add_argument("--session", default="R", help="R, S, Q, SQ, FP1, FP2, FP3 (défaut R)")
    ap.add_argument("--hz", type=float, default=4.0, help="fréquence d'export (défaut 4 Hz)")
    ap.add_argument("--frr", type=Path, default=Path(os.environ.get("FRR_PATH", FRR_DEFAULT)),
                    help="dossier de f1-race-replay (défaut vendor/f1-race-replay)")
    ap.add_argument("--out", type=Path, default=ROOT / "data")
    ap.add_argument("--cache", type=Path, default=ROOT / ".fastf1-cache")
    a = ap.parse_args()
    if not (a.frr / "src" / "f1_data.py").exists():
        raise SystemExit(f"f1-race-replay introuvable dans {a.frr} : `git submodule update --init` ou --frr")
    rnd = int(a.round) if str(a.round).isdigit() else a.round
    raw, meta, laps_tbl = load_with_frr(a.frr, a.year, rnd, a.session.upper(), a.cache)
    write_export(a.out, meta, raw, laps_tbl, a.hz)


if __name__ == "__main__":
    main()

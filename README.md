# F1 Live — Hamilton & Leclerc

Page web qui affiche le circuit **vu de dessus** avec la position de tous les pilotes (pastille couleur équipe + étiquette du nom), et sur le **tiers droit** deux panneaux télémétrie :

- **en haut : Lewis Hamilton (#44)**
- **en bas : Charles Leclerc (#16)**

Pour chacun : position, vitesse, rapport engagé + régime, accélérateur / frein, accélérations longitudinale et latérale (cercle des g), puissance moteur thermique, puissance batterie (déploiement / récupération), énergie restante dans la batterie, position de l'aileron arrière, type de pneus et nombre de tours dessus, écart au premier, au pilote devant et au pilote derrière.

👉 Page publiée : **https://cbt135.github.io/f1/** (après activation de GitHub Pages, voir plus bas)

## Modes

| Mode | Source | Remarque |
|---|---|---|
| **Replay** | API publique [OpenF1](https://openf1.org) (2023 → aujourd'hui) | Gratuit, sans compte. Choisir saison + session puis « Charger ». Lecture ×1 à ×16, barre de temps, ←/→ = ±10 s, espace = pause. |
| **Live** | OpenF1 `session_key=latest` | Le temps réel OpenF1 est **payant** (compte « sponsor »), et OpenF1 indique que les flux `/location`, `/car_data` et `/intervals` ne sont actuellement publiés qu'après la session. Utiliser le relais Python avec ses identifiants. |
| **Démo** | Course simulée dans le navigateur | Fonctionne hors-ligne, pour tester l'affichage. |

Liens directs : `?mode=demo`, `?year=2025&session=<session_key>`.

## D'où viennent les valeurs ?

| Grandeur | Source |
|---|---|
| Positions sur la carte | OpenF1 `/location` (≈ 3,7 Hz), interpolées |
| Tracé du circuit | trajectoire du meilleur tour de la session |
| Vitesse, rapport, régime, accélérateur, frein, DRS | OpenF1 `/car_data` (≈ 3,7 Hz) |
| Position, écarts 1er / devant | OpenF1 `/position`, `/intervals` (courses et sprints uniquement) |
| Écart derrière | intervalle du pilote classé juste derrière |
| Pneus et tours dessus | OpenF1 `/stints` + `/laps` (`tyre_age_at_start + tours du relais`) |
| Accélération longitudinale | dérivée de la vitesse, lissée |
| Accélération latérale | v² / R, rayon de courbure calculé sur la trajectoire |
| **Puissance ICE, puissance MGU-K, énergie batterie** | **estimées** (`js/physics.js`) — non diffusées par la F1 |
| **Aileron arrière 2026 (X/Z-mode)** | **estimé** si le champ `drs` ne le renseigne pas (plein gaz, > 230 km/h, sans frein) |

Les valeurs estimées sont repérées par « est. » ou « * » dans l'interface.

Hypothèses du modèle énergie (modifiables dans `js/physics.js`) :

- **2026** : ICE 400 kW, MGU-K 350 kW, batterie 4 MJ utiles, réduction de la puissance MGU-K au-delà de 290 km/h (0 à 345 km/h), « super-clipping » en fin de ligne droite.
- **2023-2025** : ICE ≈ 600 kW, MGU-K 120 kW, 4 MJ.
- Déploiement à pleine charge, réduit quand la batterie se vide (réserve ≈ 10 %) ; récupération au freinage (puissance max MGU-K) et au lever de pied.

## Lancer en local / live avec le relais Python

```bash
# Windows (PowerShell)
$env:OPENF1_USERNAME="mon_login"; $env:OPENF1_PASSWORD="mon_mot_de_passe"
python python/relay.py
# → ouvrir http://localhost:8000, ⚙ Réglages → URL de l'API = http://localhost:8000/api
```

Le relais (bibliothèque standard Python uniquement) sert la page, obtient et renouvelle le jeton OAuth2 OpenF1, et met en cache les plages historiques. Sans identifiants, il fonctionne en accès public.

Sans relais, un simple `python -m http.server` à la racine suffit pour Replay et Démo.

## Publier sur GitHub Pages

Le workflow `.github/workflows/pages.yml` publie la page à chaque push sur `main`. Si la première exécution échoue : **Settings → Pages → Source : GitHub Actions**, puis relancer le workflow (onglet Actions).

## Structure

```
index.html          page (carte 2/3, panneaux 1/3)
css/style.css
js/app.js           orchestration, lecture, UI
js/api.js           client OpenF1 (file d'attente, anti rate-limit, retries)
js/providers.js     Replay / Live + magasin de données
js/series.js        séries temporelles (recherche, interpolation)
js/physics.js       modèle ICE / MGU-K / batterie, g latéraux, aileron
js/track.js         carte SVG + étiquettes pilotes
js/panel.js         panneau télémétrie pilote
js/sim.js           mode Démo
python/relay.py     relais local OpenF1 (auth live + cache)
```

Pilotes suivis modifiables dans ⚙ Réglages (numéros haut / bas).

Données : OpenF1 (projet non officiel, sans lien avec la Formule 1).

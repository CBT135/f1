# F1 Live — Hamilton & Leclerc

Page web qui affiche le circuit **vu de dessus** avec la position de tous les pilotes (pastille couleur équipe + étiquette du nom), et sur le **tiers droit** deux panneaux télémétrie :

- **en haut : Lewis Hamilton (HAM)**
- **en bas : Charles Leclerc (LEC)**

Pour chacun : position, vitesse, rapport engagé + régime, accélérateur / frein, accélérations longitudinale et latérale (cercle des g), puissance moteur thermique, puissance batterie (déploiement / récupération), énergie restante, position de l'aileron arrière, type de pneus et nombre de tours dessus, écart au premier, au pilote devant et au pilote derrière.

Les données viennent de **[f1-race-replay](https://github.com/IAmTomShaw/f1-race-replay)** (Tom Shaw, licence MIT), inclus comme sous-module dans `vendor/f1-race-replay`, qui s'appuie sur la bibliothèque **FastF1**.

👉 Page publiée : **https://cbt135.github.io/f1/**

## ⚠ Compte F1TV

f1-race-replay est gratuit, mais depuis octobre 2026 la F1 exige une authentification pour ses données : FastF1 (et donc f1-race-replay) demande un compte **F1TV Access** (ou supérieur). Sans ce compte, aucune session ne peut être chargée — seul le mode Démo fonctionne.

## Trois modes

| Mode | Comment | Où |
|---|---|---|
| **Session (f1-race-replay)** | Sessions exportées en JSON dans `data/`, rejouées dans le navigateur (×1 à ×16, barre de temps, ←/→ ±10 s, espace = pause). | Partout, y compris sur iPhone via GitHub Pages |
| **Synchro appli f1-race-replay** | La page suit en direct l'appli de bureau f1-race-replay (son flux `--telemetry`), via `python/bridge.py`. | Sur le PC qui fait tourner l'appli |
| **Démo** | Course simulée, aucune donnée réelle. | Partout |

### Ajouter une session — depuis GitHub (recommandé)

1. **Settings → Secrets and variables → Actions** : créer `F1_USERNAME` et `F1_PASSWORD` (identifiants F1TV).
2. **Actions → « Exporter une session » → Run workflow** : saison, manche (numéro ou nom, ex. `Monza`), session (`R`, `S`, `Q`…).
3. Le workflow charge la session avec f1-race-replay, écrit `data/sessions/<id>/`, committe et republie la page.

### Ajouter une session — depuis le PC

```bash
git clone --recurse-submodules https://github.com/cbt135/f1 && cd f1
pip install -r python/requirements.txt
python -m fastf1 auth f1tv --authenticate      # connexion F1TV (une fois, jeton ~4 jours)
python python/export_session.py 2025 Silverstone           # course
python python/export_session.py 2026 5 --session Q         # qualifs de la manche 5
git add data && git commit -m "Données" && git push
```

Une course fait ≈ 10–20 Mo de JSON (positions à 4 Hz, `--hz` pour changer).

### Synchro avec l'appli de bureau

```bash
# terminal 1 — le pont (sert aussi la page)
python python/bridge.py --year 2025 --event "GP de Grande-Bretagne"
# terminal 2 — l'appli f1-race-replay (dépendances : vendor/f1-race-replay/requirements.txt)
cd vendor/f1-race-replay && python main.py --telemetry
# → ouvrir http://localhost:8765 ; pause, vitesse, retour arrière se pilotent dans l'appli
```

## D'où viennent les valeurs ?

| Grandeur | Source |
|---|---|
| Positions, tracé, rotation du circuit | f1-race-replay (`_process_single_driver`, `get_circuit_rotation`), tracé = meilleur tour |
| Vitesse, rapport, accélérateur, frein, DRS, tour, pneu, âge du pneu | f1-race-replay / FastF1 |
| Régime moteur | FastF1 `car_data` (export uniquement, absent du flux de synchro) |
| Classement | progression en course (tour + distance), comme f1-race-replay |
| Écarts 1er / devant / derrière | export : différence de temps de passage au même point ; synchro : distance ÷ vitesse (*) |
| Accélération longitudinale | dérivée de la vitesse, lissée |
| Accélération latérale | v² / R, rayon de courbure de la trajectoire |
| **Puissance ICE, puissance MGU-K, énergie batterie** | **estimées** (`js/physics.js`) — non diffusées par la F1 |
| **Aileron arrière 2026 (X/Z-mode)** | **estimé** quand le DRS n'est pas renseigné |

Les valeurs estimées sont repérées par « est. » ou « * ».

Modèle énergie (modifiable dans `js/physics.js`) :
- **2026** : ICE 400 kW, MGU-K 350 kW, batterie 4 MJ utiles, puissance MGU-K réduite au-delà de 290 km/h (nulle à 345 km/h), « super-clipping » en fin de ligne droite.
- **2014-2025** : ICE ≈ 600 kW, MGU-K 120 kW, 4 MJ.

## Structure

```
index.html, css/style.css
js/app.js            orchestration, lecture, UI
js/sources.js        sessions exportées + synchro f1-race-replay
js/store.js          magasin de données (clé = code pilote)
js/series.js         séries temporelles (recherche, interpolation)
js/physics.js        modèle ICE / MGU-K / batterie, g latéraux, aileron
js/track.js          carte SVG + étiquettes
js/panel.js          panneau télémétrie pilote
js/sim.js            mode Démo
python/export_session.py  export JSON via f1-race-replay
python/bridge.py          pont TCP 9999 (f1-race-replay --telemetry) → navigateur (SSE)
vendor/f1-race-replay     sous-module IAmTomShaw/f1-race-replay
data/                     sessions exportées (index.json)
.github/workflows/        export.yml (export + republication), pages.yml
```

Pilotes suivis modifiables dans ⚙ Réglages (codes haut / bas, ex. `VER` / `NOR`).

Projet non officiel, sans lien avec la Formule 1.

# F1 Live — Hamilton & Leclerc

Page web qui affiche le circuit **vu de dessus** avec la position de tous les pilotes (pastille couleur équipe + étiquette du nom), et sur le **tiers droit** deux panneaux télémétrie :

- **en haut : Lewis Hamilton (HAM)**
- **en bas : Charles Leclerc (LEC)**

Disposition : **colonne de gauche** = vidéo du replay + classement de tous les pilotes (tour en cours / nombre de tours, écarts, pneu) ; **centre** = carte ; **droite** = panneaux pilotes.

## Vidéo du replay

Dans le cadre en haut à gauche : **📁 Choisir un fichier vidéo** (fichier de ton PC ou téléphone, lu localement, jamais envoyé) ou **coller un lien YouTube**.
Pour la caler : amène la vidéo sur le même instant que la carte (ex. extinction des feux), puis **🔗 Caler**. Ensuite la page pilote la vidéo : lecture, pause, vitesse (×16 max pour un fichier, ×2 max pour YouTube — au-delà, images fixes recalées), sauts dans la barre de temps. Réglage fin ±1 s / ±5 s, ✋ pour libérer la vidéo. Le calage (et le lien YouTube) est mémorisé par session.
Aucune vidéo de course complète n'est diffusée gratuitement : les résumés officiels YouTube sont montés (le calage ne vaut que par séquence).

Pour chacun : position, vitesse, rapport engagé + régime, accélérateur / frein, accélérations longitudinale et latérale (cercle des g), puissance moteur thermique, puissance batterie (déploiement / récupération), énergie restante, position de l'aileron arrière, type de pneus et nombre de tours dessus, écart au premier, au pilote devant et au pilote derrière.

Deux sources de données :

- **OpenF1, en différé — gratuit, sans compte** (mode par défaut). Toutes les sessions depuis 2023 (essais, qualifs, sprint, course), disponibles peu après la fin de chaque session. La page interroge directement `api.openf1.org` : rien à installer.
- **[f1-race-replay](https://github.com/IAmTomShaw/f1-race-replay)** (Tom Shaw, licence MIT, sous-module `vendor/f1-race-replay`, basé sur FastF1) — nécessite un compte **F1TV Access** ou supérieur depuis que la F1 a protégé ses données (octobre 2026).

👉 Page publiée : **https://cbt135.github.io/f1/**

## Modes

| Mode | Compte | Comment |
|---|---|---|
| **Différé OpenF1** | aucun | Choisir saison + session puis « Charger ». Lecture ×1 à ×16, barre de temps, ←/→ ±10 s, espace = pause. |
| **Session exportée (f1-race-replay)** | F1TV | Sessions exportées en JSON dans `data/` (voir ci-dessous). |
| **Synchro appli f1-race-replay** | F1TV | La page suit l'appli de bureau via `python/bridge.py`. |
| **Démo** | aucun | Course simulée. |

Lien direct OpenF1 : `?year=2025&session=<session_key>`.

OpenF1 limite l'accès gratuit à environ 3 requêtes/s et 30/min : la page charge positions et télémétrie par tranches de 1 à 5 min ; après un saut dans la timeline, quelques secondes de chargement peuvent apparaître.

## f1-race-replay (compte F1TV)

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
| Positions, tracé | OpenF1 `/location` (tracé = meilleur tour) ou f1-race-replay (`_process_single_driver`, `get_circuit_rotation`), tracé = meilleur tour |
| Vitesse, régime, rapport, accélérateur, frein, DRS | OpenF1 `/car_data` ou f1-race-replay / FastF1 |
| Tour, pneu, nombre de tours du pneu | OpenF1 `/laps` + `/stints` ou FastF1 |
| Classement | OpenF1 `/position` ; f1-race-replay : progression (tour + distance) |
| Écarts 1er / devant / derrière | OpenF1 `/intervals` (courses et sprints) ; export f1-race-replay : différence de temps de passage au même point ; synchro : distance ÷ vitesse (*) |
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
js/openf1.js         différé OpenF1
js/api.js            client OpenF1 (file d'attente, anti rate-limit)
js/sources.js        sessions exportées + synchro f1-race-replay
js/store.js          magasin de données (clé = code pilote)
js/series.js         séries temporelles (recherche, interpolation)
js/physics.js        modèle ICE / MGU-K / batterie, g latéraux, aileron
js/track.js          carte SVG + étiquettes
js/panel.js          panneau télémétrie pilote
js/tower.js          classement (tour en cours / total, écarts, pneus)
js/video.js          lecteur vidéo calé sur la timeline (fichier local ou YouTube)
js/sim.js            mode Démo
python/export_session.py  export JSON via f1-race-replay
python/bridge.py          pont TCP 9999 (f1-race-replay --telemetry) → navigateur (SSE)
vendor/f1-race-replay     sous-module IAmTomShaw/f1-race-replay
data/                     sessions exportées (index.json)
.github/workflows/        export.yml (export + republication), pages.yml
```

Pilotes suivis modifiables dans ⚙ Réglages (codes haut / bas, ex. `VER` / `NOR`).

Projet non officiel, sans lien avec la Formule 1.

import { SessionProvider, BridgeProvider, listExported } from './sources.js';
import { OpenF1Provider, listSessions } from './openf1.js';
import { DemoProvider } from './sim.js';
import { TrackView } from './track.js';
import { DriverPanel } from './panel.js';
import { Tower } from './tower.js';
import { VideoPane } from './video.js';
import { puParams, computeDerived } from './physics.js';

const $ = id => document.getElementById(id);
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const onBridge = isLocal && location.port === '8765';
const DEFAULT_BRIDGE = onBridge ? `${location.origin}/stream` : 'http://localhost:8765/stream';
const cfg = Object.assign({ bridgeUrl: DEFAULT_BRIDGE, top: 'HAM', bottom: 'LEC' },
  JSON.parse(localStorage.getItem('f1cfg2') || '{}'));
const saveCfg = () => localStorage.setItem('f1cfg2', JSON.stringify(cfg));

const track = new TrackView($('track'));
const tower = new Tower($('tower'));
const video = new VideoPane($('video'));
const panels = [new DriverPanel($('panelTop')), new DriverPanel($('panelBottom'))];
let provider = null, store = null, P = puParams(2026);
let t = 0, playing = false, speed = 1, lastFrame = 0, carVer = new Map(), sessions = [];

function status(msg, cls = '') { const s = $('status'); s.textContent = msg || ''; s.className = 'status ' + cls; }

// ---------------------------------------------------------------- liste des sessions exportées
async function refreshSessions() {
  const sel = $('session'), mode = $('mode').value; sel.innerHTML = '';
  sel.style.display = ['session', 'openf1'].includes(mode) ? '' : 'none';
  $('year').style.display = mode === 'openf1' ? '' : 'none';
  if (mode === 'openf1') {
    try {
      status('Liste des sessions OpenF1…');
      sessions = [];
      sessions = await listSessions(+$('year').value);
      for (const s of sessions) {
        const d = new Date(s.date_start).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
        sel.add(new Option(`${d} · ${s.country_name} · ${s.session_name}`, s.session_key));
      }
      const race = sessions.find(s => s.session_type === 'Race');
      if (race) sel.value = race.session_key;
      status(sessions.length ? 'Sélectionne une session puis « Charger ».' : 'Aucune session terminée pour cette saison.');
    } catch (e) {
      status((e.blocked ? '' : 'Impossible de joindre OpenF1 : ') + e.message + ' Nouvel essai automatique dans 2 min.', 'warn');
      clearTimeout(refreshSessions.retry);
      refreshSessions.retry = setTimeout(() => { if ($('mode').value === 'openf1' && !sessions.length) refreshSessions(); }, 120000);
    }
    return;
  }
  if (mode !== 'session') return;
  sessions = await listExported();
  for (const s of sessions) sel.add(new Option(`${s.year} · ${s.event} · ${s.session_name}`, s.id));
  if (sessions.length) status('Sélectionne une session puis « Charger ».');
  else status('Aucune session exportée pour l’instant : lance l’action GitHub « Exporter une session » ou python/export_session.py (voir README). Le mode Démo fonctionne sans données.', 'warn');
}

// ---------------------------------------------------------------- chargement
async function load() {
  playing = false; $('play').textContent = '▶';
  const mode = $('mode').value, focus = [cfg.top, cfg.bottom].map(c => c.toUpperCase());
  try {
    if (provider?.es) provider.es.close();
    if (mode === 'demo') provider = new DemoProvider();
    else if (mode === 'bridge') provider = new BridgeProvider(cfg.bridgeUrl);
    else if (mode === 'openf1') {
      const s = sessions.find(x => String(x.session_key) === $('session').value);
      if (!s) return status('Choisis une session.', 'warn');
      provider = new OpenF1Provider(s);
    }
    else {
      if (!$('session').value) return status('Aucune session exportée à charger.', 'warn');
      provider = new SessionProvider($('session').value);
    }
    provider.onStatus = status;
    status(mode === 'bridge' ? `Connexion à ${cfg.bridgeUrl}…` : 'Chargement…');
    await provider.init(focus);
    store = provider.store; P = puParams(store.year); carVer.clear();
    $('sessionInfo').innerHTML = `<b>${store.title}</b>${store.subtitle}`;
    track.setup(store);
    panels.forEach((p, i) => p.setup(store, focus[i]));
    tower.setup(store);
    video.setSession(mode === 'openf1' ? `of1-${$('session').value}` : mode === 'session' ? `exp-${$('session').value}` : mode);
    t = provider.now ? provider.now() : store.t0;
    await provider.ensure(t, speed);
    status(mode === 'demo' ? 'Mode démo : course simulée, aucune donnée réelle.'
      : `Données ${mode === 'openf1' ? 'OpenF1' : 'FastF1 via f1-race-replay'}. « est. » et * = valeurs estimées (puissances, batterie${store.year >= 2026 ? ', aileron 2026' : ''}${mode === 'bridge' ? ', écarts' : ''}).`);
    playing = true; $('play').textContent = '❚❚';
  } catch (e) {
    console.error(e); status('Erreur : ' + e.message, 'err');
  }
}

// ---------------------------------------------------------------- boucle de rendu
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [s / 3600, (s % 3600) / 60, s % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':');
}
let scrubbing = false;
function frame(now) {
  const dt = lastFrame ? Math.min(250, now - lastFrame) : 0; lastFrame = now;
  if (store) {
    if (provider.now) t = provider.now();                   // synchro : l'appli de bureau pilote le temps
    else if (playing) t = Math.min(store.t1, t + dt * speed);
    provider.ensure(t, speed);
    for (const n of store.focus) {                         // modèle énergie quand de nouvelles données arrivent
      const s = store.car.get(n);
      if (s && s.ver !== carVer.get(n)) { computeDerived(s, P); carVer.set(n, s.ver); }
    }
    track.render(t);
    if (!frame.k || now - frame.k > 90) {                  // texte ≈ 11 Hz
      frame.k = now;
      panels.forEach(p => p.render(t, P));
      tower.render(t);
      const live = !!provider.now;                          // synchro : l'appli de bureau donne lecture/vitesse
      video.sync((t - store.t0) / 1000, live ? !provider.paused : playing && t < store.t1, live ? (provider.speed || 1) : speed);
      $('raceClock').textContent = fmtClock(t - store.t0);
      const order = store.order(t), leader = order[0] && store.lapAt(order[0].code, t);
      $('lapInfo').textContent = `Tour ${leader ? leader.lap : '–'} / ${store.totalLaps || '–'}`;
      if (!scrubbing) $('scrub').value = Math.round(1000 * (t - store.t0) / ((store.t1 - store.t0) || 1));
    }
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- UI
$('scrub').addEventListener('input', () => {
  scrubbing = true;
  if (store && !provider.now) t = store.t0 + (+$('scrub').value / 1000) * (store.t1 - store.t0);
});
$('scrub').addEventListener('change', () => { scrubbing = false; });
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? '❚❚' : '▶'; };
$('speed').onchange = e => { speed = +e.target.value; };
$('load').onclick = load;
$('mode').onchange = refreshSessions;
$('year').onchange = refreshSessions;
for (let y = new Date().getFullYear(); y >= 2023; y--) $('year').add(new Option(y, y));
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || !store || provider.now) return;
  if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
  if (e.code === 'ArrowRight') t = Math.min(store.t1, t + 10000);
  if (e.code === 'ArrowLeft') t = Math.max(store.t0, t - 10000);
});
$('settingsBtn').onclick = () => {
  $('bridgeUrl').value = cfg.bridgeUrl; $('drvTop').value = cfg.top; $('drvBottom').value = cfg.bottom; $('settings').showModal();
};
$('saveSettings').onclick = () => {
  cfg.bridgeUrl = $('bridgeUrl').value.trim() || DEFAULT_BRIDGE;
  cfg.top = ($('drvTop').value.trim() || 'HAM').toUpperCase(); cfg.bottom = ($('drvBottom').value.trim() || 'LEC').toUpperCase();
  saveCfg();
};

// paramètres d'URL : ?mode=demo | ?mode=bridge | ?session=<id>
const qp = new URLSearchParams(location.search);
if (qp.get('mode')) $('mode').value = qp.get('mode');
if (qp.get('year')) $('year').value = qp.get('year');
else if (onBridge) $('mode').value = 'bridge';
refreshSessions().then(() => {
  if (qp.get('session')) { $('session').value = qp.get('session'); load(); }
  else if (qp.get('mode') === 'demo' || $('mode').value === 'bridge') load();
});
requestAnimationFrame(frame);

// accès console pour le débogage : f1.store, f1.t
window.f1 = { get store() { return store; }, get t() { return t; }, get provider() { return provider; } };

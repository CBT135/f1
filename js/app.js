import { DEFAULT_BASE } from './api.js';
import { ReplayProvider, LiveProvider, listSessions } from './providers.js';
import { DemoProvider } from './sim.js';
import { TrackView } from './track.js';
import { DriverPanel } from './panel.js';
import { puParams, computeDerived } from './physics.js';

const $ = id => document.getElementById(id);
const cfg = Object.assign({ apiBase: DEFAULT_BASE, liveDelay: 20, top: 44, bottom: 16 },
  JSON.parse(localStorage.getItem('f1cfg') || '{}'));
const saveCfg = () => localStorage.setItem('f1cfg', JSON.stringify(cfg));

const track = new TrackView($('track'));
const panels = [new DriverPanel($('panel-44')), new DriverPanel($('panel-16'))];
let provider = null, store = null, P = puParams(2026);
let t = 0, playing = false, speed = 1, lastFrame = 0, carLen = new Map(), sessions = [];

function status(msg, cls = '') { const s = $('status'); s.textContent = msg || ''; s.className = 'status ' + cls; }

// ---------------------------------------------------------------- sélection de session
function initYears() {
  const y = $('year'), now = new Date().getFullYear();
  for (let a = now; a >= 2023; a--) y.add(new Option(a, a));
}
async function refreshSessions() {
  const sel = $('session'); sel.innerHTML = '';
  if ($('mode').value !== 'replay') { sel.disabled = true; $('year').disabled = true; return; }
  sel.disabled = false; $('year').disabled = false;
  try {
    status('Liste des sessions…');
    sessions = (await listSessions(cfg.apiBase, +$('year').value)).filter(s => Date.parse(s.date_end) < Date.now());
    for (const s of sessions) {
      const d = new Date(s.date_start).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
      sel.add(new Option(`${d} · ${s.country_name} · ${s.session_name}`, s.session_key));
    }
    const race = sessions.find(s => s.session_type === 'Race');
    if (race) sel.value = race.session_key;
    status(sessions.length ? 'Sélectionne une session puis « Charger ».' : 'Aucune session terminée pour cette saison.');
  } catch (e) { status('Impossible de joindre OpenF1 : ' + e.message + ' — essaie le mode Démo.', 'err'); }
}

// ---------------------------------------------------------------- chargement
async function load() {
  playing = false; $('play').textContent = '▶';
  const mode = $('mode').value, focus = [cfg.top, cfg.bottom];
  try {
    if (mode === 'demo') provider = new DemoProvider();
    else if (mode === 'live') provider = new LiveProvider(cfg.apiBase, cfg.liveDelay);
    else {
      const s = sessions.find(x => String(x.session_key) === $('session').value);
      if (!s) return status('Choisis une session.', 'warn');
      provider = new ReplayProvider(cfg.apiBase, s);
    }
    provider.onStatus = status;
    await provider.init(focus);
    store = provider.store; P = puParams(store.year); carLen.clear();
    $('sessionInfo').innerHTML = `<b>${store.title}</b>${store.subtitle}`;
    track.setup(store);
    panels.forEach((p, i) => { p.root.dataset.driver = focus[i]; p.setup(store, focus[i]); });
    t = mode === 'live' ? provider.now() : store.t0;
    status('Chargement de la télémétrie…');
    await provider.ensure(t, speed);
    status(mode === 'demo' ? 'Mode démo : course simulée, aucune donnée réelle.' :
      '* valeurs ICE / batterie / charge / aileron 2026 estimées par modèle (non diffusées par la FIA/F1).');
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
function frame(now) {
  const dt = lastFrame ? Math.min(250, now - lastFrame) : 0; lastFrame = now;
  if (store) {
    if ($('mode').value === 'live') t = provider.now();
    else if (playing) t = Math.min(store.t1, t + dt * speed);
    provider.ensure(t, speed);
    for (const n of store.focus) {                         // modèle énergie quand de nouvelles données arrivent
      const s = store.car.get(n);
      if (s && s.ver !== carLen.get(n)) { computeDerived(s, P); carLen.set(n, s.ver); }
    }
    track.render(t);
    if (!frame.k || now - frame.k > 90) {                  // texte ≈ 11 Hz
      frame.k = now;
      panels.forEach(p => p.render(t, P));
      $('raceClock').textContent = fmtClock(t - store.t0);
      const order = store.order(t), leader = order[0] && store.lapAt(order[0].num, t);
      $('lapInfo').textContent = `Tour ${leader ? leader.lap : '–'} / ${store.totalLaps || '–'}`;
      if (!scrubbing) $('scrub').value = Math.round(1000 * (t - store.t0) / ((store.t1 - store.t0) || 1));
    }
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- UI
let scrubbing = false;
$('scrub').addEventListener('input', () => {
  scrubbing = true;
  if (store && $('mode').value !== 'live') t = store.t0 + (+$('scrub').value / 1000) * (store.t1 - store.t0);
});
$('scrub').addEventListener('change', () => { scrubbing = false; });
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? '❚❚' : '▶'; };
$('speed').onchange = e => { speed = +e.target.value; };
$('load').onclick = load;
$('mode').onchange = () => { refreshSessions(); };
$('year').onchange = refreshSessions;
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || !store) return;
  if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
  if (e.code === 'ArrowRight') t = Math.min(store.t1, t + 10000);
  if (e.code === 'ArrowLeft') t = Math.max(store.t0, t - 10000);
});
$('settingsBtn').onclick = () => {
  $('apiBase').value = cfg.apiBase; $('liveDelay').value = cfg.liveDelay;
  $('drvTop').value = cfg.top; $('drvBottom').value = cfg.bottom; $('settings').showModal();
};
$('saveSettings').onclick = () => {
  cfg.apiBase = $('apiBase').value.trim() || DEFAULT_BASE; cfg.liveDelay = +$('liveDelay').value || 0;
  cfg.top = +$('drvTop').value || 44; cfg.bottom = +$('drvBottom').value || 16; saveCfg(); refreshSessions();
};

// paramètres d'URL : ?mode=demo | ?session=9999
const qp = new URLSearchParams(location.search);
initYears();
if (qp.get('mode')) $('mode').value = qp.get('mode');
if (qp.get('year')) $('year').value = qp.get('year');
refreshSessions().then(() => {
  if (qp.get('session')) { $('session').value = qp.get('session'); load(); }
  else if (qp.get('mode') === 'demo' || qp.get('mode') === 'live') load();
});
requestAnimationFrame(frame);
// accès console pour le débogage : f1.store, f1.t
window.f1 = { get store() { return store; }, get t() { return t; }, get provider() { return provider; } };

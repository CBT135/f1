// Lecteur vidéo du replay, calé sur la timeline de la page.
// Sources : un fichier vidéo du PC/téléphone (lu localement, jamais envoyé) ou une vidéo YouTube.
// Calage : on amène la vidéo sur l'instant affiché par la page puis « Caler » ; la page pilote
// ensuite la vidéo (lecture, pause, vitesse, sauts dans la barre de temps).

const LS = 'f1video:';

class HtmlAdapter {
  constructor(el) { this.el = el; this.maxRate = 16; }
  time() { return this.el.currentTime; }
  duration() { return this.el.duration || Infinity; }
  seek(s) { this.el.currentTime = s; }
  play() { this.el.play().catch(() => {}); }
  pause() { this.el.pause(); }
  paused() { return this.el.paused; }
  rate(r) { if (this.el.playbackRate !== r) this.el.playbackRate = r; }
  ready() { return this.el.readyState >= 1; }
  destroy() { this.el.pause(); if (this.el.src.startsWith('blob:')) URL.revokeObjectURL(this.el.src); this.el.remove(); }
}

class YouTubeAdapter {
  constructor(player) { this.p = player; this.maxRate = 2; this.ok = false; }
  time() { return this.p.getCurrentTime?.() ?? 0; }
  duration() { return this.p.getDuration?.() || Infinity; }
  seek(s) { this.p.seekTo(s, true); }
  play() { this.p.playVideo(); }
  pause() { this.p.pauseVideo(); }
  paused() { return this.p.getPlayerState?.() !== 1; }
  rate(r) { if (this.p.getPlaybackRate?.() !== r) this.p.setPlaybackRate(r); }
  ready() { return this.ok; }
  destroy() { this.p.destroy?.(); }
}

function youTubeId(url) {
  const m = String(url).match(/(?:youtu\.be\/|v=|\/embed\/|\/live\/|\/shorts\/)([\w-]{11})/);
  return m ? m[1] : (/^[\w-]{11}$/.test(url) ? url : null);
}

let ytApi = null;
function loadYouTubeApi() {
  if (ytApi) return ytApi;
  ytApi = new Promise(resolve => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
  });
  return ytApi;
}

const fmt = s => `${s < 0 ? '−' : '+'}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s) % 60)).padStart(2, '0')}`;

export class VideoPane {
  constructor(root) {
    this.root = root; this.player = null; this.offset = null; this.key = 'none'; this.lastSeek = 0;
    root.innerHTML = `
      <div class="vp-stage"><div class="vp-empty">
        <b>Vidéo du replay</b>
        <label class="vp-btn">📁 Choisir un fichier vidéo<input type="file" accept="video/*" hidden></label>
        <form class="vp-yt"><input type="url" placeholder="ou coller un lien YouTube"><button>OK</button></form>
        <small>Le fichier reste sur ton appareil. Une fois la vidéo chargée, amène-la sur le même instant que la carte, puis « Caler ».</small>
      </div></div>
      <div class="vp-bar" hidden>
        <button data-a="sync" title="La vidéo montre l'instant affiché par la carte">🔗 Caler</button>
        <button data-a="m5">−5 s</button><button data-a="m1">−1 s</button>
        <span class="vp-off">non calé</span>
        <button data-a="p1">+1 s</button><button data-a="p5">+5 s</button>
        <button data-a="unsync" title="Libérer la vidéo pour la déplacer à la main">✋</button>
        <button data-a="close" title="Fermer la vidéo">✕</button>
      </div>`;
    this.stage = root.querySelector('.vp-stage'); this.empty = root.querySelector('.vp-empty');
    this.bar = root.querySelector('.vp-bar'); this.offEl = root.querySelector('.vp-off');
    root.querySelector('input[type=file]').onchange = e => { const f = e.target.files[0]; if (f) this.openFile(f); e.target.value = ''; };
    root.querySelector('.vp-yt').onsubmit = e => { e.preventDefault(); this.openYouTube(e.target.querySelector('input').value.trim()); };
    this.bar.onclick = e => {
      const a = e.target.closest('button')?.dataset.a; if (!a) return;
      if (a === 'sync') this.calibrate();
      if (a === 'unsync') this.setOffset(null);
      if (a === 'close') this.close();
      const d = { m5: -5, m1: -1, p1: 1, p5: 5 }[a];
      if (d && this.offset != null) this.setOffset(this.offset + d);
    };
  }

  /** Identifiant de la session chargée : le calage et le lien YouTube sont mémorisés par session. */
  setSession(key) {
    this.key = key;
    const saved = JSON.parse(localStorage.getItem(LS + key) || 'null');
    if (saved?.yt && !(this.player instanceof HtmlAdapter)) this.openYouTube(saved.yt, saved.offset);
    else if (this.player) this.setOffset(saved?.offset ?? null);
  }
  save(extra = {}) {
    const prev = JSON.parse(localStorage.getItem(LS + this.key) || '{}');
    localStorage.setItem(LS + this.key, JSON.stringify({ ...prev, offset: this.offset, ...extra }));
  }

  mount(node) {
    this.player?.destroy(); this.player = null;
    this.stage.querySelectorAll('.vp-media').forEach(n => n.remove());
    this.empty.hidden = true; this.bar.hidden = false;
    node.classList.add('vp-media'); this.stage.appendChild(node);
  }

  openFile(file) {
    const v = document.createElement('video');
    v.src = URL.createObjectURL(file); v.controls = true; v.playsInline = true; v.preload = 'auto';
    this.mount(v); this.player = new HtmlAdapter(v);
    this.save({ yt: null });
    this.setOffset(JSON.parse(localStorage.getItem(LS + this.key) || '{}').offset ?? null);
  }

  async openYouTube(url, offset = null) {
    const id = youTubeId(url);
    if (!id) { alert('Lien YouTube non reconnu.'); return; }
    const div = document.createElement('div'), host = document.createElement('div');
    div.appendChild(host); this.mount(div);
    const YT = await loadYouTubeApi();
    const ad = new YouTubeAdapter(null);
    ad.p = new YT.Player(host, {
      videoId: id, width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
      events: { onReady: () => { ad.ok = true; } },
    });
    this.player = ad;
    this.save({ yt: url });
    this.setOffset(offset ?? JSON.parse(localStorage.getItem(LS + this.key) || '{}').offset ?? null);
  }

  close() {
    this.player?.destroy(); this.player = null; this.offset = null;
    this.stage.querySelectorAll('.vp-media').forEach(n => n.remove());
    this.empty.hidden = false; this.bar.hidden = true;
    this.save({ yt: null });
  }

  calibrate() {
    if (!this.player?.ready() || this.raceSec == null) return;
    this.setOffset(this.player.time() - this.raceSec);
  }
  setOffset(o) {
    this.offset = o; this.save();
    this.offEl.textContent = o == null ? 'non calé' : `calé ${fmt(o)}`;
    this.root.classList.toggle('vp-synced', o != null);
  }

  /** Appelé ~5 fois/s : raceSec = temps de course affiché (s). */
  sync(raceSec, playing, speed) {
    this.raceSec = raceSec;
    const p = this.player;
    if (!p || !p.ready() || this.offset == null) return;
    const target = raceSec + this.offset, now = performance.now();
    if (target < 0 || target > p.duration()) { if (!p.paused()) p.pause(); return; }
    const drift = p.time() - target;
    if (playing && speed <= p.maxRate) {
      p.rate(speed);
      if (p.paused()) p.play();
      if (Math.abs(drift) > 0.8 + 0.1 * speed && now - this.lastSeek > 1000) { p.seek(target); this.lastSeek = now; }
    } else {
      // pause, ou vitesse trop élevée pour le lecteur (YouTube ≤ ×2) : images fixes recalées
      if (!p.paused()) p.pause();
      if (Math.abs(drift) > 0.3 && now - this.lastSeek > (playing ? 1500 : 250)) { p.seek(target); this.lastSeek = now; }
    }
  }
}

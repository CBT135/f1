#!/usr/bin/env python3
"""Relais local OpenF1 : sert la page et relaie /api/* vers api.openf1.org.

Pourquoi ?
  - Le temps réel OpenF1 nécessite un compte (OAuth2). Le relais obtient le jeton
    côté PC : tes identifiants ne sont jamais dans la page ni dans le dépôt.
  - Petit cache mémoire pour éviter de re-télécharger les mêmes plages (replay).

Usage :
    set OPENF1_USERNAME=...   (Windows)   /  export OPENF1_USERNAME=...  (Linux/Mac)
    set OPENF1_PASSWORD=...
    python python/relay.py            # puis http://localhost:8000
Dans la page : ⚙ Réglages → URL de l'API = http://localhost:8000/api

Sans identifiants, le relais fonctionne quand même (accès public, historique seulement).
Aucune dépendance : bibliothèque standard Python 3.9+.
"""
from __future__ import annotations

import argparse
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

UPSTREAM = "https://api.openf1.org"
ROOT = Path(__file__).resolve().parent.parent

_token: dict = {"value": None, "exp": 0.0}
_lock = threading.Lock()
_cache: dict[str, tuple[float, bytes, int]] = {}
CACHE_MAX = 400


def get_token() -> str | None:
    user, pwd = os.environ.get("OPENF1_USERNAME"), os.environ.get("OPENF1_PASSWORD")
    if not user or not pwd:
        return None
    with _lock:
        if _token["value"] and time.time() < _token["exp"] - 120:
            return _token["value"]
        body = urllib.parse.urlencode({"username": user, "password": pwd}).encode()
        req = urllib.request.Request(f"{UPSTREAM}/token", data=body,
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read())
        _token["value"] = data["access_token"]
        _token["exp"] = time.time() + float(data.get("expires_in", 3600))
        print("[relay] jeton OpenF1 obtenu, valable", data.get("expires_in"), "s")
        return _token["value"]


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self.proxy()
        return super().do_GET()

    def proxy(self):
        upstream = UPSTREAM + "/v1/" + self.path[len("/api/"):]
        # Les requêtes « latest » / sans borne haute changent en live : pas de cache
        cacheable = "latest" not in upstream and ("%3C" in upstream or "<" in upstream or "date" not in upstream)
        now = time.time()
        if cacheable and upstream in _cache and now - _cache[upstream][0] < 3600:
            _, body, status = _cache[upstream]
            return self.reply(status, body)
        headers = {"Accept": "application/json", "User-Agent": "cbt135-f1-relay"}
        try:
            tok = get_token()
            if tok:
                headers["Authorization"] = f"Bearer {tok}"
        except Exception as e:  # identifiants invalides : on continue en public
            print("[relay] échec d'authentification :", e)
        try:
            with urllib.request.urlopen(urllib.request.Request(upstream, headers=headers), timeout=60) as r:
                body, status = r.read(), r.status
        except urllib.error.HTTPError as e:
            body, status = e.read() or b"[]", e.code
        except Exception as e:
            body, status = json.dumps({"detail": str(e)}).encode(), 502
        if cacheable and status == 200:
            if len(_cache) > CACHE_MAX:
                _cache.pop(next(iter(_cache)))
            _cache[upstream] = (now, body, status)
        self.reply(status, body)

    def reply(self, status: int, body: bytes):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            print("[relay]", self.address_string(), fmt % args)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    a = ap.parse_args()
    srv = ThreadingHTTPServer((a.host, a.port), partial(Handler, directory=str(ROOT)))
    auth = "avec compte OpenF1" if os.environ.get("OPENF1_USERNAME") else "accès public (historique)"
    print(f"F1 Live → http://{a.host}:{a.port}   API : http://{a.host}:{a.port}/api   [{auth}]")
    srv.serve_forever()


if __name__ == "__main__":
    main()

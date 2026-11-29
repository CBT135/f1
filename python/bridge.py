#!/usr/bin/env python3
"""Pont f1-race-replay → navigateur.

L'appli de bureau f1-race-replay, lancée avec `--telemetry`, diffuse l'état du replay en JSON
(une ligne par message) sur le port TCP 9999 (src/services/stream.py). Ce pont s'y connecte et :
  - sert la page web (http://localhost:8765),
  - relaie le flux au navigateur en Server-Sent Events sur /stream (≤ 20 messages/s),
  - complète les messages : année, nom du GP, géométrie du circuit pour les nouveaux clients.

Usage :
  python python/bridge.py --year 2025          # puis, dans vendor/f1-race-replay :
  python main.py --telemetry                   # choisir la course dans l'interface
  → ouvrir http://localhost:8765
Bibliothèque standard Python uniquement.
"""
from __future__ import annotations

import argparse
import json
import socket
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STRIP = ("race_control_events", "lap_times")


class Hub:
    def __init__(self, year: int | None, event: str | None):
        self.cond = threading.Condition()
        self.latest: bytes | None = None
        self.seq = 0
        self.geometry = None
        self.colors = None
        self.extra = {k: v for k, v in (("year", year), ("event", event)) if v}
        self.state = "en attente de f1-race-replay (port 9999)…"

    def publish(self, msg: dict):
        for k in STRIP:
            msg.pop(k, None)
        if "track_geometry" in msg:
            self.geometry = msg["track_geometry"]
        if msg.get("driver_colors"):
            self.colors = msg["driver_colors"]
        msg.update(self.extra)
        with self.cond:
            self.latest = json.dumps(msg, separators=(",", ":")).encode()
            self.seq += 1
            self.cond.notify_all()


def tcp_reader(hub: Hub, host: str, port: int):
    while True:
        try:
            with socket.create_connection((host, port), timeout=5) as s:
                s.settimeout(None)
                hub.state = "connecté à f1-race-replay"
                print(f"[bridge] connecté à {host}:{port}")
                buf = b""
                while True:
                    chunk = s.recv(1 << 16)
                    if not chunk:
                        break
                    buf += chunk
                    *lines, buf = buf.split(b"\n")
                    if lines:
                        for line in lines[:-1]:          # on ne garde que les messages utiles
                            if b"track_geometry" in line:
                                try:
                                    hub.geometry = json.loads(line).get("track_geometry")
                                except ValueError:
                                    pass
                        try:
                            hub.publish(json.loads(lines[-1]))
                        except ValueError:
                            pass
        except OSError:
            pass
        hub.state = "f1-race-replay non joignable sur le port 9999 — lance `python main.py --telemetry`"
        time.sleep(2)


class Handler(SimpleHTTPRequestHandler):
    hub: Hub = None  # type: ignore

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def do_GET(self):
        if self.path.startswith("/stream"):
            return self.stream()
        return super().do_GET()

    def stream(self):
        hub = self.hub
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        last, first, last_state, sent_at = -1, True, None, 0.0
        try:
            while True:
                with hub.cond:
                    hub.cond.wait_for(lambda: hub.seq != last, timeout=2)
                    seq, data = hub.seq, hub.latest
                if hub.state != last_state:
                    self.wfile.write(f"event: status\ndata: {hub.state}\n\n".encode())
                    last_state = hub.state
                if data is None or seq == last:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                if first and (hub.geometry or hub.colors):   # un nouveau client reçoit le tracé tout de suite
                    msg = json.loads(data)
                    msg.setdefault("track_geometry", hub.geometry)
                    msg.setdefault("driver_colors", hub.colors)
                    data = json.dumps(msg, separators=(",", ":")).encode()
                    first = False
                self.wfile.write(b"data: " + data + b"\n\n")
                self.wfile.flush()
                last = seq
                wait = 0.05 - (time.time() - sent_at)     # ≤ 20 messages/s
                if wait > 0:
                    time.sleep(wait)
                sent_at = time.time()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, fmt, *args):
        if not self.path.startswith("/stream"):
            return
        print("[bridge] client", self.address_string())


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8765, help="port HTTP de la page (défaut 8765)")
    ap.add_argument("--replay-host", default="localhost")
    ap.add_argument("--replay-port", type=int, default=9999)
    ap.add_argument("--year", type=int, help="saison rejouée (modèle énergie 2026 ou 2014-2025)")
    ap.add_argument("--event", help="nom du Grand Prix affiché")
    a = ap.parse_args()
    hub = Hub(a.year, a.event)
    threading.Thread(target=tcp_reader, args=(hub, a.replay_host, a.replay_port), daemon=True).start()
    Handler.hub = hub
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), partial(Handler, directory=str(ROOT)))
    srv.daemon_threads = True
    print(f"Page : http://localhost:{a.port}   (flux : /stream, source : {a.replay_host}:{a.replay_port})")
    srv.serve_forever()


if __name__ == "__main__":
    main()

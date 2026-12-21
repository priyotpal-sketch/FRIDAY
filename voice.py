"""Own the lifetime of one offline recognizer. Only text and levels cross the pipe."""
import re
from collections import deque
import subprocess
import threading
import time

import native


def spawn():
    script = (native.HERE / "windows" / "voice.ps1").read_text(encoding="utf8")
    return subprocess.Popen(
        [str(native.PS), "-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", script],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=1,
        text=True, encoding="utf8", errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


class Voice:
    """One active session. A client needs its random session ID to poll or interrupt."""
    def __init__(self, factory=spawn):
        self.factory = factory
        self.process = None
        self.engine = "idle"
        self.culture = ""
        self.cv = threading.Condition()
        self.session = ""
        self.cancelled = deque(maxlen=32)
        self.revision = 0
        self.state = "idle"
        self.text = ""
        self.level = 0
        self.stopped = threading.Event()
        self.last_seen = self.started = self.finishing = 0
        self.terminal = {"final", "uncertain", "cancelled", "empty", "error", "timeout", "missing"}
        self.pace = "quick"

    def warm(self, retry=False):
        with self.cv:
            if self.stopped.is_set() or self.engine in {"ready", "loading"}:
                return
            if self.engine in {"error", "missing"} and not retry:
                return
            if self.engine == "idle":
                threading.Thread(target=self._watch, daemon=True).start()
            self.engine = "loading"
            self.loading_since = time.monotonic()
            threading.Thread(target=self._worker, daemon=True).start()

    def _worker(self):
        try:
            proc = self.factory()
        except OSError:
            with self.cv:
                self._unavailable()
            return
        with self.cv:
            if self.stopped.is_set() or self.engine != "loading":
                proc.terminate()
            else:
                self.process = proc
        try:
            for line in proc.stdout:
                parts = line.rstrip("\r\n").split("\t", 2)
                if len(parts) != 3:
                    continue
                with self.cv:
                    if self.process is not proc:
                        return
                    self._event(*parts)
        finally:
            with self.cv:
                if self.process is proc:
                    self.process = None
                    if self.engine != "missing":
                        self._unavailable()
            proc.stdout.close()
            proc.stdin.close()
            try:
                proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

    def _unavailable(self):
        self.engine = "error"
        if self.session and self.state not in self.terminal:
            self._publish("error")

    def _publish(self, state):
        self.state = state
        self.revision += 1
        if state in self.terminal:
            self.finished = time.monotonic()
            self.level = 0
            if state in {"cancelled", "error", "missing"}:
                self.text = ""
        self.cv.notify_all()

    def _write(self, action):
        try:
            if not self.process:
                raise OSError()
            self.process.stdin.write(action+"\n")
            self.process.stdin.flush()
        except (OSError, ValueError):
            self._terminate()
            self._unavailable()

    def _terminate(self):
        proc, self.process = self.process, None
        if proc and proc.poll() is None:
            proc.terminate()
        self.engine = "error"

    def _activate(self):
        self._publish("starting")
        self._write("listen "+self.session+" "+self.pace)

    def _event(self, sid, event, payload):
        if sid == "-":
            self.cv.notify_all()
            if event == "ready":
                self.engine = "ready"
                self.culture = payload
                if self.session and self.state == "warming":
                    if time.monotonic()-self.last_seen < 3:
                        self._activate()
                    else:
                        self._publish("cancelled")
            elif event == "missing":
                self.engine = "missing"
                if self.session and self.state == "warming":
                    self._publish("missing")
            return
        if sid != self.session or self.state in self.terminal:
            return
        if event in self.terminal:
            if self.state == "cancelling":
                self._publish("cancelled")
                return
            if event in {"final", "uncertain"}:
                self.text = payload[:3500]
            if event == "empty" and self.text:
                event = "uncertain"
            self._publish(event)
        elif self.state not in {"finishing", "cancelling"}:
            if event == "partial":
                self.text = payload[:3500]
            elif event == "level" and payload.isdigit():
                self.level = min(100, int(payload))
            elif event != "listening":
                return
            self._publish("listening")

    def status(self):
        with self.cv:
            return {"state": self.engine, "language": self.culture}

    def request(self, route, payload):
        sid = payload.get("session")
        if not isinstance(sid, str) or not re.fullmatch(r"[a-f0-9]{32}", sid):
            raise ValueError("Invalid voice session.")
        with self.cv:
            if route == "listen":
                if sid in self.cancelled:
                    return {"state": "cancelled", "text": ""}
                if self.session and self.state not in self.terminal:
                    raise ValueError("A microphone session is already running.")
                self.warm()
                self.session, self.text, self.level = sid, "", 0
                self.started = self.last_seen = time.monotonic()
                self.pace = "relaxed" if payload.get("pace") == "relaxed" else "quick"
                if self.engine == "ready":
                    self._activate()
                elif self.engine == "loading":
                    self._publish("warming")
                else:
                    self._publish(self.engine)
            elif sid != self.session:
                # The tab may be closed while the initial request is still in flight.
                if route == "voicestop":
                    self.cancelled.append(sid)
                return {"state": "cancelled", "text": ""}
            elif route == "voicestop":
                self._stop(payload.get("discard") is True)
            elif route == "voicepoll":
                self.last_seen = time.monotonic()
                if self.state not in self.terminal and payload.get("revision") == self.revision:
                    self.cv.wait(timeout=.52)
                if sid != self.session:
                    return {"state": "cancelled", "text": ""}
            else:
                raise ValueError("Unknown voice request.")
            return {"state": self.state, "text": self.text, "level": self.level, "revision": self.revision}

    def _stop(self, discard):
        if self.state in self.terminal or self.state == "warming":
            if discard or self.state == "warming":
                self._publish("cancelled")
            return
        if self.state == "cancelling" or (self.state == "finishing" and not discard):
            return
        self.finishing = time.monotonic()
        self._publish("cancelling" if discard else "finishing")
        self._write(("cancel " if discard else "finish ")+self.session)

    def _check(self, now):
        if self.engine == "loading" and now-self.loading_since > 18:
            self._terminate()
            self._unavailable()
        if not self.session:
            return
        if self.state in self.terminal:
            if now-self.finished > 6:
                self.session = self.text = ""
        elif self.state in {"cancelling", "finishing"}:
            if now-self.finishing > 1.8:
                self._terminate()
                self._publish("cancelled" if self.state == "cancelling" else "timeout")
        elif now-self.last_seen > 3:
            self._stop(True)
        elif now-self.started > 25:
            self._stop(False)

    def _watch(self):
        while not self.stopped.wait(.25):
            with self.cv:
                self._check(time.monotonic())

    def close(self):
        self.stopped.set()
        with self.cv:
            if self.process:
                self._write("quit")
            proc = self.process
        if proc:
            try:
                proc.wait(timeout=.8)
            except subprocess.TimeoutExpired:
                proc.terminate()

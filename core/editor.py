"""Draws an edited clip (DESIGN.md 3.8). Run by core/edit.ts. Needs numpy and opencv-python-headless<5.

Usage: python editor.py faces|track|audio|video job.json
  faces: finds the streamer's face -> job["faces"] (JSON: [[t, x, y, w, h], ...] in source pixels, once per second, or [])
         and job["head"] (the same, ten times per second and smoothed, for text that sticks to the head)
  track: where the head is in the output during each remark and caption -> job["track"] (JSON: {event index: [[t, x, top, size], ...]})
  audio: speech with the cuts made, plus sound effects -> job["mix"] (WAV)
  video: 1080x1920 frames -> job["ffmpeg"] (one that can draw text) with job["encode"] arguments. Prints "frame N/M".
Event times are output seconds; job["keep"] lists the parts of the source that stay, in source
seconds, each with the time its last frame is held (a freeze): [start, end, hold].
"""
import glob
import json
import math
import os
import subprocess
import sys
import wave

import cv2
import numpy as np

from looks import LOOKS

W, H, FPS, RATE = 1080, 1920, 30, 48000
HIDE = {"creationflags": 0x08000000} if os.name == "nt" else {}


def ffmpeg(args, **kw):
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", *args], check=True, stdout=subprocess.PIPE, **HIDE, **kw).stdout


# ---- face ----------------------------------------------------------------------------------------------------------

def faces(job):
    width = 960
    raw = ffmpeg([*job["input"], "-an", "-vf", f"fps=1,scale={width}:-2,format=gray", "-f", "rawvideo", "-"])
    height = 2 * round(width * job["height"] / job["width"] / 2)
    frames = np.frombuffer(raw, np.uint8)
    frames = frames[: len(frames) // (width * height) * width * height].reshape(-1, height, width)
    finder = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_alt2.xml")
    found = [(i, *map(int, r)) for i, f in enumerate(frames) for r in finder.detectMultiScale(f, 1.08, 4, minSize=(36, 36))]

    # The facecam stays in one place; faces in the game move around. Keep the spot seen in the most frames.
    def near(a, b):
        return abs(a[1] + a[3] / 2 - b[1] - b[3] / 2) < a[3] * 0.7 and abs(a[2] + a[4] / 2 - b[2] - b[4] / 2) < a[4] * 0.7 and 0.5 < a[3] / b[3] < 2
    groups = [[b for b in found if near(a, b)] for a in found]
    best = max(groups, key=lambda g: len({b[0] for b in g}), default=[])
    k = job["width"] / width
    seen = {}
    for b in best:
        seen.setdefault(b[0], [b[0] + 0.5, *[v * k for v in b[1:]]])
    ok = len(seen) >= max(2, 0.35 * len(frames))
    with open(job["faces"], "w", encoding="utf-8") as f:
        json.dump(list(seen.values()) if ok else [], f)
    with open(job["head"], "w", encoding="utf-8") as f:
        json.dump(head_track(job, np.array(list(seen.values()))) if ok else [], f)


def head_track(job, seen):
    """The head ten times per second: look only around the facecam, bridge misses, take the jitter out."""
    size = float(np.median(seen[:, 4]))
    x0 = int(max(0, seen[:, 1].min() - size)) // 2 * 2
    y0 = int(max(0, seen[:, 2].min() - size)) // 2 * 2
    x1 = int(min(job["width"], (seen[:, 1] + seen[:, 3]).max() + size)) // 2 * 2
    y1 = int(min(job["height"], (seen[:, 2] + seen[:, 4]).max() + size)) // 2 * 2
    k = min(1.0, 90 / size)
    w, h = max(2, round((x1 - x0) * k)), max(2, round((y1 - y0) * k))
    raw = ffmpeg([*job["input"], "-an", "-vf", f"fps=10,crop={x1 - x0}:{y1 - y0}:{x0}:{y0},scale={w}:{h},format=gray", "-f", "rawvideo", "-"])
    frames = np.frombuffer(raw, np.uint8)
    frames = frames[: len(frames) // (w * h) * w * h].reshape(-1, h, w)
    finder = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_alt2.xml")
    low, high = int(size * k * 0.65), int(size * k * 1.5)
    found, last = [], np.array([np.median(seen[:, 1] + seen[:, 3] / 2), np.median(seen[:, 2] + seen[:, 4] / 2)])
    for i, f in enumerate(frames):
        boxes = [(x / k + x0, y / k + y0, a / k, b / k) for x, y, a, b in finder.detectMultiScale(f, 1.08, 3, minSize=(low, low), maxSize=(high, high))]
        if boxes:
            b = min(boxes, key=lambda r: np.hypot(r[0] + r[2] / 2 - last[0], r[1] + r[3] / 2 - last[1]))
            last = np.array([b[0] + b[2] / 2, b[1] + b[3] / 2])
            found.append([i / 10 + 0.05, *b])
    if len(found) < 0.3 * len(frames):
        return seen.tolist()
    found = np.array(found)
    t = np.arange(len(frames)) / 10 + 0.05
    out = [t]
    for c in range(1, 5):
        v = np.interp(t, found[:, 0], found[:, c])
        pad = np.pad(v, 2, mode="edge")
        v = np.median(np.lib.stride_tricks.sliding_window_view(pad, 5), axis=1)
        out.append(np.convolve(np.pad(v, 1, mode="edge"), [0.25, 0.5, 0.25], mode="valid"))
    return np.round(np.array(out).T, 2).tolist()


# ---- sound ---------------------------------------------------------------------------------------------------------

def tone(freq, n):
    return np.sin(2 * np.pi * np.cumsum(np.broadcast_to(freq, n)) / RATE)


def smooth_noise(n, cutoff, seed):
    """Noise through a one-pole low-pass whose cutoff may change over time."""
    x = np.random.default_rng(seed).uniform(-1, 1, n)
    k = 1 - np.exp(-2 * np.pi * np.broadcast_to(cutoff, n) / RATE)
    y = np.empty(n)
    last = 0.0
    for i in range(n):
        last += k[i] * (x[i] - last)
        y[i] = last
    return y


def synth(name, seconds):
    """Built-in sounds, made here so there is nothing to license."""
    if name == "whoosh":
        n = int(0.34 * RATE); t = np.linspace(0, 1, n)
        low = smooth_noise(n, 500 + 3800 * np.sin(np.pi * t) ** 2, 1)
        return (low - smooth_noise(n, 180, 1)) * np.sin(np.pi * t) ** 1.6
    if name == "pop":
        n = int(0.09 * RATE); t = np.linspace(0, 1, n)
        return tone(420 + 700 * t, n) * np.exp(-5 * t) * np.minimum(1, t * 40)
    if name == "boom":
        n = int(1.1 * RATE); t = np.arange(n) / RATE
        body = tone(46 + 110 * np.exp(-t * 16), n) * np.exp(-t * 3.6)
        return np.tanh(2.2 * body + 1.6 * smooth_noise(n, 900, 2) * np.exp(-t * 14))
    if name == "ding":
        n = int(0.8 * RATE); t = np.arange(n) / RATE
        return (tone(1318, n) + 0.5 * tone(2637, n) + 0.2 * tone(3951, n)) * np.exp(-t * 6) * np.minimum(1, t * 400)
    if name == "riser":
        n = max(1, int(min(4, max(0.4, seconds)) * RATE)); t = np.linspace(0, 1, n)
        return (tone(110 * 2 ** (2.2 * t), n) * 0.5 + smooth_noise(n, 300 + 5000 * t ** 2, 3)) * t ** 2.2 * np.minimum(1, (1 - t) * 60)
    if name == "tick":
        n = int(0.03 * RATE); t = np.arange(n) / RATE
        return (tone(2100, n) + 0.6 * tone(3400, n)) * np.exp(-t * 190)
    if name == "snap":  # a finger snap: a short bright burst with the hollow of the hand
        n = int(0.16 * RATE); t = np.arange(n) / RATE
        x = np.random.default_rng(4).uniform(-1, 1, n)
        bright = x - smooth_noise(n, 1500, 4)
        return bright * np.exp(-t * 95) + 0.8 * tone(1750 - 500 * np.minimum(1, t * 30), n) * np.exp(-t * 70)
    if name == "crow":  # three caws over an empty wind: nobody laughed
        out = smooth_noise(int(2.0 * RATE), 420, 5) * 0.10
        for k, at in enumerate((0.0, 0.58, 1.14)):
            n = int(0.30 * RATE); t = np.linspace(0, 1, n)
            f = (560 - 25 * k) * (1 + 0.10 * np.sin(np.pi * np.minimum(1, t * 1.6)) - 0.20 * t)
            phase = 2 * np.pi * np.cumsum(f * (1 + 0.012 * np.random.default_rng(6 + k).standard_normal(n))) / RATE
            caw = sum(g * np.sin(h * phase) for h, g in ((1, 0.12), (2, 0.55), (3, 1.0), (4, 0.9), (5, 0.6), (6, 0.35), (7, 0.2)))
            rasp = 0.62 + 0.38 * np.sign(np.sin(2 * np.pi * 74 * t * 0.30))
            caw = np.tanh(1.5 * caw * smooth_noise_env(rasp)) * np.minimum(1, t * 22) * np.minimum(1, (1 - t) * 5)
            i = int(at * RATE)
            out[i:i + n] += caw * 0.5
        return out
    if name == "scratch":  # the record stops
        n = int(0.42 * RATE); t = np.linspace(0, 1, n)
        f = 260 + 1500 * np.abs(np.sin(np.pi * (t * 1.6) ** 0.8)) * (1 - 0.5 * t)
        x = smooth_noise(n, 900 + f * 2, 7) - smooth_noise(n, 250, 7)
        return (2.2 * x * (0.5 + 0.5 * np.sin(2 * np.pi * np.cumsum(f) / RATE)) + 0.12 * tone(f, n)) * np.minimum(1, t * 40) * (1 - t) ** 0.5
    if name == "drone":  # dread: two low notes that rub, slowly swelling
        n = max(1, int(min(8, max(0.6, seconds)) * RATE)); t = np.linspace(0, 1, n)
        x = tone(55, n) + tone(58.3, n) + 0.5 * tone(110.7, n) + 0.35 * tone(233 + 6 * t, n) + 0.8 * smooth_noise(n, 240, 8)
        return np.tanh(x) * (0.25 + 0.75 * t ** 1.5) * np.minimum(1, t * 12) * np.minimum(1, (1 - t) * n / RATE * 60)
    if name == "silly":
        return silly()
    return np.zeros(1)


def pluck(f, seconds, bright):
    """A plucked string: harmonics that die sooner the higher they are, and the click of the finger."""
    n = int(seconds * RATE); t = np.arange(n) / RATE
    x = sum(bright ** (h - 1) * np.sin(2 * np.pi * f * h * (1 + 0.0004 * h * h) * t) * np.exp(-t * (7 + 3.2 * h)) for h in range(1, 9))
    x = x + 0.25 * np.random.default_rng(9).uniform(-1, 1, n) * np.exp(-t * 260)
    return x * np.minimum(1, t * 700) * np.minimum(1, (seconds - t) * 60)


def tuba(f, seconds):
    n = int(seconds * RATE); t = np.arange(n) / RATE
    x = sum(g * np.sin(2 * np.pi * f * h * t) for h, g in ((1, 1.0), (2, 0.7), (3, 0.45), (4, 0.22), (5, 0.1)))
    return x * np.minimum(1, t * 45) * np.exp(-t * 4) * np.minimum(1, (seconds - t) * 30)


def silly():
    """Tiptoeing up to a joke: tuba on the beat, plucked strings around it. Four bars that repeat."""
    beat = 60 / 138
    out = np.zeros(int(16 * beat * RATE))
    hz = lambda note: 440 * 2 ** ((note - 69) / 12)

    def add(at, x, gain):
        i = int(at * beat * RATE)
        x = x[: len(out) - i]
        out[i:i + len(x)] += gain * x
    for i, note in enumerate((36, 43, 36, 43, 41, 36, 43, 38, 36, 43, 36, 43, 44, 43, 36, None)):
        if note:
            add(i, tuba(hz(note), 0.34), 0.55)
    for i, chord in enumerate(((63, 67), (63, 67), (63, 67), (63, 67), (60, 65), (60, 65), (62, 65), (62, 65)) * 2):
        if i < 14:
            for note in chord:
                add(i + 0.5, pluck(hz(note), 0.25, 0.45), 0.22)
    tune = ((0, 72), (0.5, 75), (1, 74), (1.5, 75), (2, 79), (3, 78), (3.5, 79), (4, 80), (4.5, 77), (5, 80), (6, 79), (6.5, 77), (7, 74),
            (8, 72), (8.5, 75), (9, 74), (9.5, 75), (10, 79), (11, 84), (12, 83), (12.5, 80), (13, 77), (13.5, 74), (14, 72), (14.5, 60))
    for at, note in tune:
        add(at, pluck(hz(note), 0.42, 0.55), 0.8)
    return np.tanh(out)


def smooth_noise_env(x):
    """Rounds the edges of a square modulation (about 1 ms)."""
    k = max(1, RATE // 1000)
    return np.convolve(x, np.ones(k) / k, mode="same")


def higher(part, ratio=1.38):
    """A squeaky voice at the same speed."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                          "-af", f"asetrate={round(RATE * ratio)},aresample={RATE},atempo={1 / ratio:.5f}", "-f", "f32le", "-"],
                         input=part.astype(np.float32).tobytes(), stdout=subprocess.PIPE, check=True, **HIDE).stdout
    out = np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)[: len(part)]
    return np.vstack([out, np.zeros((len(part) - len(out), 2))])


# Loudness next to the streamer's loud speech.
LEVEL = {"whoosh": 0.5, "pop": 0.7, "boom": 1.15, "ding": 0.7, "riser": 0.45,
         "tick": 0.55, "snap": 0.9, "crow": 0.75, "scratch": 0.75, "drone": 0.4,
         "alert": 0.8, "huh": 0.9, "love": 0.6, "shock": 0.85, "violin": 0.45, "shutter": 0.7, "faaah": 0.9,
         "thud": 1.0, "awkward": 0.8, "getout": 1.05, "dexter": 0.6, "silly": 0.7}
# As background music, next to the voice; and how much of it gives way while he talks.
MUSIC, SOLO, DUCK = 0.42, 0.85, 0.6
# Made from another built-in sound until the user has a file for them.
LIKE = {"alert": "ding", "huh": "pop", "love": "ding", "shock": "boom", "violin": "drone", "shutter": "snap", "faaah": "boom",
        "thud": "boom", "awkward": "ding", "getout": "boom", "dexter": "drone"}
# These last as long as their event.
STRETCHY = ("riser", "drone", "violin")


def loud(x):
    """Level of the loud parts: 95th percentile of the 50 ms RMS."""
    n = RATE // 20
    mono = x.mean(axis=1) if x.ndim == 2 else x
    if len(mono) < n:
        return float(np.sqrt(np.mean(mono ** 2)) + 1e-9)
    m = mono[: len(mono) // n * n].reshape(-1, n)
    return float(np.percentile(np.sqrt((m ** 2).mean(axis=1)), 95) + 1e-9)


def decode(args):
    return np.frombuffer(ffmpeg([*args, "-vn", "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"]), np.float32).reshape(-1, 2).astype(np.float64)


def own_sound(file, name, seconds):
    """The user's file without the silence before and after it, so it lands on time."""
    s = decode(["-t", "15", "-i", file])
    level = np.abs(s).max(axis=1) if len(s) else np.zeros(0)
    if not level.size or level.max() <= 0:
        return np.zeros((1, 2))
    # The start must be sharp; the end may ring out.
    first, last = np.nonzero(level > 0.04 * level.max())[0][0], np.nonzero(level > 0.006 * level.max())[0][-1]
    s = s[max(0, first - RATE // 250): last + 1].copy()
    if seconds is None:
        return s
    n = int(seconds * RATE)
    if name in STRETCHY and len(s) > n > 0:
        # What builds up must arrive: its last part; music starts at its start.
        s = s[:n] if name == "violin" else s[len(s) - n:]
        fade = min(int(0.15 * RATE), n // 3)
        s[:fade] *= np.linspace(0, 1, fade)[:, None]
    else:
        s = s[: 4 * RATE]
    fade = min(int(0.03 * RATE), len(s) // 4)
    if fade:
        s[-fade:] *= np.linspace(1, 0, fade)[:, None]
    return s


def find_own(job, name):
    return next((f for f in glob.glob(os.path.join(glob.escape(job["sounds"]), name + ".*")) if f.lower().endswith((".mp3", ".wav", ".ogg", ".m4a"))), None)


def music(job, e, voice, speech):
    """Background music for one span: repeated to fill it, lower while he talks, and it stops dead."""
    n = min(len(voice) - int(e["t"] * RATE), int((e["end"] - e["t"]) * RATE))
    own = find_own(job, e["sound"])
    s = own_sound(own, e["sound"], None) if own else np.repeat(synth(LIKE.get(e["sound"], e["sound"]), 8)[:, None], 2, axis=1)
    s = np.tile(s, (n // len(s) + 1, 1))[:n] * ((SOLO if e.get("solo") else MUSIC) * speech / loud(s))
    part = np.abs(voice[int(e["t"] * RATE):][:n]).max(axis=1)
    k = RATE // 20
    blocks = np.pad(part, (0, -n % k)).reshape(-1, k).max(axis=1)
    talk = np.convolve(np.minimum(1, blocks / (1.5 * speech)), np.ones(5) / 5, mode="same")
    s *= (1 - DUCK * np.interp(np.arange(n), np.arange(len(blocks)) * k + k / 2, talk))[:, None]
    a, b = min(n // 4, int(0.08 * RATE)), min(n // 4, int(0.02 * RATE))
    s[:a] *= np.linspace(0, 1, a)[:, None]
    s[n - b:] *= np.linspace(1, 0, b)[:, None]
    return s


def audio(job):
    src = decode(job["input"])
    parts = []
    for a, b, hold in job["keep"]:
        p = src[int(a * RATE): int(b * RATE)].copy()
        p = np.vstack([p, np.zeros((max(0, int(b * RATE) - int(a * RATE) - len(p)), 2))])
        n = min(int(0.012 * RATE), len(p) // 2)
        if n:
            ramp = np.linspace(0, 1, n)[:, None]
            p[:n] *= ramp
            p[-n:] *= ramp[::-1]
        parts.append(p)
        if hold:
            parts.append(np.zeros((int(hold * RATE), 2)))
    mix = np.vstack(parts)
    speech = max(loud(mix), 0.02)
    for e in job["events"]:
        a, b = int(e["t"] * RATE), min(len(mix), int(e["end"] * RATE))
        if e["type"] == "voice" and b - a > RATE // 10:
            mix[a:b] = higher(mix[a:b])
        elif e["type"] == "quiet" and b > a:
            n = min(int(0.03 * RATE), (b - a) // 2)
            gate = np.zeros(b - a)
            gate[:n] = np.linspace(1, 0, n)
            if b < len(mix) - RATE // 100:
                gate[len(gate) - n:] = np.linspace(0, 1, n)
            mix[a:b] *= gate[:, None]
    voice = mix.copy()
    for e in job["events"]:
        at = int(e["t"] * RATE)
        if e["type"] == "music" and len(mix) - at > RATE // 5 and e["end"] - e["t"] > 0.2:
            s = music(job, e, voice, speech)
            mix[at: at + len(s)] += s
    cache = {}
    for e in job["events"]:
        if e["type"] != "sound":
            continue
        name = e["sound"]
        key = (name, round(e["end"] - e["t"], 1) if name in STRETCHY else 0)
        if key not in cache:
            own = find_own(job, name)
            seconds = e["end"] - e["t"]
            s = own_sound(own, name, seconds) if own else np.repeat(synth(LIKE.get(name, name), seconds)[:, None], 2, axis=1)
            # A click is all peak: never so loud that the rest has to make room for it.
            cache[key] = s * min(LEVEL.get(name, 0.7) * speech / loud(s), 0.9 / max(1e-9, np.abs(s).max()))
        s = cache[key]
        at = int(e["t"] * RATE)
        s = s[: max(0, len(mix) - at)]
        mix[at: at + len(s)] += s
    mix = np.tanh(mix / max(1.0, np.abs(mix).max()) * 1.0) if np.abs(mix).max() > 1 else mix
    with wave.open(job["mix"], "wb") as f:
        f.setnchannels(2); f.setsampwidth(2); f.setframerate(RATE)
        f.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())


# ---- picture -------------------------------------------------------------------------------------------------------

def ease(x):
    x = min(1.0, max(0.0, x))
    return 1 - (1 - x) ** 4


class Camera:
    """Where the source sits in the output: scale (output px per source px) and the source point at the centre."""
    MOVE = 0.24

    def __init__(self, job):
        self.w, self.h = job["width"], job["height"]
        self.shots = [e for e in job["events"] if e["type"] == "camera"] or [{"t": 0, "end": 1e9, "view": "wide"}]
        self.keep = job["keep"]
        self.faces, self.head = [self.read(job[k]) for k in ("faces", "head")]
        self.stretches = [e for e in job["events"] if e["type"] == "effect" and e["effect"] == "stretch"]

    @staticmethod
    def read(file):
        with open(file, encoding="utf-8") as f:
            return np.array(json.load(f) or np.zeros((0, 5)), dtype=float).reshape(-1, 5)

    def source_time(self, t):
        for a, b, hold in self.keep:
            if t < b - a:
                return a + t
            t -= b - a
            if t < hold:
                return b
            t -= hold
        return self.keep[-1][1]

    def target(self, shot, t):
        zoom = shot.get("zoom", 1) * (1 + 0.05 * min(1.0, max(0.0, (t - shot["t"]) / max(0.5, shot["end"] - shot["t"]))))
        if shot["view"] == "face" and len(self.faces):
            s = self.source_time(t)
            f = self.faces
            x, y, w, h = [np.interp(s, f[:, 0], f[:, i]) for i in range(1, 5)]
            size = float(np.median(f[:, 4]))
            scale = max(H / self.h, W / self.w, H / (size * 3.4) * zoom)
            cx, cy = x + w / 2, y + h / 2 + size * 0.35
            # Fill the screen: never look past the edge of the source.
            cx = min(max(cx, W / 2 / scale), self.w - W / 2 / scale)
            cy = min(max(cy, H / 2 / scale), self.h - H / 2 / scale)
            return np.array([math.log(scale), cx, cy])
        fit = W / self.w
        if shot["view"] == "split":  # the upper half: game that fills it, towards a point of interest
            scale = max(H / 2 / self.h, fit) * shot.get("zoom", 1)
            cx = min(max(shot.get("x", 0.5) * self.w, W / 2 / scale), self.w - W / 2 / scale)
            cy = min(max(shot.get("y", 0.5) * self.h, H / 4 / scale), self.h - H / 4 / scale)
            return np.array([math.log(scale), cx, cy + H / 4 / scale])  # its middle lies a quarter up
        if shot["view"] == "away":  # the picture drifts off into the dark
            k = min(1.0, max(0.0, (t - shot["t"]) / max(0.5, shot["end"] - shot["t"])))
            return np.array([math.log(fit * (0.94 - 0.5 * k)), self.w / 2, self.h / 2])
        if shot["view"] == "wide":
            return np.array([math.log(fit * (1 + (zoom - 1) * 0.6)), self.w / 2, self.h / 2])
        scale = fit * 1.75 * zoom
        # Towards a point of interest, without looking past the sides of the source.
        cx = min(max(shot.get("x", 0.5) * self.w, W / 2 / scale), self.w - W / 2 / scale)
        cy = self.h / 2 + (shot.get("y", 0.5) - 0.5) * self.h * 0.6
        return np.array([math.log(scale), cx, cy])

    def lower(self, t):
        """The lower half of a split screen: his face, as a view with its middle in the middle of that half."""
        s, f = self.source_time(t), self.faces
        x, y, w, h = [np.interp(s, f[:, 0], f[:, i]) for i in range(1, 5)]
        size = float(np.median(f[:, 4]))
        scale = max(H / 2 / self.h, W / self.w, H / 2 / (size * 2.1))
        cx = min(max(x + w / 2, W / 2 / scale), self.w - W / 2 / scale)
        cy = min(max(y + h / 2 + size * 0.12, H / 4 / scale), self.h - H / 4 / scale)
        return np.array([math.log(scale), cx, cy])

    def view(self, t):
        i = max([k for k, s in enumerate(self.shots) if s["t"] <= t + 1e-6], default=0)
        return self.shots[i]

    def widen(self, t):
        """How far a face is pulled apart sideways, and around which output x."""
        for e in self.stretches:
            if e["t"] <= t < e["end"]:
                k = (t - e["t"]) / max(0.3, e["end"] - e["t"])
                return 1 + 0.55 * k ** 1.2, self.head_at(t)[0] if len(self.head) and self.view(t)["view"] == "face" else W / 2
        return 1.0, W / 2

    def head_at(self, t):
        """Output x of the head's middle, y of the top of the hair, and the height of the face."""
        s, h = self.source_time(t), self.head
        x, y, w, size = [np.interp(s, h[:, 0], h[:, i]) for i in range(1, 5)]
        v = self.at(t)
        k = math.exp(v[0])
        return W / 2 + (x + w / 2 - v[1]) * k, H / 2 + (y - size * 0.28 - v[2]) * k, size * k

    def at(self, t):
        i = max([k for k, s in enumerate(self.shots) if s["t"] <= t + 1e-6], default=0)
        shot = self.shots[i]
        now = self.target(shot, t)
        # Into and out of a split screen is a cut: the halves have nothing to glide from.
        if i and "split" in (shot["view"], self.shots[i - 1]["view"]):
            return now
        if i == 0 or t - shot["t"] >= self.MOVE:
            return now
        before = self.target(self.shots[i - 1], shot["t"])
        return before + (now - before) * ease((t - shot["t"]) / self.MOVE)


def track(job):
    camera = Camera(job)
    out = {}
    if len(camera.head):
        for i, e in enumerate(job["events"]):
            if e["type"] != "text" or e["kind"] not in ("aside", "say"):
                continue
            rows = []
            for t in np.arange(e["t"], e["end"] + 0.05, 1 / 15):
                x, top, size = camera.head_at(t)
                k, middle = camera.widen(t)
                rows.append([round(float(t), 3), round(float(middle + (x - middle) * k), 1), round(float(top), 1), round(float(size), 1)])
            out[i] = rows
    with open(job["track"], "w", encoding="utf-8") as f:
        json.dump(out, f)


def draw_mark(out, e, age, view, frame):
    """A ring, magnifier, "!" or "?" on a spot of the game."""
    k = math.exp(view[0])
    h, w = frame.shape[:2]
    x, y = W / 2 + (e["x"] * w - view[1]) * k, H / 2 + (e["y"] * h - view[2]) * k
    pop = ease(age / 0.18)
    if e["shape"] == "ring":
        turn = int(360 * ease(age / 0.35))
        r = 0.13 * h * k
        cv2.ellipse(out, (int(x), int(y)), (int(r), int(r)), -90, 0, turn, (30, 24, 214), 13, cv2.LINE_AA)
    elif e["shape"] == "lens":
        r = int(230 * pop)
        if r < 20:
            return
        zoom = k * 1.9
        m = np.float32([[zoom, 0, r - e["x"] * w * zoom], [0, zoom, r - e["y"] * h * zoom]])
        glass = cv2.warpAffine(frame, m, (2 * r, 2 * r), flags=cv2.INTER_CUBIC)
        glass = cv2.convertScaleAbs(glass, alpha=1.7, beta=14)  # dark games: the lens also lights
        x, y = int(min(max(x, r + 20), W - r - 20)), int(min(max(y, r + 20), H - r - 20))
        d = int(r * 0.72)
        cv2.line(out, (x + d, y + d), (x + int(r * 1.55), y + int(r * 1.55)), (40, 40, 40), 54, cv2.LINE_AA)
        mask = np.zeros((2 * r, 2 * r), np.uint8)
        cv2.circle(mask, (r, r), r - 2, 255, -1)
        out[y - r:y + r, x - r:x + r][mask > 0] = glass[mask > 0]
        cv2.circle(out, (x, y), r, (226, 226, 226), 17, cv2.LINE_AA)
        cv2.circle(out, (x, y), r + 8, (70, 70, 70), 3, cv2.LINE_AA)
    else:
        text, colour = ("!", (36, 28, 226)) if e["shape"] == "alert" else ("?", (30, 214, 250))
        size = 7.5 * pop
        if size < 0.5:
            return
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_DUPLEX, size, 30)
        at = (int(x - tw / 2), int(y + th / 2 + 10 * math.sin(age * 9)))
        cv2.putText(out, text, at, cv2.FONT_HERSHEY_DUPLEX, size, (255, 255, 255), 58, cv2.LINE_AA)
        cv2.putText(out, text, at, cv2.FONT_HERSHEY_DUPLEX, size, colour, 28, cv2.LINE_AA)


def place(frame, view, dx=0.0, dy=0.0):
    s = math.exp(view[0])
    m = np.float32([[s, 0, W / 2 - s * view[1] + dx], [0, s, H / 2 - s * view[2] + dy]])
    interp = cv2.INTER_AREA if s < 0.8 else cv2.INTER_CUBIC if s > 1.3 else cv2.INTER_LINEAR
    if interp == cv2.INTER_AREA:  # warpAffine has no area filter: shrink first
        small = cv2.resize(frame, None, fx=s, fy=s, interpolation=interp)
        kx, ky = small.shape[1] / frame.shape[1], small.shape[0] / frame.shape[0]
        m = np.float32([[s / kx, 0, m[0, 2]], [0, s / ky, m[1, 2]]])
        frame, interp = small, cv2.INTER_LINEAR
    return cv2.warpAffine(frame, m, (W, H), flags=interp, borderMode=cv2.BORDER_CONSTANT), m, frame.shape


def compose(frame, back, view, dx, dy):
    front, m, shape = place(frame, view, dx, dy)
    x0, y0 = max(0, math.ceil(m[0, 2])), max(0, math.ceil(m[1, 2]))
    x1, y1 = min(W, math.floor(m[0, 2] + m[0, 0] * shape[1])), min(H, math.floor(m[1, 2] + m[1, 1] * shape[0]))
    if x0 <= 0 and y0 <= 0 and x1 >= W and y1 >= H:
        return front
    out = back.copy()
    out[y0:y1, x0:x1] = front[y0:y1, x0:x1]
    return out


def split(frame, camera, view, t, age):
    """The game above, his face below, sliding in from both sides."""
    half = H // 2
    out = np.zeros((H, W, 3), np.uint8)
    if not len(camera.faces):
        return place(frame, view)[0]
    off = int(half * (1 - ease(age / 0.22)))
    # `view` has its middle at the bottom of this half; `lower` has it in the middle of its own.
    out[: half - off] = place(frame, view)[0][off:half]
    face = place(frame, camera.lower(t))[0][half // 2: half // 2 + half]
    out[half + off:] = face[: half - off]
    out[half - 5: half + 5] = 255
    return out


def old_film(out, t, shade):
    """Pale brown, dark corners, a flickering lamp, dust and scratches."""
    grey = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
    # Old film moves in steps: twelve pictures of dirt per second.
    step = np.random.default_rng(int(t * 12) + 11)
    lamp = 1.12 + step.uniform(-0.07, 0.07)
    tone_ = cv2.merge([cv2.convertScaleAbs(grey, alpha=0.62 * lamp, beta=12), cv2.convertScaleAbs(grey, alpha=0.86 * lamp, beta=18), cv2.convertScaleAbs(grey, alpha=1.0 * lamp, beta=26)])
    grain = cv2.resize(step.normal(0, 13, (H // 3, W // 3)).astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR)
    out = np.clip(tone_ * shade + grain[:, :, None], 0, 255).astype(np.uint8)
    for _ in range(step.integers(1, 4)):
        x, bright = int(step.uniform(0, W)), int(step.uniform(120, 235))
        cv2.line(out, (x, 0), (x + int(step.uniform(-6, 6)), H), (bright, bright, bright), int(step.integers(1, 4)), cv2.LINE_AA)
    for _ in range(step.integers(2, 7)):
        at = (int(step.uniform(0, W)), int(step.uniform(0, H)))
        cv2.ellipse(out, at, (int(step.uniform(2, 9)), int(step.uniform(2, 5))), step.uniform(0, 180), 0, 360, (24, 30, 34) if step.random() < 0.6 else (225, 232, 235), -1, cv2.LINE_AA)
    return out


def backdrop(frame):
    h, w = frame.shape[:2]
    cw = int(h * W / H)
    small = cv2.resize(frame[:, (w - cw) // 2: (w + cw) // 2], (54, 96), interpolation=cv2.INTER_AREA)
    big = cv2.resize(cv2.GaussianBlur(small, (0, 0), 3), (W, H), interpolation=cv2.INTER_LINEAR)
    return cv2.convertScaleAbs(big, alpha=0.7)


def paste(out, picture, age, left):
    """A meme picture in the middle, popping in and out."""
    size = ease(age / 0.16) * min(1.0, left / 0.08)
    if size <= 0.05:
        return
    h, w = picture.shape[:2]
    k = min(860 / w, 760 / h) * size
    p = cv2.resize(picture, (max(2, int(w * k)), max(2, int(h * k))), interpolation=cv2.INTER_AREA)
    h, w = p.shape[:2]
    y, x = (H - h) // 2 - 20, (W - w) // 2
    a = p[:, :, 3:].astype(np.float32) / 255
    out[y:y + h, x:x + w] = (p[:, :, :3] * a + out[y:y + h, x:x + w] * (1 - a)).astype(np.uint8)


def load_picture(file):
    p = cv2.imdecode(np.fromfile(file, np.uint8), cv2.IMREAD_UNCHANGED)
    if p is None:
        raise SystemExit(f"cannot read the picture {os.path.basename(file)}")
    if p.ndim == 2:
        p = cv2.cvtColor(p, cv2.COLOR_GRAY2BGRA)
    if p.shape[2] == 3:
        p = cv2.cvtColor(p, cv2.COLOR_BGR2BGRA)
        p = cv2.copyMakeBorder(p, 10, 10, 10, 10, cv2.BORDER_CONSTANT, value=(255, 255, 255, 255))
    return p


def video(job):
    w, h = job["width"], job["height"]
    expr = "+".join(f"gte(t,{a:.3f})*lt(t,{b:.3f})" for a, b, _ in job["keep"])
    reader = subprocess.Popen(["ffmpeg", "-v", "error", "-nostdin", "-threads", "2", *job["input"], "-an", "-vf", f"fps={FPS},select='{expr}',format=bgr24",
                               "-fps_mode", "passthrough", "-f", "rawvideo", "-"], stdout=subprocess.PIPE, bufsize=w * h * 3, **HIDE)
    writer = subprocess.Popen([job["ffmpeg"], "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                               *job["encode"]], stdin=subprocess.PIPE, cwd=job["dir"], **HIDE)
    try:
        draw(job, reader, writer)
    except BaseException as e:
        # Stop both first, or their broken-pipe messages bury the real reason.
        reader.kill()
        writer.kill()
        reader.wait()
        writer.wait()
        if isinstance(e, (MemoryError, cv2.error)) and (isinstance(e, MemoryError) or "nsufficient memory" in str(e)):
            raise SystemExit("not enough free memory: close some programs and try again")
        if isinstance(e, OSError):
            raise SystemExit(f"ffmpeg stopped while writing the video ({e})")
        raise
    reader.stdout.close()
    reader.wait()
    writer.stdin.close()
    if writer.wait():
        raise SystemExit("ffmpeg could not write the video")


def draw(job, reader, writer):
    w, h = job["width"], job["height"]
    camera = Camera(job)
    effects = [e for e in job["events"] if e["type"] == "effect"]
    images = [(e, load_picture(os.path.join(job["memes"], e["file"]))) for e in job["events"] if e["type"] == "image"]
    marks = [e for e in job["events"] if e["type"] == "mark"]
    held = []  # output times when the last frame stays
    at = 0.0
    for a, b, hold in job["keep"]:
        at += b - a
        if hold:
            held.append((at, at + hold))
        at += hold
    total = round(at * FPS)
    dark = np.zeros((H, W, 3), np.uint8)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    shade = np.clip(1.15 - ((xx / W - 0.5) ** 2 * 2.2 + (yy / H - 0.5) ** 2 * 2.2), 0.12, 1)[:, :, None]
    rng = np.random.default_rng(7)
    frame = None
    for n in range(total):
        t = n / FPS
        still = any(a <= t + 1e-6 < b for a, b in held)
        if not still or frame is None:
            data = reader.stdout.read(w * h * 3)
            if len(data) == w * h * 3:
                frame = np.frombuffer(data, np.uint8).reshape(h, w, 3)
        if frame is None:
            raise SystemExit("the source has no picture")
        on = [e for e in effects if e["t"] <= t < e["end"]]
        dx = dy = 0.0
        for e in on:
            if e["effect"] == "shake":
                power = 34 * (1 - (t - e["t"]) / max(0.05, e["end"] - e["t"]))
                dx, dy = rng.uniform(-power, power, 2)
        view = camera.at(t)
        later = camera.at(t + 0.5 / FPS)
        back = dark if camera.view(t)["view"] == "away" else backdrop(frame)
        halves = camera.view(t)["view"] == "split"
        speed = 0 if halves else abs(later[0] - view[0]) * 900 + np.hypot(*(later[1:] - view[1:])) * math.exp(view[0])
        if halves:
            out = split(frame, camera, view, t, t - camera.view(t)["t"])
        elif speed > 6:  # motion blur: several moments of the move in one frame
            acc = np.zeros((H, W, 3), np.float32)
            for k in range(6):
                acc += compose(frame, back, camera.at(t + k / 6 * 0.9 / FPS), dx, dy)
            out = (acc / 6).astype(np.uint8)
        else:
            out = compose(frame, back, view, dx, dy)
        for e in marks:
            if e["t"] <= t < e["end"]:
                draw_mark(out, e, t - e["t"], view, frame)
        k, middle = camera.widen(t)
        if k > 1.004:
            out = cv2.warpAffine(out, np.float32([[k, 0, middle * (1 - k)], [0, 1, 0]]), (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        for e in on:
            left = 1 - (t - e["t"]) / max(0.03, e["end"] - e["t"])
            if e["effect"] == "flash":
                out = cv2.addWeighted(out, 1 - 0.85 * left, np.full_like(out, 255), 0.85 * left, 0)
            elif e["effect"] == "red":
                grey = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
                red = cv2.merge([cv2.convertScaleAbs(grey, alpha=0.18), cv2.convertScaleAbs(grey, alpha=0.12), cv2.convertScaleAbs(grey, alpha=1.25, beta=45)])
                k = min(1.0, left * 2.5) * 0.85
                out = cv2.addWeighted(out, 1 - k, red, k, 0)
            elif e["effect"] == "rage":
                # Redder with every second, and gone the moment he calms down.
                k = 0.12 + 0.68 * ((t - e["t"]) / max(0.3, e["end"] - e["t"])) ** 1.1
                grey = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
                hot = cv2.merge([cv2.convertScaleAbs(grey, alpha=0.32), cv2.convertScaleAbs(grey, alpha=0.26), cv2.convertScaleAbs(grey, alpha=1.15, beta=48)])
                out = cv2.addWeighted(out, 1 - k, hot, k, 0)
            elif e["effect"] == "old":
                out = old_film(out, t, shade)
            elif e["effect"] in LOOKS:
                head = camera.head_at(t) if len(camera.head) else (W / 2, 520.0, 520.0)
                out = LOOKS[e["effect"]](out, t - e["t"], e["end"] - t, head, frame)
            elif e["effect"] == "blur":
                k = min(1.0, (t - e["t"]) / 0.15, (e["end"] - t) / 0.15)
                small = cv2.GaussianBlur(cv2.resize(out, (W // 8, H // 8), interpolation=cv2.INTER_AREA), (0, 0), 3.2)
                out = cv2.addWeighted(out, 1 - k, cv2.convertScaleAbs(cv2.resize(small, (W, H), interpolation=cv2.INTER_LINEAR), alpha=0.62), k, 0)
            elif e["effect"] == "pink":
                k = min(1.0, (t - e["t"]) * 4, (e["end"] - t) * 4) * 0.55
                grey = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
                pink = cv2.merge([cv2.convertScaleAbs(grey, alpha=0.85, beta=40), cv2.convertScaleAbs(grey, alpha=0.55, beta=10), cv2.convertScaleAbs(grey, alpha=1.1, beta=60)])
                out = cv2.addWeighted(out, 1 - k, pink, k, 0)
            elif e["effect"] == "dark":
                k = min(1.0, (t - e["t"]) / max(0.4, e["end"] - e["t"]))
                out = (out * (1 - k + k * shade)).astype(np.uint8)
            elif e["effect"] == "black":
                out = dark.copy()
            elif e["effect"] == "bw":
                grey = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
                out = cv2.cvtColor(cv2.convertScaleAbs(grey, alpha=1.25, beta=-20), cv2.COLOR_GRAY2BGR)
        for e, picture in images:
            if e["t"] <= t < e["end"]:
                paste(out, picture, t - e["t"], e["end"] - t)
        writer.stdin.write(out.tobytes())
        if n % 15 == 0:
            print(f"frame {n}/{total}", flush=True)


with open(sys.argv[2], encoding="utf-8") as f:
    JOB = json.load(f)
{"faces": faces, "track": track, "audio": audio, "video": video}[sys.argv[1]](JOB)

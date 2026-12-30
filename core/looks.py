"""Looks of the picture that tell a mood: each takes a finished 1080x1920 BGR frame and returns a new one."""
import math

import cv2
import numpy as np

W, H = 1080, 1920
YY, XX = np.mgrid[0:H, 0:W].astype(np.float32)
# 0 in the middle, 1 towards the edges.
EDGE = np.clip(np.hypot((XX / W - 0.5) * 1.5, (YY / H - 0.5) * 1.5) * 1.9 - 0.45, 0, 1)
INNER = 1 - EDGE
# Half size is enough for something this soft.
ANGLE = np.arctan2(YY[::2, ::2] - H / 2, XX[::2, ::2] - W / 2) / (2 * math.pi)


def ease(x):
    return 1 - (1 - min(1.0, max(0.0, x))) ** 4


def curves(out, *each):
    """One curve per colour (blue, green, red): `(gain, offset)`."""
    ramp = np.arange(256, dtype=np.float32)
    return cv2.LUT(out, np.dstack([np.clip(ramp * a + b, 0, 255).astype(np.uint8)[None] for a, b in each]))


def grey(out, alpha=1.0, beta=0):
    return cv2.cvtColor(cv2.convertScaleAbs(cv2.cvtColor(out, cv2.COLOR_BGR2GRAY), alpha=alpha, beta=beta), cv2.COLOR_GRAY2BGR)


def zoomed(channel, k):
    m = np.float32([[k, 0, W / 2 * (1 - k)], [0, k, H / 2 * (1 - k)]])
    return cv2.warpAffine(channel, m, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def rainbow(out, amount):
    """Colours pulled apart and blurred towards the edges; the middle stays sharp."""
    b, g, r = cv2.split(out)
    far = cv2.merge([zoomed(b, 1 - amount), g, zoomed(r, 1 + amount)])
    small = cv2.blur(cv2.resize(far, (W // 2, H // 2), interpolation=cv2.INTER_AREA), (9, 9))
    far = cv2.resize(small, (W, H), interpolation=cv2.INTER_LINEAR)
    return cv2.blendLinear(out, far, INNER, EDGE)


def label(out, text, x, y, size, colour, thick, border=(0, 0, 0)):
    (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_DUPLEX, size, thick)
    at = (int(x - tw / 2), int(y + th / 2))
    if border is not None:
        cv2.putText(out, text, at, cv2.FONT_HERSHEY_DUPLEX, size, border, thick + 8, cv2.LINE_AA)
    cv2.putText(out, text, at, cv2.FONT_HERSHEY_DUPLEX, size, colour, thick, cv2.LINE_AA)


def framed(out, age, left, head, frame):
    """A small picture in a white frame on black, like a sad photo."""
    # His face in the middle of it, wherever the facecam sits.
    y = int(min(max(head[1] + head[2] * 0.5 - 600, 0), H - 1200))
    part = cv2.resize(out[y:y + 1200], (864, 960), interpolation=cv2.INTER_AREA)
    page = np.zeros_like(out)
    cv2.rectangle(page, (98, 370), (981, 1349), (255, 255, 255), -1)
    page[380:1340, 108:972] = part
    return page


def memory(out, age, left, head, frame, ghost=False):
    """Pale and dim, a bit smaller than the screen: something remembered. As a ghost, the game shines through."""
    pale = cv2.addWeighted(out, 0.4, grey(out), 0.6, 0)
    if ghost:
        h, w = frame.shape[:2]
        cw = int(h * W / H)
        x = (w - cw) // 2
        pale = cv2.addWeighted(pale, 0.72, cv2.resize(frame[:, x:x + cw], (W, H), interpolation=cv2.INTER_LINEAR), 0.34, 0)
    pale = cv2.addWeighted(pale, 0.58, np.full_like(out, (74, 62, 56)), 0.3, 0)
    w, h = 930, 1653
    page = np.zeros_like(out)
    y, x = (H - h) // 2, (W - w) // 2
    page[y:y + h, x:x + w] = cv2.resize(pale, (w, h), interpolation=cv2.INTER_AREA)
    k = min(1.0, age / 0.25, left / 0.2)
    return cv2.addWeighted(out, 1 - k, page, k, 0)


def epic(out, age, left, head, frame):
    """A gangster film: bars, warm light, smoke and sparks."""
    out = curves(out, (0.85, -6), (1.18, -8), (1.39, -9))
    rng = np.random.default_rng(21)
    light = np.zeros((H // 2, W // 2, 3), np.uint8)
    for _ in range(46):
        speed, x, phase, size = rng.uniform(0.18, 0.5), rng.uniform(0, 1), rng.uniform(0, 1), rng.integers(1, 4)
        up = (phase + age * speed) % 1
        px, py = (x + 0.06 * math.sin(age * 2 + phase * 9)) * W / 2, (1.02 - up) * H / 2
        glow = 1 - up
        cv2.line(light, (int(px), int(py)), (int(px + 2), int(py + 7 + 14 * speed)), (int(40 * glow), int(170 * glow), int(255 * glow)), int(size), cv2.LINE_AA)
    light = cv2.add(light, cv2.GaussianBlur(light, (0, 0), 5))
    out = cv2.add(out, cv2.resize(light, (W, H), interpolation=cv2.INTER_LINEAR))
    bar = int(190 * ease(age / 0.35))
    out[:bar] = 0
    # Never over his mouth.
    low = int(min(bar, max(60, H - head[1] - head[2] * 1.45)))
    out[H - low:] = 0
    return out


def bolt(rng, start, stop, wild):
    points = [start, stop]
    while wild > 6:
        points = [q for a, b in zip(points, points[1:]) for q in (a, ((a[0] + b[0]) / 2 + rng.uniform(-wild, wild), (a[1] + b[1]) / 2 + rng.uniform(-wild, wild) * 0.4))] + [points[-1]]
        wild /= 2
    return np.int32(points)


def threat(out, age, left, head, frame):
    """Black and white, and lightning beside his face."""
    out = grey(out, 1.35, -38)
    strike = age % 0.95
    if strike < 0.34:
        rng = np.random.default_rng(int(age / 0.95) * 7 + int(strike / 0.09) + 3)
        side = 1 if int(age / 0.95) % 2 == 0 else -1
        x = head[0] + side * max(230, head[2] * 0.55)
        light = np.zeros((H, W, 3), np.uint8)
        main = bolt(rng, (x + side * 160, -20), (x - side * 40, H * 0.86), 190)
        cv2.polylines(light, [main], False, (255, 255, 255), 15, cv2.LINE_AA)
        for i in rng.integers(4, len(main) - 4, 3):
            px, py = main[i]
            cv2.polylines(light, [bolt(rng, (px, py), (px + side * rng.uniform(140, 380), py + rng.uniform(150, 420)), 70)], False, (190, 190, 190), 4, cv2.LINE_AA)
        glow = cv2.resize(cv2.GaussianBlur(cv2.resize(light, (W // 6, H // 6), interpolation=cv2.INTER_AREA), (0, 0), 7), (W, H), interpolation=cv2.INTER_LINEAR)
        k = 1 - strike / 0.34
        out = cv2.convertScaleAbs(out, alpha=1 + 0.9 * max(0.0, 1 - strike / 0.08))
        out = cv2.addWeighted(cv2.add(out, cv2.convertScaleAbs(glow, alpha=1.6 * k)), 1, light, min(1.0, k * 2), 0)
    return out


def glory(out, age, left, head, frame):
    """Admired: strong colours, a rainbow around it."""
    hsv = cv2.cvtColor(out, cv2.COLOR_BGR2HSV)
    hsv[:, :, 1] = cv2.convertScaleAbs(hsv[:, :, 1], alpha=1.4)
    out = cv2.convertScaleAbs(cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR), alpha=1.1, beta=6)
    return rainbow(out, 0.035 + 0.05 * max(0.0, 1 - age / 0.4))


def fried(out, age, left, head, frame):
    """A picture saved a hundred times: burnt colours and edges."""
    soft = cv2.GaussianBlur(out, (0, 0), 5)
    out = cv2.addWeighted(out, 3.2, soft, -2.2, 0)
    return curves(out, (1.75, -58), (1.7, -54), (2.3, -106))


FORMULAS = ("x - y", "E = mc", "A = 1/2 bh", "(a+b)(a-b)", "x + 2 = 7", "sin(90)", "3.14159", "f(x) = ?", "2 + 2 = 5", "dy/dx", "a : b = c", "10% x 0")


def formulas(out, age, left, head, frame):
    """His plan, as he sees it: mathematics drifting over everything."""
    out = rainbow(cv2.convertScaleAbs(out, alpha=0.8), 0.02)
    chalk = np.zeros_like(out)
    rng = np.random.default_rng(5)
    for i, text in enumerate(FORMULAS):
        depth = rng.uniform(0.6, 1.5)
        x = (rng.uniform(0, 1) + age * 0.07 * depth * (1 if i % 2 else -1)) % 1.3 - 0.15
        y = (i + rng.uniform(0.1, 0.9)) / len(FORMULAS) * 0.9 + 0.05 - age * 0.01 * depth
        label(chalk, text, x * W, y * H, 1.7 * depth, (255, 255, 255), int(3 * depth) + 1, None)
    return cv2.addWeighted(out, 1, chalk, 0.72 * min(1.0, age / 0.4, left / 0.2), 0)


def sweat(out, age, left, head, frame):
    x, top, size = head
    rng = np.random.default_rng(12)
    layer = out.copy()
    for i in range(9):
        start = i * 0.16
        if age < start:
            continue
        run = ((age - start) * rng.uniform(0.35, 0.6)) % 1.1
        px = x + rng.uniform(-0.42, 0.42) * size
        py = top + size * (0.42 + rng.uniform(0, 0.25) + 0.6 * run)
        r = max(5, size * 0.034)
        drop = np.int32([(px + r * math.sin(a) * (1 if math.cos(a) < 0.2 else 1 - math.cos(a) * 0.75), py - r * math.cos(a) * (2.3 if math.cos(a) > 0 else 1.2)) for a in np.linspace(0, 2 * math.pi, 22)])
        cv2.fillPoly(layer, [drop], (250, 226, 170), cv2.LINE_AA)
        cv2.polylines(layer, [drop], True, (255, 255, 255), 2, cv2.LINE_AA)
        cv2.circle(layer, (int(px - r * 0.3), int(py)), max(1, int(r * 0.25)), (255, 255, 255), -1, cv2.LINE_AA)
    return cv2.addWeighted(layer, 0.85, out, 0.15, 0)


def loading(out, age, left, head, frame):
    """His brain is loading, and stops at 95 percent."""
    out = cv2.addWeighted(out, 0.35, grey(out), 0.65, 0)
    x = min(max(head[0], 340), W - 340)
    y = min(max(head[1] + head[2] * 0.12, 260), H - 300)
    done = min(0.95, 0.95 * ease(age / max(0.6, (age + left) * 0.6)))
    x0, x1, y0, y1 = int(x - 270), int(x + 270), int(y), int(y + 62)
    label(out, "Loading" + "." * (int(age * 3) % 4), x - 120, y - 42, 1.7, (255, 255, 255), 3)
    cv2.rectangle(out, (x0 - 5, y0 - 5), (x1 + 5, y1 + 5), (0, 0, 0), -1)
    cv2.rectangle(out, (x0, y0), (x1, y1), (255, 255, 255), 4)
    for i in range(int(20 * done)):
        cv2.rectangle(out, (x0 + 12 + i * 26, y0 + 12), (x0 + 29 + i * 26, y1 - 12), (255, 255, 255), -1)
    label(out, f"{int(done * 100)}%", x1 - 50, y1 + 48, 1.5, (255, 255, 255), 3)
    return out


def confused(out, age, left, head, frame):
    x, top, size = head
    reach = max(size, 300)
    for i, (dx, dy, big) in enumerate(((-0.72, 0.1, 1.0), (0.74, 0.3, 1.2), (-0.62, 0.75, 1.2), (0.6, -0.12, 0.85), (0.78, 0.9, 0.9))):
        pop = ease((age - i * 0.13) / 0.2)
        if pop <= 0.1:
            continue
        px = min(max(x + dx * reach, 80), W - 80)
        py = min(max(top + dy * reach + 12 * math.sin(age * 5 + i * 2), 150), H - 150)
        label(out, "?", px, py, 4.2 * big * pop, (40, 220, 255), max(2, int(13 * big * pop)))
    return out


def green(out, age, left, head, frame):
    """Granted."""
    g = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
    tint = cv2.merge([cv2.convertScaleAbs(g, alpha=0.1), cv2.convertScaleAbs(g, alpha=1.05, beta=40), cv2.convertScaleAbs(g, alpha=0.3)])
    k = 0.85 * min(1.0, 0.35 + left / 0.5)
    return cv2.addWeighted(out, 1 - k, tint, k, 0)


def rays(out, age, left, head, frame):
    """The title page of a later time."""
    turn = (ANGLE * 18 + age * 0.35) % 1
    page = np.where((turn < 0.5)[:, :, None], np.uint8([38, 148, 240]), np.uint8([28, 112, 214]))
    page = (page * (1 - 0.45 * EDGE[::2, ::2, None])).astype(np.uint8)
    return cv2.resize(page, (W, H), interpolation=cv2.INTER_LINEAR)


LOOKS = {"frame": framed, "memory": memory, "ghost": lambda *a: memory(*a, ghost=True), "epic": epic, "threat": threat, "glory": glory, "fried": fried,
         "formulas": formulas, "sweat": sweat, "loading": loading, "confused": confused, "green": green, "rays": rays}

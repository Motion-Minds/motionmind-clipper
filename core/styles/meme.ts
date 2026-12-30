// "Meme": Indonesian EXE-style gaming edits (studied from Drazen Kanzen's). Nothing happens without a reason: the clip is read
// as a row of moments (he starts something, a joke falls flat, he spots something, it scares him) and each kind of moment
// has its own way of being told. Silence is one of the effects.
import { readMoments, sentences } from "./moments.ts";
import { type EditEvent, type Effect, type Moment, type Sound, STEP, type Style, type StyleContext, type View } from "./types.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The loudest moment within a few seconds of the peak: where the scream is, to 0.05 s. */
export function impactAt({ energy, peak, duration }: StyleContext): number {
  let best = Math.min(peak, duration);
  let top = -1;
  for (let i = 0; i < energy.length; i++) {
    const t = i * STEP;
    if (Math.abs(t - peak) <= 6 && t > 0.5 && t < duration - 0.8 && energy[i] > top) {
      top = energy[i];
      best = t;
    }
  }
  // Back to where that sound starts.
  let i = Math.round(best / STEP);
  while (i > 0 && best - i * STEP < 0.6 && energy[i - 1] > top * 0.45) i--;
  return r2(i * STEP);
}

/** Silences longer than 1.6 s, trimmed to 0.5 s on each side; never a moment (without any: the run-up to the impact and the reaction to it). */
export function deadAir({ duration, phrases }: StyleContext, impact: number, moments: Moment[] = []): { t: number; end: number }[] {
  // Music lies under the rest, and a context card moves to where the clip starts.
  moments = moments.filter((m) => m.kind !== "backsound" && m.kind !== "context");
  const busy = [...phrases.map((p) => [p.start - 0.5, p.end + 0.5]), ...(moments.length ? moments.map((m) => [m.t - 0.15, m.kind === "freeze" ? m.t : m.end + 0.15]) : [[impact - 2.6, impact + 3]])].sort((a, b) => a[0] - b[0]);
  const cuts: { t: number; end: number }[] = [];
  let at = 0;
  for (const [a, b] of [...busy, [duration, duration]]) {
    if (a - at > 0.6) cuts.push({ t: r2(at), end: r2(Math.min(a, duration)) });
    at = Math.max(at, b);
  }
  // Without speech there is nothing to anchor on: keep at least 7 s around the impact.
  const kept = duration - cuts.reduce((n, c) => n + c.end - c.t, 0);
  const outro = moments.find((m) => m.kind === "outro");
  if (kept >= 7 || moments.filter((m) => m !== outro).length > 2) return cuts;
  const from = Math.max(0, impact - 5);
  return [{ t: 0, end: r2(from) }, { t: r2(Math.min(duration, from + 10)), end: outro ? outro.t : duration }].filter((c) => c.end - c.t > 0.3);
}

type Draft = { events: EditEvent[]; /** Speech in these parts is shown another way. */ silentText: [number, number][] };

/** Seconds it takes to read a card. */
const reading = (text: string) => Math.min(5, Math.max(2, 0.8 + text.split(/\s+/).length * 0.28));

/** How each kind of moment is told. `last` is the end of the clip. */
function tell(m: Moment, ctx: StyleContext, d: Draft): void {
  const { duration, face } = ctx;
  const close: View = face ? "face" : "game";
  const { t, end } = m;
  const put = (e: EditEvent) => {
    const from = r2(Math.max(0, e.t));
    const to = r2(e.type === "freeze" ? e.end : Math.min(duration, e.end));
    if (to - from > 0.02) d.events.push({ ...e, t: from, end: to });
  };
  const cam = (a: number, b: number, view: View, extra: object = {}) => put({ type: "camera", t: a, end: b, view, ...extra });
  const sound = (at: number, name: Sound, seconds = 0.4) => put({ type: "sound", t: at, end: at + seconds, sound: name });
  const effect = (a: number, b: number, name: Effect) => put({ type: "effect", t: a, end: b, effect: name });
  const spot = m.x != null && m.y != null ? { x: m.x, y: m.y } : null;
  const title = (a: number, b: number) => m.text && put({ type: "text", kind: "title", t: a, end: b, text: m.text });

  switch (m.kind) {
    case "start":
      cam(t, end, close);
      sound(t - 0.08, "whoosh");
      break;
    case "name":
      cam(t, end, "game", spot ?? {});
      sound(t, "snap", 0.2);
      effect(t, t + 0.1, "flash");
      title(t, end);
      break;
    case "garing":
      // The silence is the joke: nothing else may move.
      cam(t, end, close);
      put({ type: "quiet", t, end });
      sound(t + 0.35, "crow", Math.max(0.5, end - t - 0.35));
      effect(t + 0.2, end, "stretch");
      break;
    case "laugh":
      cam(t, end, close);
      effect(t + 0.1, end, "stretch");
      effect(end - 0.12, end, "flash");
      break;
    case "chat": {
      cam(t, end, close, { zoom: 0.94 });
      const lines = m.lines ?? [];
      lines.forEach((text, i) => {
        const at = t + i * Math.min(0.28, (end - t) / (lines.length + 1));
        put({ type: "chat", t: at, end, text });
        sound(at, "tick", 0.05);
      });
      break;
    }
    case "awkward":
      cam(t, end, "away");
      title(t + 0.35, end);
      if (!ctx.phrases.some((p) => p.end > t + 0.3 && p.start < end - 0.3)) {
        put({ type: "quiet", t, end });
        // The awkward chime first, then nobody laughs.
        sound(t + 0.1, "awkward", 1.4);
        if (end - t > 2.6) sound(t + 1.7, "crow", 1.4);
      }
      break;
    case "explain":
    case "fast":
      put({ type: "voice", t, end });
      if (m.kind === "explain" && spot) {
        cam(t, end, "game", spot);
        put({ type: "mark", shape: "lens", t: t + 0.25, end, ...spot });
        sound(t + 0.2, "whoosh");
      } else {
        // Closer with every few words, until it is too close.
        const starts = ctx.phrases.map((p) => p.start).filter((s) => s > t + 0.4 && s < end - 0.4).filter((s, i, all) => i === 0 || s - all[i - 1] > 0.3);
        [t, ...starts].forEach((from, i, all) => cam(from, all[i + 1] ?? end, close, { zoom: Math.min(1.7, 0.85 + (0.85 * i) / Math.max(4, all.length)) }));
      }
      break;
    case "realise":
      cam(t, end, close);
      effect(t + (end - t) * 0.35, end, "stretch");
      sound(end - 0.3, "scratch");
      put({ type: "freeze", look: "black", t: end, end: end + 0.5 });
      break;
    case "meanwhile":
      put({ type: "freeze", look: "black", t: Math.max(0.1, t), end: Math.max(0.1, t) + 1.5, text: m.text ?? "sementara itu…" });
      break;
    case "notice":
      cam(t, end, "game", { ...(spot ?? {}), zoom: spot ? 1.15 : 1 });
      put({ type: "mark", shape: m.mark ?? (spot ? "ring" : "question"), t: t + 0.18, end, ...(spot ?? { x: 0.5, y: 0.3 }) });
      // "Huh?" waits until he has asked; the others hit with the mark.
      if (m.mark === "lens") {
        sound(t + 0.02, "whoosh");
        sound(t + 0.42, "thud", 1.1);
      }
      else if (m.mark === "question" || (!m.mark && !spot)) sound(Math.max(t + 0.18, end - 0.4), "huh", 0.35);
      else sound(t + 0.18, m.mark === "alert" ? "alert" : "thud", 0.5);
      break;
    case "tense": {
      // Slowly closer, darker, and then no sound at all: the scare needs the hole before it.
      const hole = Math.min(0.6, (end - t) * 0.35);
      if (spot) cam(t, end, "game", { ...spot, zoom: 1.1 });
      else cam(t, end, close, { zoom: 0.88 });
      effect(t, end, "dark");
      // Music that is already playing builds it up better than a drone on top.
      if (!(ctx.moments ?? []).some((b) => b.kind === "backsound" && b.t < end - hole && b.end > t + 0.3)) sound(t, "drone", end - t - hole);
      put({ type: "quiet", t: end - hole, end });
      break;
    }
    case "shock": {
      // First what he sees, then what it does to him.
      const turn = end - t < 1 ? end : t + 0.55;
      cam(t, turn, "game", spot ?? {});
      cam(turn, end, close, { zoom: 1.2 });
      sound(t, "boom", 1.2);
      effect(t, t + 0.12, "flash");
      effect(t, Math.min(end, turn + 0.5), "shake");
      effect(turn, Math.min(end, turn + 0.9), "red");
      (m.lines ?? []).forEach((text, i) => {
        const at = turn + 0.5 + i * 0.3;
        if (at > end - 0.3) return;
        put({ type: "chat", t: at, end, text });
        sound(at, "tick", 0.05);
      });
      break;
    }
    case "sad":
      cam(t, end, close, { zoom: 0.95 });
      effect(t, end, "bw");
      sound(t, "violin", end - t);
      break;
    case "romance":
      cam(t, end, close, { zoom: 0.95 });
      effect(t, end, "pink");
      sound(t, "love", 1);
      break;
    case "aside":
      cam(t, end, close, { zoom: 0.8 });
      if (m.sound) sound(t, m.sound, 0.5);
      if (m.text) {
        put({ type: "text", kind: "aside", t, end, text: m.text });
        d.silentText.push([t, end]);
      }
      break;
    case "rage": {
      // One step closer with every sentence, never at full size from the start.
      const starts = ctx.phrases.map((p) => p.start).filter((s, i, all) => s > t + 0.35 && s < end - 0.25 && (i === 0 || s - all[i - 1] > 0.25)).slice(0, 7);
      const steps = [t, ...(starts.length ? starts : [t + (end - t) / 3, t + ((end - t) * 2) / 3])];
      steps.forEach((from, i) => {
        cam(from, steps[i + 1] ?? end, close, { zoom: r2(0.85 + (0.75 * i) / Math.max(2, steps.length - 1)) });
        if (i) effect(from, from + 0.22, "shake");
      });
      effect(t, end, "rage");
      if (m.sound) sound(t, m.sound, 0.5);
      break;
    }
    case "message":
      cam(t, end, close, { zoom: 0.9 });
      effect(t, end, "blur");
      put({ type: "text", kind: "message", t, end, text: m.text ?? "" });
      sound(t, "pop", 0.2);
      // The card already says what he reads.
      d.silentText.push([t, end]);
      break;
    case "footnote":
      put({ type: "text", kind: "note", t, end, text: m.text ?? "" });
      break;
    case "context":
      put({ type: "freeze", look: "blur", t, end: t + Math.max(end - t, reading(m.text ?? "")), text: m.text, sound: m.sound ?? "silly" });
      break;
    case "old":
      cam(t, end, close, { zoom: 0.92 });
      effect(t, end, "old");
      if (m.sound) put({ type: "music", sound: m.sound, t, end });
      break;
    case "split":
      cam(t, end, face ? "split" : "game", spot ?? {});
      break;
    case "excuse":
      cam(t, end, close, { zoom: 0.8 });
      effect(t, end, "frame");
      put({ type: "text", kind: "caption", t, end, text: m.text ?? "" });
      if (m.sound !== undefined || end - t > 1.5) put({ type: "music", sound: m.sound ?? "violin", t, end });
      d.silentText.push([t, end]);
      break;
    case "thinking":
      cam(t, end, close, { zoom: 0.85 });
      effect(t, end, "formulas");
      put({ type: "music", sound: m.sound ?? "silly", t, end });
      break;
    case "epic":
      cam(t, end, spot ? "game" : close, { ...(spot ?? {}), zoom: 0.92 });
      effect(t, end, "epic");
      sound(t, "boom", 1.2);
      if (m.sound) put({ type: "music", sound: m.sound, t, end });
      title(t + 0.4, end);
      break;
    case "threat":
      cam(t, end, close, { zoom: 1.1 });
      effect(t, end, "threat");
      for (let at = t; at < end - 0.3; at += 1.9) sound(at, "boom", 1);
      break;
    case "sing":
      cam(t, end, close, { zoom: 0.85 });
      effect(t, end, "ghost");
      put({ type: "text", kind: "lyric", t: t + 0.4, end, text: m.text ?? "emang gitu liriknya" });
      break;
    case "flashback":
      cam(t, end, spot ? "game" : "wide", spot ?? {});
      effect(t, end, "memory");
      title(t + 0.2, end);
      if (m.sound) put({ type: "music", sound: m.sound, t, end });
      break;
    case "glory":
      cam(t, end, "game", spot ?? {});
      effect(t, end, "glory");
      sound(t, m.sound ?? "ding", 0.8);
      title(t + 0.3, end);
      break;
    case "fried":
      cam(t, end, close, { zoom: 1.35 });
      effect(t, end, "fried");
      effect(t, Math.min(end, t + 0.35), "shake");
      sound(t, m.sound ?? "boom", 1);
      break;
    case "nervous":
      cam(t, end, close, { zoom: 1.05 });
      effect(t, end, "sweat");
      for (let at = t; at < end - 0.1; at += 0.5) sound(at, "tick", 0.05);
      break;
    case "stuck":
      cam(t, end, close, { zoom: 0.8 });
      effect(t, end, "loading");
      // The bar is where the words would be, and he has none.
      d.silentText.push([t, end]);
      break;
    case "confused":
      cam(t, end, close, { zoom: 0.8 });
      effect(t, end, "confused");
      sound(t + 0.1, m.sound ?? "huh", 0.35);
      break;
    case "swarm": {
      cam(t, end, "wide");
      effect(t, end, "blur");
      const lines = (m.lines ?? []).slice(0, 6);
      lines.forEach((text, i) => {
        // Faster and faster.
        const at = t + (end - t) * 0.65 * (1 - (1 - i / lines.length) ** 1.6);
        put({ type: "text", kind: "swarm", t: at, end, text });
        sound(at, "pop", 0.1);
      });
      d.silentText.push([t, end]);
      break;
    }
    case "approve":
      cam(t, end, close);
      effect(t, end, "green");
      sound(t, m.sound ?? "ding", 0.8);
      title(t, end);
      break;
    case "later":
      put({ type: "freeze", look: "rays", t: Math.max(0.1, t), end: Math.max(0.1, t) + Math.min(3, Math.max(1.6, end - t)), text: m.text ?? "beberapa saat kemudian…", sound: m.sound ?? "silly" });
      break;
    case "banner":
      put({ type: "text", kind: "banner", t, end, text: m.text ?? "" });
      break;
    case "inside":
      cam(t, end, close, { zoom: 0.95 });
      effect(t, end, "bw");
      put({ type: "text", kind: "aside", t: t + 0.3, end, text: `*${(m.text ?? "help").replace(/^\*|\*$/g, "")}*` });
      if (m.sound) sound(t, m.sound, 1);
      d.silentText.push([t, end]);
      break;
    case "disaster":
      cam(t, end, "game", { ...(spot ?? {}), zoom: 0.9 });
      effect(t, t + 0.45, "flash");
      effect(t, t + 0.5, "shake");
      sound(t, m.sound ?? "boom", 1.2);
      // Nobody says a word.
      put({ type: "quiet", t: t + 0.05, end });
      title(Math.min(end - 0.6, t + 1.2), end);
      d.silentText.push([t, end]);
      break;
    case "quote":
      cam(t, end, close, { zoom: 0.95 });
      put({ type: "text", kind: "quote", t, end, text: m.text ?? "" });
      d.silentText.push([t, end]);
      break;
    case "other":
      cam(t, end, "game", spot ?? {});
      if (m.text) put({ type: "text", kind: "other", t, end, text: m.text });
      else for (const p of ctx.phrases) if (p.start < end - 0.1 && p.end > t + 0.1) put({ type: "text", kind: "other", t: Math.max(t, p.start), end: Math.min(end, p.end), text: p.text });
      d.silentText.push([t, end]);
      break;
    case "backsound":
      if (m.sound) put({ type: "music", sound: m.sound, t, end });
      break;
    case "outro": {
      // The picture waits on his stretched face until the voice is done.
      const stop = end - 0.08;
      cam(t, end, close, { zoom: 1.1 });
      effect(t, end, "stretch");
      sound(t, m.sound ?? "getout", 1);
      // What is left of the clip after it stays silent: the voice has the last word.
      put({ type: "quiet", t: stop, end });
      put({ type: "freeze", look: "still", t: stop, end: stop + Math.max(0.3, 1.15 - (end - t)) });
      break;
    }
    case "freeze":
      put({ type: "freeze", look: "still", t, end, ...(m.text ? { text: m.text } : {}) });
      sound(t, m.sound ?? "shutter", 0.5);
      break;
  }
}

export const meme: Style = {
  id: "meme",
  label: "Meme",
  about: "Every move has a reason: silence and crows for flat jokes, the magnifier for what he spots, his face for how it feels",
  plan(ctx) {
    const { duration, phrases, face, energy } = ctx;
    const impact = impactAt(ctx);
    const moments = [...(ctx.moments ?? readMoments(ctx, impact))].sort((a, b) => a.t - b.t);
    const draft: Draft = { events: [], silentText: [] };
    const events = draft.events;
    const cuts = deadAir(ctx, impact, moments);
    for (const m of moments) {
      const cut = m.kind === "context" && cuts.find((c) => m.t >= c.t - 0.15 && m.t < c.end);
      const at = cut ? cut.end + 0.1 : Math.max(0.1, m.t);
      tell(m.kind === "context" ? { ...m, t: at, end: at + m.end - m.t } : m, ctx, draft);
    }
    for (const c of cuts) events.push({ type: "cut", ...c });

    // Between the moments the camera only follows who matters: him while he talks, the game while he plays.
    const told = events.filter((e) => e.type === "camera").sort((a, b) => a.t - b.t);
    const rest: EditEvent[] = [];
    const quiet = (from: number, to: number) => {
      let t = from;
      const shot = (end: number, view: View) => {
        if (end - t > 0.02) rest.push({ type: "camera", t: r2(t), end: r2(end), view });
        t = Math.max(t, end);
      };
      for (const s of face ? sentences(phrases) : []) {
        const a = Math.max(from, s.start - 0.06);
        const b = Math.min(to, s.end);
        if (b - a < 0.7) continue;
        shot(a - t < 0.5 ? t : a, "wide");
        shot(to - b < 0.6 ? to : b, "face");
      }
      shot(to, "wide");
    };
    let at = 0;
    for (const e of told) {
      if (e.t - at > 0.05) quiet(at, e.t);
      at = Math.max(at, e.end);
    }
    if (duration - at > 0.05) quiet(at, duration);
    events.push(...rest);
    // No gaps: a shot lasts until the next one.
    const shots = events.filter((e) => e.type === "camera").sort((a, b) => a.t - b.t);
    shots.forEach((s, i) => (s.end = r2(shots[i + 1]?.t ?? duration)));
    if (shots[0]) shots[0].t = 0;

    for (const p of phrases) {
      if (draft.silentText.some(([a, b]) => p.start < b - 0.1 && p.end > a + 0.1)) continue;
      const i = Math.floor(p.start / STEP);
      const loud = Math.max(...energy.slice(i, Math.ceil(p.end / STEP) + 1), 0) > 0.8;
      events.push({ type: "text", kind: "say", t: r2(p.start), end: r2(Math.min(duration, p.end)), text: loud ? p.text.toUpperCase() : p.text });
    }
    return events.filter((e) => e.end - e.t > 0.02).sort((a, b) => a.t - b.t);
  },
};

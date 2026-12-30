// Cuts → output time. No Node imports.
import type { EditEvent } from "./styles/types.ts";

/** Start, end, and how long the last frame is held after it (a freeze). */
export type Part = [number, number, number];

/** The parts of the clip that stay once the cuts are out, split where the picture freezes. */
export function keptParts(events: EditEvent[], duration: number): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const c of events.filter((e) => e.type === "cut").sort((a, b) => a.t - b.t)) {
    if (c.t - at > 0.05) parts.push([at, Math.min(c.t, duration), 0]);
    at = Math.max(at, c.end);
  }
  if (duration - at > 0.05) parts.push([at, duration, 0]);
  for (const e of events) {
    if (e.type !== "freeze") continue;
    const i = parts.findIndex(([a, b]) => e.t > a && e.t <= b);
    if (i < 0) continue;
    const [a, b, hold] = parts[i];
    const rest: Part[] = b - e.t > 0.05 ? [[e.t, b, hold]] : [];
    parts.splice(i, 1, [a, rest.length ? e.t : b, e.end - e.t + (rest.length ? 0 : hold)], ...rest);
  }
  return parts;
}

/**
 * A freeze holds the frame before it, so one right where the footage starts (0 s, or the end of a cut) has nothing to
 * hold and would only cover the moving picture. Such a freeze moves 0.1 s on and keeps its length.
 */
export function placeFreezes(events: EditEvent[], duration: number): EditEvent[] {
  const parts = keptParts(events.filter((e) => e.type === "cut"), duration);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return events.map((e) => {
    const part = e.type === "freeze" && parts.find(([a, b]) => e.t >= a && e.t < a + 0.05 && b - a > 0.1);
    return part ? { ...e, t: r2(part[0] + 0.1), end: r2(part[0] + 0.1 + e.end - e.t) } : e;
  });
}

/** Clip seconds → output seconds; a time inside a cut lands on the cut. */
export function toOutput(t: number, parts: Part[]): number {
  let out = 0;
  for (const [a, b, hold] of parts) {
    if (t <= a) break;
    out += Math.min(t, b) - a + (t > b ? hold : 0);
  }
  return out;
}

/** Everything but the cuts, in output seconds; what falls inside a cut is gone. */
export function applyCuts(events: EditEvent[], parts: Part[]): EditEvent[] {
  return events
    .filter((e) => e.type !== "cut")
    .flatMap((e): EditEvent[] => {
      const t = toOutput(e.t, parts);
      // The camera does not move on until the freeze is over.
      const hold = e.type === "camera" ? (parts.find(([, b, h]) => h && b === e.t)?.[2] ?? 0) : 0;
      if (e.type !== "freeze") return [{ ...e, t: t + hold, end: toOutput(e.end, parts) }];
      const end = t + e.end - e.t;
      const out: EditEvent[] = e.look === "still" ? [] : [{ type: "effect", effect: e.look, t, end }];
      if (e.text) out.push({ type: "text", kind: e.look === "black" || e.look === "rays" ? "card" : e.look === "blur" ? "context" : "title", text: e.text, t, end });
      if (e.sound) out.push({ type: "music", sound: e.sound, solo: true, t, end });
      return out;
    })
    .filter((e) => e.end - e.t > 0.04)
    .sort((a, b) => a.t - b.t);
}

/** Output seconds → clip seconds: what the player of the edited version shows. A freeze stays on its frame. */
export function toClip(t: number, parts: Part[]): number {
  for (const [a, b, hold] of parts) {
    if (t < b - a) return a + t;
    t -= b - a;
    if (t < hold) return b;
    t -= hold;
  }
  return parts.at(-1)?.[1] ?? t;
}

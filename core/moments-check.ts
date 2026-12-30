// Checks moments that come from outside: a person, an agent or Claude.
import { MARKS, type Moment, type MomentKind, MOMENTS, SOUND_NAMES } from "./styles/types.ts";

export const share = (v: unknown) => Math.min(1, Math.max(0, Math.round(Number(v) * 1000) / 1000 || 0));
export const words = (v: unknown, most = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, most);
/** A viewer's message is read in full. */
export const LONG = 240;

/** Moments from a person or an agent, checked like a plan. */
export function checkMoments(input: unknown, duration: number): Moment[] {
  if (!Array.isArray(input) || input.length > 100) throw new Error("moments must be a list");
  return input.map((raw, i): Moment => {
    const m = raw as Record<string, unknown>;
    const fail = (why: string) => new Error(`Moment ${i + 1}: ${why}`);
    if (!Object.hasOwn(MOMENTS, String(m.kind))) throw fail(`unknown kind "${m.kind}" (use ${Object.keys(MOMENTS).join(", ")})`);
    const kind = m.kind as MomentKind;
    const t = Number(m.t);
    const end = kind === "freeze" ? Math.min(Number(m.end), t + 5) : Math.min(Number(m.end), duration);
    if (!(t >= 0 && t <= duration && end > t)) throw fail("the end must be after the start, inside the clip");
    if (m.sound != null && !(SOUND_NAMES as readonly unknown[]).includes(m.sound)) throw fail(`unknown sound (use ${SOUND_NAMES.join(", ")})`);
    if (kind === "backsound" && m.sound == null) throw fail("a backsound needs a sound");
    if (m.mark != null && !(MARKS as readonly unknown[]).includes(m.mark)) throw fail(`unknown mark (use ${MARKS.join(", ")})`);
    const text = words(m.text, kind === "message" ? LONG : undefined);
    if (!text && ["message", "footnote", "context", "excuse", "banner", "quote"].includes(kind)) throw fail(`a ${kind} needs a text`);
    if (kind === "swarm" && !(Array.isArray(m.lines) && m.lines.some((l) => words(l)))) throw fail("a swarm needs lines");
    return {
      kind, t, end,
      ...(text ? { text } : {}),
      ...(Array.isArray(m.lines) ? { lines: m.lines.map((l) => words(l)).filter(Boolean).slice(0, 6) } : {}),
      ...(m.x != null && m.y != null ? { x: share(m.x), y: share(m.y) } : {}),
      ...(m.sound != null ? { sound: m.sound as Moment["sound"] } : {}),
      ...(words(m.why) ? { why: String(m.why).replace(/\s+/g, " ").trim().slice(0, 240) } : {}),
      ...(m.mark != null ? { mark: m.mark as Moment["mark"] } : {}),
    };
  }).sort((a, b) => a.t - b.t);
}

// What happens in a clip, read from the speech and the chat alone: enough for the obvious moments. Irony, and jokes that
// need the picture, take a person or an agent (`cli.ts moments`, DESIGN.md §3.8). No Node imports.
import type { SubtitleCue } from "../jobs.ts";
import type { Moment, StyleContext } from "./types.ts";

const START = /^(oke+|ok|ayo+|yuk|gas+|gass+ken|let'?s go|langsung|mulai|kita (coba|mulai|lanjut))\b/i;
const REALISE = /\b(jujur|oh iya|ternyata|lah kok|loh kok|eh iya|baru sadar|salah ya)\b/i;
const NOTICE = /\b(apa(an)? (itu|tuh|ini)|itu apa(an)?|siapa (itu|tuh|dia)|(liat|lihat) (itu|tuh)|what is (that|this)|who is (that|this))\b/i;
const LAUGH = /(w+k+){2,}|(ha){3,}/i;
const FLAT = /^(garing|krik|sepi|sotoy|l|apasi+h?|gaje|ga lucu|gak lucu)\b/i;
const COMMON = new Set("yang dan itu ini kan nya aja lah sih ya guys gua gue lu kita ada apa bang tidak gak nggak ga udah sama buat mau".split(" "));

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2 && !COMMON.has(w));

/** Phrases joined into what he says in one breath. */
export function sentences(phrases: SubtitleCue[]): SubtitleCue[] {
  const out: SubtitleCue[] = [];
  for (const p of phrases) {
    const last = out[out.length - 1];
    if (last && p.start - last.end < 0.35) Object.assign(last, { end: p.end, text: `${last.text} ${p.text}` });
    else out.push({ ...p });
  }
  return out;
}

export function readMoments(ctx: StyleContext, impact: number): Moment[] {
  const { duration, phrases, chat, energy } = ctx;
  const found: Moment[] = [];
  const said = sentences(phrases);
  const add = (m: Moment) => {
    const end = Math.min(m.end, duration);
    // First come, first served: the strongest reasons are added first.
    if (end - m.t > 0.4 && found.every((f) => m.t >= f.end || end <= f.t)) found.push({ ...m, end });
  };
  if (energy.length) {
    add({ kind: "shock", t: impact, end: impact + 2.2 });
    add({ kind: "tense", t: Math.max(0, impact - 2.4), end: impact });
  }
  let last = -9;
  for (const s of said) {
    const next = said.find((x) => x.start > s.start)?.start ?? duration;
    const flat = chat.filter((c) => c.t > s.end && c.t < s.end + 15 && FLAT.test(c.text));
    const answered = chat.filter((c) => c.t <= s.start && c.t > s.start - 20 && words(c.text).filter((w) => words(s.text).includes(w)).length >= Math.min(2, words(c.text).length) && words(c.text).length > 0);
    if (LAUGH.test(s.text)) add({ kind: "laugh", t: s.start, end: Math.max(s.end, s.start + 1) });
    else if (REALISE.test(s.text)) add({ kind: "realise", t: s.start, end: s.end });
    else if (answered.length) add({ kind: "chat", t: s.start, end: s.end, lines: [...new Set(answered.map((c) => c.text))].slice(0, 3) });
    else if (NOTICE.test(s.text)) {
      // Only the words that ask, not the whole breath around them.
      const p = phrases.find((x) => x.start >= s.start - 0.01 && x.end <= s.end + 0.01 && NOTICE.test(x.text)) ?? s;
      add({ kind: "notice", t: p.start, end: Math.min(p.end, p.start + 1.8), mark: "question" });
    }
    else if (START.test(s.text) && s.start - last > 5) {
      add({ kind: "start", t: s.start, end: s.end });
      last = s.start;
    }
    // A pause after a line that several viewers call unfunny.
    if (flat.length >= 2 && next - s.end > 1.4) add({ kind: "garing", t: s.end, end: Math.min(next, s.end + 2.2) });
  }
  // How these edits say goodbye, when nothing else is going on.
  if (ctx.face && duration > 5) add({ kind: "outro", t: duration - 0.6, end: duration });
  return found.sort((a, b) => a.t - b.t);
}

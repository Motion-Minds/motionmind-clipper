// Word → cue grouping. No Node imports: used by the worker (SRT/TXT) and by the browser (transcript view).
import type { Word } from "./jobs.ts";

export interface Cue {
  start: number;
  end: number;
  words: Word[];
}

/** Whisper splits "cepet-cepet" and "merah-merahnya" at the hyphen; put such pieces back together. */
export function joinHyphens(words: Word[]): Word[] {
  const out: Word[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    // A dash after a pause or a finished phrase starts something new.
    if (prev && /^-[\p{L}\p{N}]/u.test(w.word) && /[\p{L}\p{N}]$/u.test(prev.word) && w.start - prev.end < 0.3)
      out[out.length - 1] = { start: prev.start, end: w.end, word: prev.word + w.word, p: Math.min(prev.p, w.p) };
    else out.push(w);
  }
  return out;
}

/** Group words into short cues: ≤ 7 words, ≤ 3.2 s, break on a pause > 0.6 s or a sentence end. */
export function toCues(words: Word[]): Cue[] {
  const cues: Cue[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length) cues.push({ start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of joinHyphens(words)) {
    const prev = cur[cur.length - 1];
    if (prev && (w.start - prev.end > 0.6 || cur.length >= 7 || w.end - cur[0].start > 3.2 || /[.!?]$/.test(prev.word))) flush();
    cur.push(w);
  }
  flush();
  return cues;
}

export const cueText = (c: Cue) => c.words.map((w) => w.word).join(" ").replace(/\s+([,.!?])/g, "$1");

// Speech → short on-screen phrases for the edit styles. No Node imports.
import { joinHyphens } from "../cues.ts";
import type { SubtitleCue, Word } from "../jobs.ts";

const MAX_WORDS = 3;
const MAX_CHARS = 16;

/** Words in groups of at most 3 (16 characters), each shown until the next one or 0.4 s after it was said. */
export function phrasesFrom(words: Word[]): SubtitleCue[] {
  const groups: Word[][] = [];
  // Words Whisper itself doubts would be big wrong text on screen.
  for (const w of joinHyphens(words).filter((w) => w.p >= 0.2)) {
    const cur = groups[groups.length - 1];
    const prev = cur?.[cur.length - 1];
    if (!cur || cur.length >= MAX_WORDS || w.start - prev.end > 0.35 || /[.,!?]$/.test(prev.word) ||
      [...cur, w].map((x) => x.word).join(" ").length > MAX_CHARS) groups.push([w]);
    else cur.push(w);
  }
  return hold(groups.map((g) => ({ start: g[0].start, end: g[g.length - 1].end, text: g.map((w) => w.word).join(" ") })));
}

/** The user's edited lines, cut into phrases of the same size, spread over each line by length. */
export function phrasesFromCues(cues: SubtitleCue[]): SubtitleCue[] {
  return hold(cues.flatMap((c) => {
    const parts: string[] = [];
    for (const w of c.text.split(/\s+/).filter(Boolean)) {
      const cur = parts[parts.length - 1];
      if (cur && cur.split(" ").length < MAX_WORDS && `${cur} ${w}`.length <= MAX_CHARS && !/[.,!?]$/.test(cur)) parts[parts.length - 1] = `${cur} ${w}`;
      else parts.push(w);
    }
    const total = parts.join("").length || 1;
    let at = c.start;
    return parts.map((text) => {
      const start = at;
      at += ((c.end - c.start) * text.length) / total;
      return { start, end: at, text };
    });
  }));
}

function hold(list: SubtitleCue[]): SubtitleCue[] {
  return list.map((p, i) => ({
    start: Math.round(p.start * 100) / 100,
    end: Math.round(Math.max(p.start + 0.2, Math.min(list[i + 1]?.start ?? Infinity, Math.max(p.end + 0.4, p.start + 0.6))) * 100) / 100,
    text: p.text.replace(/[.,]+$/, ""),
  }));
}

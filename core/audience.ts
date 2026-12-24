// What viewers did (DESIGN.md §3.2): YouTube's "most replayed" graph and the live chat replay, per second.
// Both are optional; a file input or a video without them is scored on audio and picture alone.
import fs from "node:fs";
import readline from "node:readline";

export interface Audience {
  /** "Most replayed" value 0–1 per second. */
  replay?: number[];
  /** Live chat reactions (laughing, shocked) per second. */
  chat?: number[];
}

interface HeatmapPoint {
  start_time: number;
  end_time: number;
  value: number;
}

/** yt-dlp's `heatmap` (about 100 equal parts of the video) spread over seconds. */
export function replayPerSecond(heatmap: unknown, seconds: number): number[] | undefined {
  if (!Array.isArray(heatmap) || heatmap.length < 10) return undefined;
  const out = new Array<number>(seconds).fill(0);
  for (const p of heatmap as HeatmapPoint[]) {
    if (!Number.isFinite(p?.start_time) || !Number.isFinite(p?.end_time) || !Number.isFinite(p?.value)) continue;
    for (let t = Math.max(0, Math.floor(p.start_time)); t < Math.min(seconds, p.end_time); t++) out[t] = Math.max(out[t], p.value);
  }
  return out.some((v) => v > 0) ? out : undefined;
}

/**
 * Laughing or shocked messages, Indonesian and English. Plain message volume is not used: on three test streams it did
 * not follow the "most replayed" graph at all, while these reactions did (DESIGN.md §3.2).
 */
const REACTION = /w+k+w+k|ha?ha?ha|ngakak|\blol\b|😂|🤣|kaget|anji|anjay|serem|jir\b|waduh|jumpsc|takut|omg|😱|!{2,}/iu;

export interface ChatLine {
  t: number;
  text: string;
}

interface ChatAction {
  videoOffsetTimeMsec?: string;
  actions?: {
    addChatItemAction?: {
      item?: { liveChatTextMessageRenderer?: { message?: { runs?: { text?: string; emoji?: { emojiId?: string; shortcuts?: string[] } }[] } } };
    };
  }[];
}

/** Chat messages of yt-dlp's `live_chat` file (one JSON action per line), without who wrote them. */
async function* messages(file: string, seconds: number): AsyncGenerator<ChatLine> {
  for await (const line of readline.createInterface({ input: fs.createReadStream(file, "utf8"), crlfDelay: Infinity })) {
    let action: ChatAction | undefined;
    try {
      action = JSON.parse(line).replayChatItemAction;
    } catch {
      continue;
    }
    // Offset 0 is the waiting room before the stream started.
    const t = Math.floor(Number(action?.videoOffsetTimeMsec ?? 0) / 1000);
    if (!(t > 0) || t >= seconds) continue;
    for (const a of action?.actions ?? []) {
      const runs = a.addChatItemAction?.item?.liveChatTextMessageRenderer?.message?.runs;
      if (runs) yield { t, text: runs.map((r) => r.text ?? r.emoji?.shortcuts?.[0] ?? r.emoji?.emojiId ?? "").join("") };
    }
  }
}

/** Short plain messages that can be shown on screen: no links, mentions, emoji codes or numbers. */
export async function chatLines(file: string, seconds: number): Promise<ChatLine[]> {
  const out: ChatLine[] = [];
  for await (const m of messages(file, seconds)) {
    const text = m.text.replace(/\s+/g, " ").trim();
    if (text.length >= 3 && text.length <= 24 && /^[\p{L}\s.,!?'"-]+$/u.test(text)) out.push({ t: m.t, text });
  }
  return out;
}

/** What several viewers wrote in the 25 s after `t`, most common first. */
export function popularLines(lines: ChatLine[], t: number, count: number): ChatLine[] {
  const groups = new Map<string, { line: ChatLine; n: number }>();
  for (const l of lines) {
    if (l.t < t || l.t > t + 25) continue;
    // "wkwkwkwk" and "WKWK", "seremmm" and "serem" are the same message.
    const key = l.text.toLowerCase().replace(/[^\p{L}\s]/gu, "").replace(/(.)\1+/gu, "$1").replace(/(..)\1+/gu, "$1$1").trim();
    const same = /^[wk]+$/.test(key) ? "wk" : key;
    const g = groups.get(same);
    if (g) g.n++;
    else groups.set(same, { line: l, n: 1 });
  }
  return [...groups.values()].filter((g) => g.n > 1 || REACTION.test(g.line.text)).sort((a, b) => b.n - a.n).slice(0, count).map((g) => g.line);
}

/** Reactions per second from yt-dlp's `live_chat` file (one JSON action per line). Undefined when there are too few. */
export async function chatPerSecond(file: string, seconds: number): Promise<number[] | undefined> {
  const out = new Array<number>(seconds).fill(0);
  let n = 0;
  for await (const m of messages(file, seconds)) {
    if (!REACTION.test(m.text)) continue;
    out[m.t]++;
    n++;
  }
  return n >= 30 ? out : undefined;
}

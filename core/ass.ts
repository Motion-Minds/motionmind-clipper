// Edit events → animated on-screen text (ASS, drawn by ffmpeg's libass) for a 1080×1920 video.
import type { EditEvent } from "./styles/types.ts";

const time = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(cs / 360000)}:${p(Math.floor(cs / 6000) % 60)}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`;
};

/** User text as plain text: no ASS commands. */
const plain = (s: string) => s.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")").replace(/\s+/g, " ").trim();

/** Font size that keeps `text` within `width` on at most two lines; `ratio` is the font's average letter width. */
const fit = (text: string, size: number, width: number, ratio: number) =>
  Math.round(Math.min(size, Math.max(size * 0.45, (width * 1.8) / (text.length * ratio)), width / (Math.max(...text.split(" ").map((w) => w.length)) * ratio)));

const HEAD = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Say,FONT,104,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,-1,0,1,10,3,5,70,70,0,1
Style: Action,FONT,76,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,-1,0,0,100,100,0,0,1,8,2,5,80,80,0,1
Style: Title,Impact,92,&H00000000,&H00000000,&H00FFFFFF,&H00FFFFFF,0,0,0,0,100,100,1,0,3,22,0,5,60,60,0,1
Style: Dark,Impact,92,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,1,0,1,0,0,5,60,60,0,1
Style: Card,Arial,54,&H00161616,&H00161616,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Chat,Arial,56,&H00111111,&H00111111,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,16,0,4,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

const POP = "\\fscx55\\fscy55\\t(0,80,\\fscx112\\fscy112)\\t(80,150,\\fscx100\\fscy100)";

/** Text broken into lines of at most `most` letters. */
const wrap = (text: string, most: number) =>
  text.split(" ").reduce<string[]>((rows, w) => {
    const last = rows[rows.length - 1];
    if (last !== undefined && last.length + w.length + 1 <= most) rows[rows.length - 1] = `${last} ${w}`;
    else rows.push(w);
    return rows;
  }, []);

/** A filled rectangle with round corners, as ASS drawing commands. */
const box = (w: number, h: number, r = 26) =>
  `m ${r} 0 l ${w - r} 0 b ${w} 0 ${w} 0 ${w} ${r} l ${w} ${h - r} b ${w} ${h} ${w} ${h} ${w - r} ${h} l ${r} ${h} b 0 ${h} 0 ${h} 0 ${h - r} l 0 ${r} b 0 0 0 0 ${r} 0`;

/** Where the head is during a remark or caption: [time, x, top of the hair, height of the face], by event index. */
export type Tracks = Record<string, [number, number, number, number][]>;

/** `events` in output time (after cuts). */
export function toAss(events: EditEvent[], tracks: Tracks = {}, font = "Comic Sans MS"): string {
  const lines: string[] = [];
  const add = (layer: number, e: EditEvent, style: string, tags: string, text: string) =>
    lines.push(`Dialogue: ${layer},${time(e.t)},${time(e.end)},${style},,0,0,0,,{${tags}}${text}`);
  const chats = events.filter((e) => e.type === "chat");
  const titles = events.filter((e) => e.type === "text" && e.kind === "title");
  const during = (list: EditEvent[], e: EditEvent) => list.some((x) => x.t < e.end && x.end > e.t);
  // Chat goes at the very top, or under a title.
  const chatTop = chats.some((c) => during(titles, c)) ? 500 : 200;
  /** Any part of the text is on a face shot, also when the camera moves there halfway. */
  const onFace = (e: EditEvent) => events.some((s) => s.type === "camera" && s.view === "face" && Math.min(s.end, e.end) - Math.max(s.t, e.t) > 0.1);
  const onSplit = (e: EditEvent) => events.some((s) => s.type === "camera" && s.view === "split" && Math.min(s.end, e.end) - Math.max(s.t, e.t) > 0.1);
  /** Under the game picture; on a face shot on the chest, so eyes and mouth stay visible. */
  const sayY = (e: EditEvent, index: number) => {
    // On the line between the game and his face.
    if (onSplit(e)) return 960;
    if (!onFace(e)) return 1390;
    const rows = tracks[index] ?? [];
    const [, , top, size] = rows[rows.length >> 1] ?? [0, 0, 0, 0];
    // No room under the chin (a facecam at the bottom of the picture): above the hair instead.
    return top + size * 1.3 > 1440 ? Math.round(Math.max(chats.some((c) => during([c], e)) ? 640 : 330, top - 120)) : 1590;
  };
  const away = events.filter((s) => s.type === "camera" && s.view === "away");
  events.forEach((e, index) => {
    if (e.type === "text") {
      const text = plain(e.text);
      if (!text) return;
      if (e.kind === "say") add(3, e, "Say", `\\pos(540,${sayY(e, index)})\\fs${fit(text, 150, 940, 0.55)}${POP}`, text);
      else if (e.kind === "aside") {
        const rows = tracks[index];
        if (!rows?.length) return add(3, e, "Say", `\\pos(540,${onFace(e) ? 330 : 1390})\\fs${fit(text, 130, 940, 0.55)}${POP}`, text);
        // One short line per step, each moving to where the head is next.
        rows.slice(0, -1).forEach(([t, x, top, size], i) => {
          const [t2, x2, top2] = rows[i + 1];
          const fs = fit(text, Math.min(130, Math.max(64, size * 0.34)), 940, 0.55);
          const half = Math.min(500, text.length * fs * 0.29);
          const at = (x: number, y: number) => `${Math.round(Math.min(1050 - half, Math.max(30 + half, x)))},${Math.round(Math.min(1700, Math.max(150, y - fs * 0.55)))}`;
          add(3, { ...e, t, end: Math.min(e.end, t2) }, "Say", `\\move(${at(x, top)},${at(x2, top2)})\\fs${fs}`, text);
        });
      } else if (e.kind === "action") add(3, e, "Action", `\\pos(540,${onFace(e) ? 1640 : 1130})\\fs${fit(text, 110, 900, 0.55)}\\fad(60,100)${POP}`, `*${text.replace(/^\*|\*$/g, "")}*`);
      else if (e.kind === "note") {
        // On the lower edge of the game picture; over his hair on a face shot, under a title or chat.
        const y = onSplit(e) ? 830 : !onFace(e) ? 1210 : during([...titles, ...chats], e) ? 1700 : 230;
        add(4, e, "Action", `\\pos(540,${y})\\fs${fit(text, 66, 940, 0.55)}\\bord5\\fad(120,120)`, `*${text.replace(/^\*|\*$/g, "")}*`);
      } else if (e.kind === "context") {
        const fs = text.length > 60 ? 84 : 100;
        const rows = wrap(text.toUpperCase(), Math.floor(940 / (fs * 0.48)));
        add(4, e, "Dark", `\\pos(540,960)\\q2\\fs${fs}\\fad(150,150)`, `{\\c&H28F0FA&}KONTEKS:{\\c&HFFFFFF&}\\N${rows.join("\\N")}`);
      } else if (e.kind === "message") {
        const fs = text.length > 120 ? 58 : 68;
        // Capitals are wider.
        const rows = wrap(text, Math.floor(840 / (fs * (text === text.toUpperCase() ? 0.56 : 0.43))));
        const [w, h, x] = [920, rows.length * fs * 1.16 + 76, 80];
        const y = Math.round(900 - h / 2);
        const fade = "\\fad(90,90)";
        add(4, e, "Card", `\\pos(${x + 10},${y + 12})\\1c&H000000&\\1a&H50&${fade}\\p1`, box(w, Math.round(h)));
        add(5, e, "Card", `\\pos(${x},${y})\\1c&HFFFFFF&${fade}\\p1`, box(w, Math.round(h)));
        add(5, e, "Card", `\\pos(${x},${y - 84})\\1c&H161616&${fade}\\p1`, box(290, 74, 20));
        add(6, e, "Card", `\\an5\\pos(${x + 145},${y - 47})\\fs46\\1c&H28F0FA&${fade}`, "VIEWER");
        rows.forEach((row, i) => add(6, e, "Card", `\\pos(${x + 40},${Math.round(y + 36 + i * fs * 1.16)})\\q2\\fs${fs}${fade}`, row));
      } else if (e.kind === "caption") add(4, e, "Dark", `\\pos(540,1450)\\fs${fit(text, 92, 940, 0.5)}`, text.toUpperCase());
      else if (e.kind === "lyric") add(4, e, "Dark", `\\pos(540,330)\\fs${fit(text, 88, 800, 0.5)}\\1c&HC8C4C0&\\1a&H30&\\fad(300,200)`, `*${text.toUpperCase().replace(/^\*|\*$/g, "")}*`);
      else if (e.kind === "quote") add(4, e, "Dark", `\\pos(540,${onFace(e) ? 520 : 1390})\\fs${fit(text, 104, 940, 0.5)}\\bord5\\1a&H18&\\fad(120,120)`, `“${text.toUpperCase().replace(/^["“]|["”]$/g, "")}”`);
      else if (e.kind === "other") add(3, e, "Say", `\\pos(540,${onFace(e) ? 330 : 560})\\fs${fit(text, 96, 940, 0.55)}\\3c&H2C7A1C&`, text);
      else if (e.kind === "banner") {
        const rows = wrap(text.toUpperCase(), 25);
        const h = rows.length * 92 + 44;
        add(5, e, "Card", "\\pos(0,120)\\1c&HFFFFFF&\\p1", box(1080, h, 0));
        add(6, e, "Dark", `\\pos(540,${120 + h / 2})\\q2\\fs80\\1c&H000000&`, rows.join("\\N"));
      } else if (e.kind === "swarm") {
        const i = events.filter((x) => x.type === "text" && x.kind === "swarm" && x.t < e.t && x.end > e.t).length;
        const rows = wrap(text, 30);
        const [w, h] = [Math.min(920, Math.max(...rows.map((r) => r.length)) * 31 + 70), rows.length * 62 + 40];
        const x = Math.min(1040 - w, [50, 420, 130, 480, 60, 330][i % 6]);
        const y = 400 + (i % 6) * 190;
        add(4, e, "Card", `\\pos(${x + 9},${y + 11})\\1c&H000000&\\1a&H40&\\p1`, box(w, h, 14));
        add(5, e, "Card", `\\pos(${x},${y})\\1c&HFFFFFF&\\p1`, box(w, h, 14));
        rows.forEach((row, k) => add(6, e, "Card", `\\pos(${x + 34},${y + 20 + k * 62})\\q2`, row));
      } else if (e.kind === "card") add(4, e, "Dark", `\\pos(540,930)\\frz2\\bord7\\fs${fit(text, 120, 900, 0.5)}\\fad(120,80)`, text.toUpperCase());
      else if (during(away, e)) add(4, e, "Dark", `\\pos(540,520)\\fs${fit(text, 104, 940, 0.5)}\\fad(500,0)`, text.toUpperCase());
      else add(2, e, "Title", `\\pos(540,330)\\fs${fit(text, 96, 900, 0.5)}\\fad(80,0)`, text.toUpperCase());
    } else if (e.type === "chat") {
      const text = plain(e.text);
      if (!text) return;
      // Counted per group of messages that are up together.
      const y = chatTop + chats.filter((c) => c.t < e.t && c.end > e.t).length * 106;
      add(2, e, "Chat", `\\move(-400,${y},76,${y},0,130)\\fad(0,120)`, `{\\1c&H8A8A8A&\\b0}viewer: {\\1c&H111111&\\b1}${text}`);
    }
  });
  return HEAD.replaceAll("FONT", font) + lines.join("\n") + "\n";
}

// Edited versions of clips (DESIGN.md §3.8): plan the style, render it next to the plain clip, keep the plan editable.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toAss } from "./ass.ts";
import type { ChatLine } from "./audience.ts";
import { HOME, type Clip, type ClipEdit, type Job, type SavedStory, type SubtitleCue, jobDir, readJob, saveJob, withJobLock } from "./jobs.ts";
import { LONG, share, words } from "./moments-check.ts";
import { fetchChat, loudness, probe, ytdlp } from "./pipeline.ts";
import { findFfmpeg, run } from "./proc.ts";
import { readClip } from "./reader.ts";
import { aiReady, readSettings } from "./settings.ts";
import { STYLES, styleById } from "./styles/index.ts";
import { phrasesFrom, phrasesFromCues } from "./styles/text.ts";
import { type EditEvent, EFFECTS, MARKS, type Moment, MOMENTS, SOUND_NAMES, STEP, type StyleContext, TEXTS, VIEWS } from "./styles/types.ts";
import { applyCuts, keptParts, placeFreezes } from "./timeline.ts";
import { findPython } from "./transcribe.ts";
import { cleanCaption, loadWords } from "./words.ts";

/** The user's own pictures, and sounds that replace the built-in ones (whoosh.mp3, boom.wav …). */
export const MEMES = path.join(HOME, "memes");
export const SOUNDS = path.join(HOME, "sounds");

export function listMemes(): string[] {
  fs.mkdirSync(MEMES, { recursive: true });
  fs.mkdirSync(SOUNDS, { recursive: true });
  return fs.readdirSync(MEMES).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort();
}

/** Whether the process that wrote down its number at `since` still runs. After a restart that number means nothing. */
const alive = ({ pid, since }: { pid?: number; since?: string } = {}) => {
  if (!pid || (since && Date.parse(since) < Date.now() - os.uptime() * 1000 - 5000)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** A worker needs a moment to start; an edit that waits longer than this without one waits for nothing. */
const START_GRACE = 30_000;

/** The job as the UI should show it: edits whose process died are failed, so they can be started again. */
export function withDeadEdits(job: Job): Job {
  const working = (c: Clip) => c.edit?.status === "running" && alive(c.edit);
  const active = alive(job.editor) || job.clips.some(working);
  const dead = (c: Clip) =>
    (c.edit?.status === "running" && !working(c)) ||
    (c.edit?.status === "queued" && !active && Date.now() - Date.parse(c.edit.since ?? job.createdAt) > START_GRACE);
  return { ...job, clips: job.clips.map((c) => (dead(c) ? { ...c, edit: { ...c.edit!, status: "error", detail: "The edit was interrupted before it was done. Render it again." } } : c)) };
}

/** Speech as short phrases, with the word list applied: the user's own corrections first, then an agent's, then what Whisper heard. */
export function spokenPhrases(clip: Pick<Clip, "words" | "cues">, say: SubtitleCue[] | undefined, clean: (text: string) => string): SubtitleCue[] {
  const cues = clip.cues ?? say;
  return (cues ? phrasesFromCues(cues) : phrasesFrom(clip.words)).map((p) => ({ ...p, text: clean(p.text) }));
}

/** The word list applied to everything of a moment that ends up on screen. */
export const cleanMoment = (m: Moment, clean: (text: string) => string): Moment =>
  ({ ...m, ...(m.text ? { text: clean(m.text) } : {}), ...(m.lines ? { lines: m.lines.map(clean) } : {}) });

/** Changes one clip's edit on a fresh copy of job.json: the UI may have saved subtitles meanwhile. */
function patch(jobId: string, clipId: string, change: Partial<ClipEdit>): void {
  withJobLock(jobId, () => {
    const job = readJob(jobId);
    const clip = job?.clips.find((c) => c.id === clipId);
    if (!job || !clip?.edit) return;
    Object.assign(clip.edit, change);
    saveJob(job);
  });
}

const ONE_OF: Record<string, [string, readonly string[]]> = {
  camera: ["view", VIEWS],
  text: ["kind", TEXTS],
  effect: ["effect", EFFECTS],
  sound: ["sound", SOUND_NAMES],
  music: ["sound", SOUND_NAMES],
  mark: ["shape", MARKS],
};
/** A plan from the browser, checked: known fields only, times inside the clip. */
export function checkEvents(input: unknown, duration: number, memes: string[]): EditEvent[] {
  if (!Array.isArray(input) || input.length > 500) throw new Error("events must be a list");
  const events = input.map((raw, i): EditEvent => {
    const e = raw as Record<string, unknown>;
    const fail = (why: string) => new Error(`Event ${i + 1}: ${why}`);
    const t = Math.round(Number(e.t) * 100) / 100;
    const end = Math.round((e.type === "freeze" ? Math.min(Number(e.end), t + 5) : Math.min(Number(e.end), duration)) * 100) / 100;
    if (!(t >= 0 && end > t)) throw fail("the end must be after the start, inside the clip");
    const type = String(e.type);
    const span = { t, end };
    if (type === "cut" || type === "quiet" || type === "voice") return { type, ...span };
    if (type === "freeze") {
      if (!["still", "bw", "black", "blur", "rays"].includes(String(e.look))) throw fail("unknown freeze");
      if (e.sound && !(SOUND_NAMES as readonly unknown[]).includes(e.sound)) throw fail("unknown sound");
      return { type, ...span, look: e.look, ...(words(e.text) ? { text: words(e.text) } : {}), ...(e.sound ? { sound: e.sound } : {}) } as EditEvent;
    }
    if (type === "chat" || type === "text") {
      const text = words(e.text, e.kind === "message" ? LONG : undefined);
      if (!text) throw fail("the text is empty");
      if (type === "chat") return { type, ...span, text };
      if (!ONE_OF.text[1].includes(String(e.kind))) throw fail("unknown text kind");
      return { type, ...span, kind: e.kind, text } as EditEvent;
    }
    if (type === "image") {
      if (!memes.includes(String(e.file))) throw fail(`no picture "${e.file}" in the memes folder`);
      return { type, ...span, file: String(e.file) };
    }
    const rule = ONE_OF[type];
    if (!rule || !rule[1].includes(String(e[rule[0]]))) throw fail("unknown kind of event");
    const zoom = Number(e.zoom);
    const spot = type === "mark" || (type === "camera" && e.x != null && e.y != null) ? { x: share(e.x), y: share(e.y) } : {};
    return { type, ...span, [rule[0]]: e[rule[0]], ...(type === "camera" && zoom ? { zoom: Math.min(3, Math.max(0.5, zoom)) } : {}), ...spot } as EditEvent;
  });
  return placeFreezes(events, duration).sort((a, b) => a.t - b.t);
}

const KEPT = 20;

/** Moves the clip's story (and a plan changed by hand) to its earlier stories. Nothing to keep when the rules made it. */
function keepStory(clip: Clip): void {
  const e = clip.edit;
  if (!e || (!e.moments?.length && !e.custom)) return;
  const old: SavedStory = { at: new Date().toISOString(), style: e.style, story: e.story, moments: e.moments, say: e.say, cost: e.cost, ...(e.custom ? { events: e.events } : {}) };
  const same = (s: SavedStory) => JSON.stringify([s.moments, s.say, s.events]) === JSON.stringify([old.moments, old.say, old.events]);
  clip.stories = [old, ...(clip.stories ?? []).filter((s) => !same(s))].slice(0, KEPT);
}

export interface EditRequest {
  /** The user's changed plan; without it the style plans anew from the story. */
  events?: unknown;
  /** What a person or an agent read in the clip. */
  read?: { moments: Moment[]; say?: SubtitleCue[]; story?: string };
  /** Read the clip again instead of using its story. */
  fresh?: boolean;
  /** Bring back an earlier story, by its time. */
  restore?: string;
}

/** Puts a clip in line for a style. A story that gets replaced moves to `clip.stories`. */
export function queueEdit(jobId: string, clipId: string, style: string, request: EditRequest = {}): { clip: Clip; start: boolean } {
  return withJobLock(jobId, () => queue(jobId, clipId, style, request));
}

function queue(jobId: string, clipId: string, style: string, { events, read, fresh, restore }: EditRequest): { clip: Clip; start: boolean } {
  const job = readJob(jobId);
  const clip = job?.clips.find((c) => c.id === clipId);
  if (!job || !clip) throw new Error("clip not found");
  if (job.status === "running" || job.status === "queued") throw new Error("This video is still being processed; edit when it is done.");
  if (!styleById(style)) throw new Error(`Unknown style (use ${STYLES.map((s) => s.id).join(", ")})`);
  const busy = (e?: ClipEdit) => e?.status === "running" && alive(e);
  if (busy(clip.edit)) throw new Error("This clip is being edited; wait until it is done.");
  const back = restore == null ? undefined : clip.stories?.find((s) => s.at === restore);
  if (restore != null && !back) throw new Error("That earlier story is gone.");
  const own = events ?? back?.events;
  const plan = own == null ? [] : checkEvents(own, clip.end - clip.start, listMemes());
  // A new plan replaces changes made by hand; another story replaces the story.
  if (fresh || read || back || (own == null && clip.edit?.custom)) keepStory(clip);
  if (back) clip.stories = clip.stories!.filter((s) => s.at !== back.at);
  const none = { moments: undefined, say: undefined, story: undefined, cost: undefined };
  const told = back ? { ...none, moments: back.moments, say: back.say, story: back.story, cost: back.cost } : read ? { ...none, ...read } : fresh ? none : {};
  clip.edit = { ...clip.edit, ...told, style, status: "queued", detail: undefined, note: undefined, events: plan, custom: own != null, pid: undefined, since: new Date().toISOString() };
  saveJob(job);
  return { clip, start: !alive(job.editor) && !job.clips.some((c) => busy(c.edit)) };
}

export function removeEdit(jobId: string, clipId: string): Clip {
  return withJobLock(jobId, () => remove(jobId, clipId));
}

function remove(jobId: string, clipId: string): Clip {
  const job = readJob(jobId);
  const clip = job?.clips.find((c) => c.id === clipId);
  if (!job || !clip) throw new Error("clip not found");
  if (clip.edit?.status === "running" && alive(clip.edit)) throw new Error("This clip is being edited; wait until it is done.");
  for (const f of [clip.edit?.video, clip.edit?.poster]) if (f) fs.rmSync(path.join(jobDir(jobId), f), { force: true, maxRetries: 5 });
  keepStory(clip);
  delete clip.edit;
  saveJob(job);
  return clip;
}

/** Renders every queued edit of a job, one after the other. */
export async function runEdits(jobId: string): Promise<boolean> {
  let ok = true;
  const since = new Date().toISOString();
  // Taking the next edit and signing off happen under the lock: an edit queued meanwhile is either seen here or starts its own worker.
  const next = () => withJobLock(jobId, () => {
    const job = readJob(jobId);
    const clip = job?.clips.find((c) => c.edit?.status === "queued");
    if (!job) return undefined;
    if (clip) {
      Object.assign(clip.edit!, { status: "running", detail: "starting", pid: process.pid, since: new Date().toISOString() });
      job.editor = { pid: process.pid, since };
    } else if (job.editor?.pid === process.pid) delete job.editor;
    else return undefined;
    saveJob(job);
    return clip && { job, clip };
  });
  for (;;) {
    const taken = next();
    if (!taken) return ok;
    const { job, clip } = taken;
    try {
      await renderEdit(job, clip, (detail) => patch(jobId, clip.id, { detail }));
    } catch (e) {
      ok = false;
      patch(jobId, clip.id, { status: "error", detail: (e as Error).message.slice(0, 400), pid: undefined });
    }
  }
}

/** ffmpeg input arguments for exactly this clip in full quality. */
async function clipSource(job: Job, clip: Clip, dir: string, detail: (d: string) => void): Promise<string[]> {
  const whole = job.input.kind === "file" ? job.input.value : path.join(jobDir(job.id), "source", "full.mp4");
  if (fs.existsSync(whole)) return ["-ss", String(clip.start), "-to", String(clip.end), "-i", whole];
  const find = () => fs.readdirSync(dir).find((f) => /^source\.\w+$/.test(f) && !f.endsWith(".part"));
  // Clips from before the edit styles did not keep theirs.
  if (!find()) await ytdlp(job.input.value, ["-f", "bv*[height<=1080]+ba/b", "--merge-output-format", "mp4",
    "--download-sections", `*${clip.start.toFixed(2)}-${clip.end.toFixed(2)}`], path.join(dir, "source"), "downloading", detail);
  return ["-i", path.join(dir, find()!)];
}

/** Loudness per STEP, 0–1, from the job's 16 kHz mono WAV. */
function energyOf(wav: string, start: number, end: number): number[] {
  if (!fs.existsSync(wav)) return [];
  const n = Math.round(16000 * STEP);
  const buf = Buffer.alloc(Math.round((end - start) / STEP) * n * 2);
  const f = fs.openSync(wav, "r");
  const read = fs.readSync(f, buf, 0, buf.length, 78 + Math.round(start * 16000) * 2);
  fs.closeSync(f);
  const out: number[] = [];
  for (let i = 0; i + n * 2 <= read; i += n * 2) {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += buf.readInt16LE(i + k * 2) ** 2;
    out.push(Math.sqrt(sum / n));
  }
  const top = Math.max(...out, 1);
  return out.map((v) => v / top);
}

/** A cartoon font when this computer has one; Comic Sans comes with Windows and macOS. */
function captionFont(): string {
  const folders = [path.join(process.env.WINDIR ?? "C:\\Windows", "Fonts"), path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "Windows", "Fonts")];
  const files = folders.flatMap((f) => (fs.existsSync(f) ? fs.readdirSync(f) : [])).map((f) => f.toLowerCase());
  return files.includes("komikahb.ttf") ? "Komika Hand" : "Comic Sans MS";
}

/** Everything a person or an agent needs to say what happens in a clip. */
export function brief(jobId: string, clipId: string): object {
  const job = readJob(jobId);
  const clip = job?.clips.find((c) => c.id === clipId);
  if (!job || !clip) throw new Error("clip not found");
  const file = path.join(jobDir(jobId), ".clipper", "chat-lines.json");
  const chat: ChatLine[] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const at = (n: number) => Math.round(n * 10) / 10;
  return {
    seconds: at(clip.end - clip.start),
    peak: at(clip.peak - clip.start),
    video: path.join(jobDir(jobId), clip.video),
    speech: (clip.cues ? phrasesFromCues(clip.cues) : phrasesFrom(clip.words)).map((p) => `${at(p.start)} ${p.text}`),
    chat: chat.filter((l) => l.t >= clip.start - 5 && l.t <= clip.end + 12).map((l) => `${at(l.t - clip.start)} ${l.text}`),
    kinds: MOMENTS,
    answer: { say: [{ start: 0, end: 1, text: "corrected speech, optional" }], moments: [{ kind: "notice", t: 0, end: 1, text: "optional", lines: ["optional"], x: 0.5, y: 0.5, mark: MARKS.join("|"), sound: SOUND_NAMES.join("|") }] },
  };
}

async function renderEdit(job: Job, clip: Clip, detail: (d: string) => void): Promise<void> {
  const python = await findPython("cv2");
  if (!python) throw new Error('Edit styles need Python with OpenCV: pip install numpy "opencv-python-headless<5"');
  const ffmpeg = await findFfmpeg("ass");
  if (!ffmpeg) throw new Error("Edit styles need an ffmpeg that can draw text (with libass). With Homebrew: brew install ffmpeg-full");
  const dir = path.join(jobDir(job.id), "clips", clip.id);
  const work = path.join(jobDir(job.id), ".clipper");
  const tmp = path.join(work, `edit-${clip.id}`);
  fs.mkdirSync(tmp, { recursive: true });
  const memes = listMemes();
  const style = styleById(clip.edit!.style)!;
  const duration = clip.end - clip.start;

  const input = await clipSource(job, clip, dir, detail);
  const size = await probe(input[input.length - 1]);
  if (!size.width || !size.height) throw new Error("the clip has no picture");
  // 1080p is plenty for a 1080-wide result and keeps 4K recordings fast.
  const file = path.join(tmp, "job.json");
  const base = { ffmpeg, input, width: size.width, height: size.height, dir: tmp, faces: path.join(tmp, "faces.json"), head: path.join(tmp, "head.json"), track: path.join(tmp, "track.json"), mix: path.join(tmp, "mix.wav"), sounds: SOUNDS, memes: MEMES };
  const python_ = async (mode: string, extra: object = {}, onLine?: (l: string) => void) => {
    fs.writeFileSync(file, JSON.stringify({ ...base, ...extra }));
    await run(python, [path.join(process.cwd(), "core", "editor.py"), mode, file], { onLine });
  };

  detail("finding the face");
  await python_("faces");
  let events = clip.edit!.events;
  if (!clip.edit!.custom) {
    const seconds = Math.ceil(job.source?.duration ?? 0);
    const lines = path.join(work, "chat-lines.json");
    if (job.source?.platform?.toLowerCase().startsWith("youtube") && !fs.existsSync(lines)) {
      detail("reading the live chat");
      await fetchChat(job.input.value, seconds, work);
    }
    const chat: ChatLine[] = fs.existsSync(lines) ? JSON.parse(fs.readFileSync(lines, "utf8")) : [];
    const list = loadWords();
    const clean = (text: string) => cleanCaption(text, list);
    const ctx: StyleContext = {
      duration,
      phrases: spokenPhrases(clip, clip.edit!.say, clean),
      energy: energyOf(path.join(work, "audio.wav"), clip.start, clip.end),
      peak: clip.peak - clip.start,
      face: JSON.parse(fs.readFileSync(base.faces, "utf8")).length > 0,
      chat: chat.filter((l) => l.t >= clip.start - 20 && l.t <= clip.end + 15).map((l) => ({ t: l.t - clip.start, text: clean(l.text) })),
    };
    let known: Partial<ClipEdit> = { moments: clip.edit!.moments };
    if (!known.moments && readSettings().ai) {
      try {
        if (!aiReady()) throw new Error("no Anthropic API key here");
        detail("Claude is watching the clip");
        const { moments, story, cost, say } = await readClip(ctx, input, { width: size.width, height: size.height }, tmp);
        // Speech the user corrected by hand is right already.
        known = { moments, story, cost, ...(say && !clip.cues ? { say } : {}) };
        if (known.say) ctx.phrases = spokenPhrases(clip, known.say, clean);
        console.log(`clip ${clip.id}: read by Claude, about $${cost}`);
      } catch (e) {
        known = { note: `Claude could not read this clip (${(e as Error).message.slice(0, 160)}), so only the obvious moments were used.` };
      }
    }
    events = placeFreezes(style.plan({ ...ctx, moments: known.moments?.map((m) => cleanMoment(m, clean)) }), duration);
    patch(job.id, clip.id, { events, ...known });
  }

  const keep = keptParts(events, duration);
  if (!keep.length) throw new Error("the cuts leave nothing over");
  const placed = applyCuts(events, keep);
  detail("sound");
  if (placed.some((e) => e.type === "text")) await python_("track", { keep, events: placed });
  await python_("audio", { keep, events: placed });
  const m = await loudness(["-i", base.mix]);
  fs.writeFileSync(path.join(tmp, "text.ass"), toAss(placed, fs.existsSync(base.track) ? JSON.parse(fs.readFileSync(base.track, "utf8")) : {}, captionFont()));
  const rel = path.posix.join("clips", clip.id);
  const out = path.join(tmp, "out.mp4");
  await python_("video", {
    keep,
    events: placed,
    encode: ["-i", "mix.wav", "-vf", "ass=text.ass,format=yuv420p", "-map", "0:v", "-map", "1:a",
      "-af", `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-threads", "4", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", "out.mp4"],
  }, (l) => {
    const f = /^frame (\d+)\/(\d+)$/.exec(l);
    if (f) detail(`rendering ${Math.round((Number(f[1]) / Number(f[2])) * 100)}%`);
  });
  const hit = placed.find((e) => e.type === "effect" && e.effect === "red")?.t ?? 1;
  await run("ffmpeg", ["-v", "error", "-y", "-ss", (hit + 1).toFixed(2), "-i", out, "-frames:v", "1", "-vf", "scale=360:-2", path.join(tmp, "poster.jpg")]);
  // A new name each time: browsers cache, and on Windows the old file may still be playing.
  const at = new Date().toISOString();
  const name = `${style.id}-${at.slice(11, 19).replace(/:/g, "")}`;
  fs.renameSync(out, path.join(dir, `${name}.mp4`));
  if (fs.existsSync(path.join(tmp, "poster.jpg"))) fs.renameSync(path.join(tmp, "poster.jpg"), path.join(dir, `${name}.jpg`));
  const old = [clip.edit!.video, clip.edit!.poster];
  patch(job.id, clip.id, { status: "done", detail: undefined, pid: undefined, at, video: `${rel}/${name}.mp4`, poster: `${rel}/${name}.jpg` });
  for (const f of old) {
    try {
      if (f) fs.rmSync(path.join(jobDir(job.id), f), { force: true, maxRetries: 3 });
    } catch {
      // Still open in a player; only disk space.
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}

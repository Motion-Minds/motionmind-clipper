// Job store: one folder per imported video under $CLIPPER_HOME/jobs/<id>/, state in job.json.
// Written by the worker (core/cli.ts run), read by the UI.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EditEvent, Moment } from "./styles/types.ts";

export const HOME = path.resolve(process.env.CLIPPER_HOME ?? path.join(os.homedir(), "MotionMindClipper"));
export const JOBS = path.join(HOME, "jobs");
export const jobDir = (id: string) => path.join(JOBS, id);

/**
 * Shared yt-dlp arguments.
 * - JS runtime: YouTube's signature / n challenges need one, and yt-dlp only enables Deno by default. This Node is
 *   always there, so it is passed explicitly; without it many formats (or the whole video) are missing.
 * - Cookies for age-restricted / members-only / bot-checked links: `$CLIPPER_COOKIES`, else
 *   `$CLIPPER_HOME/cookies.txt` (Netscape format). Checked per call, so dropping the file in needs no restart.
 */
export function ytdlpArgs(): string[] {
  const args = ["--js-runtimes", `node:${process.execPath}`];
  const file = process.env.CLIPPER_COOKIES ?? path.join(HOME, "cookies.txt");
  return fs.existsSync(file) ? [...args, "--cookies", file] : args;
}

/** A story a clip was edited from before. Kept when a new one replaces it, so nobody's reading of a clip gets lost. */
export interface SavedStory {
  at: string;
  style: string;
  story?: string;
  moments?: Moment[];
  say?: SubtitleCue[];
  cost?: number;
  /** The plan, when the user had changed it by hand. */
  events?: EditEvent[];
}

export interface ClipEdit {
  /** What happens in the clip, when a person or an agent said so (`cli.ts moments`); else the style reads it from the speech. */
  moments?: Moment[];
  /** What the clip is about, when Claude read it. */
  story?: string;
  /** Estimated dollars for that reading. */
  cost?: number;
  /** Something the user should know about this edit. */
  note?: string;
  /** Corrected speech that came with the moments. */
  say?: SubtitleCue[];
  /** Style id (core/styles). */
  style: string;
  status: JobStatus;
  detail?: string;
  /** The plan; clip-relative times. */
  events: EditEvent[];
  /** Set when the user changed the plan. */
  custom?: boolean;
  /** Finished video, relative to the job folder; kept while a newer version renders. */
  video?: string;
  poster?: string;
  /** When `video` was rendered. */
  at?: string;
  /** Process that renders it, to notice one that died. */
  pid?: number;
  /** When it was queued, or when rendering started. */
  since?: string;
}

export type StepId = "download" | "analyze" | "transcribe" | "select" | "render";
export type StepStatus = "pending" | "running" | "done" | "skipped" | "error";
export type JobStatus = "queued" | "running" | "done" | "error";

export interface Step {
  id: StepId;
  label: string;
  status: StepStatus;
  detail?: string;
  startedAt?: string;
  endedAt?: string;
}

/** One transcribed word. Times are seconds (source time in words.json, clip time in Clip.words). */
export interface Word {
  start: number;
  end: number;
  word: string;
  /** Whisper's word probability, 0–1. */
  p: number;
}

export interface Clip {
  /** Earlier stories, newest first. */
  stories?: SavedStory[];
  /** "01", "02", … in source order; also the folder name under clips/. */
  id: string;
  /** Source seconds. */
  start: number;
  end: number;
  peak: number;
  score: number;
  /** Why this moment was picked, e.g. "voice +2.9σ", "words: mati, waduh". */
  reasons: string[];
  keywords: string[];
  /** Paths relative to the job folder. */
  video: string;
  poster: string;
  srt: string;
  txt: string;
  /** Raw Whisper words inside the clip, clip-relative times. Never changed by edits. */
  words: Word[];
  /** Subtitles as edited by the user (clip-relative); when set, the .srt and .txt are written from these. */
  cues?: SubtitleCue[];
  /** Edited version in a style, next to the plain `video`. */
  edit?: ClipEdit;
  /** The time range this clip was picked from (absent for clips picked anywhere). */
  range?: TimeRange;
}

/** One subtitle line, clip-relative seconds. */
export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

/** A part of the source to take clips from, e.g. a boss fight. Seconds. */
export interface TimeRange {
  start: number;
  end: number;
  /** Clips to take from this range. */
  count: number;
}

export interface SourceInfo {
  title: string;
  duration: number;
  uploader?: string;
  platform?: string;
  thumbnail?: string;
  url?: string;
  width?: number;
  height?: number;
}

export interface Job {
  id: string;
  createdAt: string;
  updatedAt: string;
  input: { kind: "url" | "file"; value: string };
  /** Clips to pick anywhere in the video (0 when only ranges are wanted). */
  count: number;
  /** Clips from specific parts, picked first; the `count` free clips never overlap them. */
  ranges: TimeRange[];
  status: JobStatus;
  steps: Step[];
  error?: string;
  source?: SourceInfo;
  clips: Clip[];
  /** The process working through the queued edits. */
  editor?: { pid: number; since: string };
}

const STEPS: [StepId, string][] = [
  ["download", "Download"],
  ["analyze", "Find peaks"],
  ["transcribe", "Transcribe"],
  ["select", "Pick clips"],
  ["render", "Cut & render"],
];

export function createJob(input: Job["input"], count: number, ranges: TimeRange[] = []): Job {
  const now = new Date();
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const id = `${stamp}-${crypto.randomBytes(2).toString("hex")}`;
  const job: Job = {
    id,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    input,
    count,
    ranges,
    status: "queued",
    steps: STEPS.map(([id, label]) => ({ id, label, status: "pending" })),
    clips: [],
  };
  fs.mkdirSync(jobDir(id), { recursive: true });
  saveJob(job);
  return job;
}

export function saveJob(job: Job): void {
  job.updatedAt = new Date().toISOString();
  const file = path.join(jobDir(job.id), "job.json");
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(job, null, 2));
  replaceFile(tmp, file);
}

const LOCK_STALE = 5000;

/**
 * Runs `change` (read job.json, change it, save it) while no other process does the same: the edits worker reports its
 * progress in the file the UI saves subtitles to. Keep it short, since the others wait. Do not nest.
 */
export function withJobLock<T>(id: string, change: () => T): T {
  // No such job: `change` says so itself.
  if (!readJob(id)) return change();
  const lock = path.join(jobDir(id), "job.lock");
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (e) {
      // Windows reports a lock that is just being deleted as EPERM/EACCES/EBUSY.
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (code !== "EEXIST" && !(process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(code))) throw e;
      // Left behind by a process that died while it held the lock.
      const since = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      if (since != null && Date.now() - since > LOCK_STALE) fs.rmSync(lock, { force: true });
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return change();
  } finally {
    // `recursive` only because maxRetries (Windows file locks) is ignored without it.
    fs.rmSync(lock, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Windows: antivirus and indexers briefly lock fresh files, so replacing one can fail with EPERM/EACCES/EBUSY. */
function replaceFile(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (process.platform !== "win32" || attempt >= 15 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(250, 10 * 2 ** attempt));
    }
  }
}

/**
 * Stored name for an uploaded file, valid on every OS: no path or special characters, no Windows device name
 * (CON, NUL, COM1 …) or trailing dot/space, and short enough for tools without Windows long-path support.
 */
export function uploadName(raw: string): string {
  const clean = path.posix.basename(raw.replace(/\\/g, "/")).replace(/[^\w.\- ]+/g, "_").replace(/[. ]+$/, "");
  const ext = path.extname(clean);
  let name = clean.slice(0, clean.length - ext.length).slice(0, 80) + ext.slice(0, 10);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name.split(".")[0].trim())) name = `_${name}`;
  return name || "video.mp4";
}

export function readJob(id: string): Job | null {
  if (!/^[\w-]+$/.test(id)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(jobDir(id), "job.json"), "utf8")) as Job;
  } catch {
    return null;
  }
}

/** Newest first. */
export function listJobs(): Job[] {
  if (!fs.existsSync(JOBS)) return [];
  return fs
    .readdirSync(JOBS)
    .map(readJob)
    .filter((j): j is Job => j !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Title for lists: source title once known, else the link or file name. */
export function jobTitle(job: Job): string {
  return job.source?.title ?? (job.input.kind === "file" ? path.basename(job.input.value) : job.input.value);
}

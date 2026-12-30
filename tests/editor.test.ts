// The edit renderer on synthetic footage: needs an ffmpeg with libass and a Python with OpenCV; skipped without them, but never in CI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "clipper edit Ñ-"));
process.env.CLIPPER_HOME = home;
const { createJob, jobDir, readJob, saveJob } = await import("../core/jobs.ts");
const { listMemes, MEMES, queueEdit, removeEdit, runEdits } = await import("../core/edit.ts");
const { findPython } = await import("../core/transcribe.ts");
const { findFfmpeg } = await import("../core/proc.ts");
const python = await findPython("cv2");
const drawsText = await findFfmpeg("ass");
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);

after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));

test("a changed plan renders: cut, picture, text, effects, sound", { skip: process.env.CI ? false : !python ? "no Python with OpenCV" : !drawsText ? "no ffmpeg with libass" : false }, async () => {
  const file = path.join(home, "rekaman.mp4");
  ffmpeg("-f", "lavfi", "-i", "color=c=navy:s=640x360:r=30:d=6", "-f", "lavfi", "-i", "sine=f=220:d=6", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", file);
  listMemes();
  ffmpeg("-f", "lavfi", "-i", "color=c=lime:s=200x200:d=1", "-frames:v", "1", path.join(MEMES, "kucing kaget.png"));
  const job = createJob({ kind: "file", value: file }, 1);
  const rel = "clips/01";
  fs.mkdirSync(path.join(jobDir(job.id), rel), { recursive: true });
  fs.writeFileSync(path.join(jobDir(job.id), rel, "video.mp4"), "plain");
  job.status = "done";
  job.clips = [{ id: "01", start: 1, end: 5, peak: 3, score: 1, reasons: [], keywords: [], video: `${rel}/video.mp4`, poster: "", srt: "", txt: "", words: [] }];
  saveJob(job);

  queueEdit(job.id, "01", "meme", { events: [
    { type: "cut", t: 0, end: 1 },
    { type: "camera", view: "wide", t: 0, end: 2 },
    { type: "camera", view: "face", t: 2, end: 4 }, // no face in a plain colour: falls back to the game close-up
    { type: "image", file: "kucing kaget.png", t: 2, end: 3 },
    { type: "text", kind: "title", text: "POV: tes", t: 1, end: 2 },
    { type: "effect", effect: "shake", t: 3.2, end: 3.6 },
    { type: "effect", effect: "rage", t: 1, end: 1.6 },
    { type: "effect", effect: "old", t: 1.6, end: 2 },
    { type: "effect", effect: "blur", t: 3.5, end: 4 },
    { type: "camera", view: "split", t: 3.6, end: 4 },
    { type: "sound", sound: "boom", t: 3.2, end: 4 },
  ] });
  assert.equal(await runEdits(job.id), true, readJob(job.id)!.clips[0].edit?.detail ?? "");

  const clip = readJob(job.id)!.clips[0];
  const out = path.join(jobDir(job.id), clip.edit!.video!);
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", out], { encoding: "utf8" }));
  assert.deepEqual([info.streams[0].width, info.streams[0].height], [1080, 1920]);
  assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.15, `length ${info.format.duration}`);
  assert.ok(info.streams.some((s: { codec_type: string }) => s.codec_type === "audio"));
  // 1.5 s in the output is 2.5 s in the clip: the green picture is in the middle.
  const [r, g, b] = execFileSync("ffmpeg", ["-v", "error", "-ss", "1.5", "-i", out, "-frames:v", "1", "-vf", "crop=8:8:536:930,scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  assert.ok(g > 200 && r < 60 && b < 60, `middle is ${r},${g},${b}`);
  assert.equal(fs.readFileSync(path.join(jobDir(job.id), clip.video), "utf8"), "plain");

  assert.equal(removeEdit(job.id, "01").edit, undefined);
  assert.ok(!fs.existsSync(out));
});

test("a story survives rendering again, a new story, own changes and removing the edit", () => {
  const job = createJob({ kind: "file", value: path.join(home, "x.mp4") }, 1);
  job.status = "done";
  job.clips = [{ id: "01", start: 0, end: 10, peak: 3, score: 1, reasons: [], keywords: [], video: "", poster: "", srt: "", txt: "", words: [] }];
  saveJob(job);
  const clip = () => readJob(job.id)!.clips[0];
  const queue = (request?: Parameters<typeof queueEdit>[3]) => queueEdit(job.id, "01", "meme", request);
  const moments = [{ kind: "freeze" as const, t: 2, end: 3, text: "Cuma kursi :", why: "rasa aman palsu" }];

  queue({ read: { moments, story: "Kursi" } });
  queue();
  assert.deepEqual([clip().edit!.story, clip().edit!.moments, clip().stories], ["Kursi", moments, undefined]);

  queue({ events: [{ type: "text", kind: "title", text: "POV", t: 1, end: 2 }] });
  assert.equal(clip().edit!.story, "Kursi");
  queue({ fresh: true });
  assert.deepEqual([clip().edit!.moments, clip().edit!.story, clip().stories!.length], [undefined, undefined, 1]);

  queue({ restore: clip().stories![0].at });
  assert.deepEqual([clip().edit!.story, clip().edit!.moments, clip().edit!.custom, clip().edit!.events.length], ["Kursi", moments, true, 1]);
  assert.equal(clip().stories!.length, 0);

  removeEdit(job.id, "01");
  assert.deepEqual([clip().edit, clip().stories![0].story], [undefined, "Kursi"]);
  assert.throws(() => queue({ restore: "never" }), /earlier story/);
});

// The edit queue when its worker dies, and whose words end up on screen. No video tools needed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { Clip, ClipEdit, Job } from "../core/jobs.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "clipper queue-"));
process.env.CLIPPER_HOME = home;
const { cleanMoment, queueEdit, removeEdit, runEdits, spokenPhrases, withDeadEdits } = await import("../core/edit.ts");
const { createJob, readJob, saveJob } = await import("../core/jobs.ts");
const { cleanCaption } = await import("../core/words.ts");
after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const dead = spawnSync(process.execPath, ["-e", ""]).pid;
const clip = (id: string, edit?: Partial<ClipEdit>): Clip =>
  ({ id, start: 0, end: 10, peak: 3, score: 1, reasons: [], keywords: [], video: "", poster: "", srt: "", txt: "", words: [], ...(edit ? { edit: { style: "meme", status: "queued", events: [], ...edit } } : {}) });
function job(clips: Clip[], editor?: Job["editor"]): Job {
  const j = createJob({ kind: "file", value: path.join(home, "missing.mp4") }, 1);
  Object.assign(j, { status: "done", clips, editor });
  saveJob(j);
  return j;
}
const shown = (j: Job) => withDeadEdits(j).clips.map((c) => c.edit?.status);

test("edits of a worker that died are shown as failed and can be started again", () => {
  const j = job([clip("01", { status: "running", pid: dead, since: ago(60) }), clip("02", { since: ago(60) }), clip("03")], { pid: dead, since: ago(60) });
  assert.deepEqual(shown(j), ["error", "error", undefined]);
  assert.equal(readJob(j.id)!.clips[0].edit!.status, "running", "only the view changes");
  assert.equal(queueEdit(j.id, "01", "meme").start, true);
  assert.equal(removeEdit(j.id, "02").edit, undefined);
});

test("edits that are being worked on, or were just queued, stay as they are", () => {
  const me = { pid: process.pid, since: ago(1) };
  assert.deepEqual(shown(job([clip("01", { status: "running", ...me }), clip("02", { since: ago(600) })])), ["running", "queued"]);
  assert.deepEqual(shown(job([clip("01", { status: "done" }), clip("02", { since: ago(600) })], me)), ["done", "queued"], "between two clips");
  assert.deepEqual(shown(job([clip("01", { since: ago(1) })])), ["queued"], "its worker is still starting");
  assert.equal(queueEdit(job([clip("01")], me).id, "01", "meme").start, false, "one worker is enough");
});

test("a process number from before the computer restarted does not count", () => {
  assert.deepEqual(shown(job([clip("01", { status: "running", pid: process.pid, since: ago(os.uptime() + 3600) })])), ["error"]);
});

test("a worker takes every queued edit and signs off", async () => {
  const j = job([clip("01", {}), clip("02", {})]);
  const before = process.env.CLIPPER_PYTHON;
  process.env.CLIPPER_PYTHON = "none"; // Rendering fails at once.
  try {
    assert.equal(await runEdits(j.id), false);
  } finally {
    if (before == null) delete process.env.CLIPPER_PYTHON;
    else process.env.CLIPPER_PYTHON = before;
  }
  const after = readJob(j.id)!;
  assert.deepEqual([after.clips.map((c) => c.edit!.status), after.editor], [["error", "error"], undefined]);
});

test("the user's subtitles win over corrections, and everything on screen is masked", () => {
  const list = { seru: [], nama: [], koreksi: [], sensor: ["anjing"] };
  const clean = (text: string) => cleanCaption(text, list);
  const say = [{ start: 1, end: 2, text: "anjing kaget" }];
  const text = (c: Pick<Clip, "words" | "cues">, s?: typeof say) => spokenPhrases(c, s, clean).map((p) => p.text).join(" ");
  const words = [{ start: 1, end: 2, word: "aning", p: 0.9 }];
  assert.equal(text({ words }), "aning");
  assert.equal(text({ words }, say), "anj*ng kaget");
  assert.equal(text({ words, cues: [{ start: 1, end: 2, text: "punya saya" }] }, say), "punya saya");
  const m = cleanMoment({ kind: "chat", t: 1, end: 2, text: "anjing", lines: ["anjing", "kaget"] }, clean);
  assert.deepEqual([m.text, m.lines], ["anj*ng", ["anj*ng", "kaget"]]);
});

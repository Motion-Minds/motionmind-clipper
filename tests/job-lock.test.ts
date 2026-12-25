// Several processes change one job.json: nothing they write may get lost.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "clipper lock Ñ-"));
process.env.CLIPPER_HOME = home;
const { createJob, jobDir, readJob, saveJob, withJobLock } = await import("../core/jobs.ts");
const { saveSubtitles } = await import("../core/subtitles.ts");
after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));

function finishedJob() {
  const job = createJob({ kind: "file", value: path.join(home, "x.mp4") }, 1);
  fs.mkdirSync(path.join(jobDir(job.id), "clips", "01"), { recursive: true });
  job.status = "done";
  job.clips = [{ id: "01", start: 0, end: 20, peak: 5, score: 1, reasons: [], keywords: [], video: "clips/01/video.mp4", poster: "", srt: "clips/01/captions.srt", txt: "clips/01/transcript.txt", words: [] }];
  saveJob(job);
  return job.id;
}

test("subtitles saved while another process reports progress are kept, and so is the progress", { timeout: 60_000 }, async () => {
  const id = finishedJob();
  const jobs = pathToFileURL(path.resolve(import.meta.dirname, "../core/jobs.ts")).href;
  const worker = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", `
    const { readJob, saveJob, withJobLock } = await import(${JSON.stringify(jobs)});
    console.log("ready");
    for (let i = 0; i < 300; i++) {
      withJobLock(${JSON.stringify(id)}, () => { const job = readJob(${JSON.stringify(id)}); job.count++; saveJob(job); });
      await new Promise((r) => setTimeout(r, 2));
    }`], { env: { ...process.env, CLIPPER_HOME: home }, stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(worker, "close");
  await once(worker.stdout, "data");
  let lost = 0;
  let saved = 0;
  while (worker.exitCode === null) {
    const text = `line ${saved++}`;
    saveSubtitles(id, "01", [{ start: 0, end: 1, text }]);
    await new Promise((r) => setTimeout(r, 5));
    if (readJob(id)?.clips[0].cues?.[0].text !== text) lost++;
  }
  const [code] = await closed;
  assert.equal(code, 0);
  assert.ok(saved > 20, `only ${saved} saves overlapped`);
  assert.equal(lost, 0, `${lost} of ${saved} subtitle edits lost`);
  assert.equal(readJob(id)!.count, 301);
  assert.ok(!fs.existsSync(path.join(jobDir(id), "job.lock")));
});

test("a lock left by a process that died does not block for good, and errors release it", () => {
  const id = finishedJob();
  const lock = path.join(jobDir(id), "job.lock");
  fs.writeFileSync(lock, "");
  fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  assert.equal(withJobLock(id, () => "in"), "in");
  assert.throws(() => withJobLock(id, () => { throw new Error("no"); }), /no/);
  assert.ok(!fs.existsSync(lock));
  assert.throws(() => saveSubtitles("../x", "01", null), /job not found/);
});

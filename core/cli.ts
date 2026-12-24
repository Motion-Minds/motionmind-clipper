// mmclip CLI (prototype):
//   node core/cli.ts new <youtube/tiktok link | video file> [--count 5] [--range 1:00:30-1:11:00x3]…
//   node core/cli.ts run <job-id>                                          (re)run a job; the UI starts this as a worker
//   node core/cli.ts clips <job-id> "1:01:36-1:02:12|why" …               replace a job's clips with exact windows (agent picks)
//   node core/cli.ts style <job-id> <clip|all> <style>                       edit clips in a style
//   node core/cli.ts brief <job-id> <clip>                                   what an agent needs to read a clip
//   node core/cli.ts moments <job-id> <clip> <style> <file.json>             edit a clip from what an agent read in it
//   node core/cli.ts edits <job-id>                                          render waiting edits; the UI starts this as a worker
import path from "node:path";
import fs from "node:fs";
import { brief, queueEdit, runEdits } from "./edit.ts";
import { checkMoments } from "./moments-check.ts";
import { parseClock } from "./format.ts";
import { checkCues } from "./subtitles.ts";
import { createJob, jobDir, readJob } from "./jobs.ts";
import { renderWindows, runJob, type Window } from "./pipeline.ts";
import { parseRangeArg, validateRanges } from "./range.ts";

const [cmd, ...rest] = process.argv.slice(2);

if (cmd === "run" && rest[0]) {
  await runJob(rest[0]);
  const job = readJob(rest[0]);
  console.log(`${job?.status}: ${job?.clips.length ?? 0} clips · ${jobDir(rest[0])}${job?.error ? `\n${job.error}` : ""}`);
  process.exit(job?.status === "done" ? 0 : 1);
} else if (cmd === "new" && rest[0]) {
  const value = rest[0];
  const i = rest.indexOf("--count");
  const count = i >= 0 ? Math.max(0, Math.round(Number(rest[i + 1])) || 0) : 5;
  const isUrl = /^https?:\/\//i.test(value);
  const ranges = validateRanges(rest.flatMap((a, k) => (rest[k - 1] === "--range" ? [parseRangeArg(a)] : [])));
  const job = createJob({ kind: isUrl ? "url" : "file", value: isUrl ? value : path.resolve(value) }, count, ranges);
  console.log(`job ${job.id}`);
  await runJob(job.id);
  const done = readJob(job.id);
  console.log(`${done?.status}: ${done?.clips.length ?? 0} clips · ${jobDir(job.id)}${done?.error ? `\n${done.error}` : ""}`);
  process.exit(done?.status === "done" ? 0 : 1);
} else if (cmd === "clips" && rest.length >= 2) {
  const windows: Window[] = rest.slice(1).map((arg) => {
    const [span, note] = arg.split("|");
    const [a, b] = span.split("-").map((x) => parseClock(x));
    if (a == null || b == null || b <= a) throw new Error(`bad window "${arg}" (use H:MM:SS-H:MM:SS|note)`);
    return { start: a, end: b, note: note?.trim() || undefined };
  });
  await renderWindows(rest[0], windows);
  const job = readJob(rest[0]);
  console.log(`${job?.status}: ${job?.clips.length ?? 0} clips · ${jobDir(rest[0])}${job?.error ? `\n${job.error}` : ""}`);
  process.exit(job?.status === "done" ? 0 : 1);
} else if (cmd === "edits" && rest[0]) {
  process.exit((await runEdits(rest[0])) ? 0 : 1);
} else if (cmd === "brief" && rest.length === 2) {
  console.log(JSON.stringify(brief(rest[0], rest[1]), null, 1));
} else if (cmd === "moments" && rest.length === 4) {
  const [id, clipId, style, file] = rest;
  const clip = readJob(id)?.clips.find((c) => c.id === clipId);
  if (!clip) throw new Error("no such clip");
  const read = JSON.parse(fs.readFileSync(file, "utf8")) as { story?: unknown; moments: unknown; say?: unknown };
  const story = typeof read.story === "string" ? read.story.trim().slice(0, 200) : "";
  queueEdit(id, clipId, style, { read: { moments: checkMoments(read.moments, clip.end - clip.start), say: read.say == null ? undefined : checkCues(read.say, clip.end - clip.start), ...(story ? { story } : {}) } });
  await runEdits(id);
  const edit = readJob(id)!.clips.find((c) => c.id === clipId)!.edit!;
  console.log(`clip ${clipId}: ${edit.status} ${edit.status === "done" ? path.join(jobDir(id), edit.video!) : (edit.detail ?? "")}`);
  process.exit(edit.status === "done" ? 0 : 1);
} else if (cmd === "style" && rest.length === 3) {
  const [id, which, style] = rest;
  const clips = (readJob(id)?.clips ?? []).filter((c) => which === "all" || c.id === which);
  if (!clips.length) throw new Error("no such clip");
  for (const c of clips) queueEdit(id, c.id, style);
  await runEdits(id);
  const edits = readJob(id)!.clips.filter((c) => clips.some((x) => x.id === c.id)).map((c) => ({ id: c.id, ...c.edit! }));
  for (const e of edits) console.log(`clip ${e.id}: ${e.status} ${e.status === "done" ? path.join(jobDir(id), e.video!) : (e.detail ?? "")}${e.note ? `\n  ${e.note}` : ""}`);
  process.exit(edits.every((e) => e.status === "done") ? 0 : 1);
} else {
  console.log(
    "usage: node core/cli.ts new <link|file> [--count N] [--range H:MM:SS-H:MM:SSxN]…\n" +
      "       node core/cli.ts run <job-id>\n" +
      '       node core/cli.ts clips <job-id> "H:MM:SS-H:MM:SS|note" …\n' +
      "       node core/cli.ts style <job-id> <clip|all> <style>",
  );
  process.exit(cmd ? 1 : 0);
}

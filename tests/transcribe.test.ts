// Transcription bookkeeping with a stand-in speech engine: times, caching, progress. No Whisper needed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { type Engine, dropLoops, findEngine, transcribe } from "../core/transcribe.ts";

const root = process.cwd();
const home = fs.mkdtempSync(path.join(os.tmpdir(), "clipper speech Ñ-"));
const engine: Engine = { kind: "faster-whisper", python: process.execPath };

before(() => {
  // transcribe() runs `<python> core/transcribe.py job.json`; Node plays Python and hears one word per region.
  fs.mkdirSync(path.join(home, "core"));
  fs.writeFileSync(path.join(home, "core", "transcribe.py"), `
    const fs = require("fs");
    const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    fs.appendFileSync("runs.txt", job.regions.length + "\\n");
    job.regions.forEach((r, i) => {
      console.log("region " + (i + 1));
      if (r.start === 666) process.exit(1);
      fs.writeFileSync(r.out, JSON.stringify({ segments: [{ words: [{ word: " kaget", start: 1.5, end: 2, probability: 0.987 }] }] }));
    });
  `);
  process.chdir(home);
});

after(() => {
  process.chdir(root);
  fs.rmSync(home, { recursive: true, force: true });
});

test("words come back in source time, and finished regions are not transcribed again", async () => {
  const seen: string[] = [];
  const first = await transcribe(engine, home, [{ start: 100, end: 170 }], "", () => {});
  assert.deepEqual(first, [{ start: 101.5, end: 102, word: "kaget", p: 0.99 }]);
  const both = await transcribe(engine, home, [{ start: 100, end: 170 }, { start: 30, end: 60 }], "", (d) => seen.push(d));
  assert.deepEqual(both.map((w) => w.start), [31.5, 101.5]);
  assert.ok(seen.includes("region 1/1 (0:30–1:00)"), seen.join(", "));
  await transcribe(engine, home, [{ start: 30, end: 60 }], "", () => {});
  assert.equal(fs.readFileSync(path.join(home, "runs.txt"), "utf8"), "1\n1\n");
});

test("regions done before a crash are kept for the next run", async () => {
  await assert.rejects(transcribe(engine, home, [{ start: 200, end: 230 }, { start: 666, end: 700 }], "", () => {}));
  assert.ok(fs.readdirSync(path.join(home, "whisper")).some((f) => f.startsWith("r200-230")));
});

test("a stuck phrase is cut to four, normal repetition stays", () => {
  const words = (text: string) => text.split(" ").map((word, i) => ({ start: i, end: i + 1, word, p: 1 }));
  const text = (s: string) => dropLoops(words(s)).map((w) => w.word).join(" ");
  assert.equal(text("ada korek, korek, korek, korek nih"), "ada korek, korek, korek, korek nih");
  assert.equal(text("eh gaya, Gaya, gaya, gaya, gaya, gaya, gaya lah"), "eh gaya, Gaya, gaya, gaya, lah");
  assert.equal(text(`${"oke, kita tau, ".repeat(12)}serem cok`), `${"oke, kita tau, ".repeat(4)}serem cok`);
});

test("a Python without faster-whisper is not used", async () => {
  process.env.CLIPPER_PYTHON = path.join(home, "no-such-python");
  try {
    assert.notEqual((await findEngine())?.kind, "faster-whisper");
  } finally {
    delete process.env.CLIPPER_PYTHON;
  }
});

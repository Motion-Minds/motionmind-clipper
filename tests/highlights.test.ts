// Picking highlights: viewer data (most replayed, chat reactions) and how the per-second score uses it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chatPerSecond, replayPerSecond } from "../core/audience.ts";
import { run } from "../core/proc.ts";
import { findPeaks, scoreSignals } from "../core/signals.ts";

const SECONDS = 1200;
const zeros = () => new Array<number>(SECONDS).fill(0);
const at = (t: number, v: number) => zeros().map((_, i) => (Math.abs(i - t) <= 2 ? v : 0));
const quiet = () => ({ seconds: SECONDS, voice: zeros(), game: zeros(), motion: zeros(), speech: zeros().map(() => true), recurring: zeros().map(() => false) });
const best = (sig: ReturnType<typeof scoreSignals>) => findPeaks(sig, 1, 60)[0].t;
const near = (t: number, want: number, tolerance: number) => assert.ok(Math.abs(t - want) <= tolerance, `${t} is not near ${want}`);

const message = (seconds: number, text: string) =>
  JSON.stringify({
    replayChatItemAction: {
      videoOffsetTimeMsec: String(seconds * 1000),
      actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: { message: { runs: [{ text }] } } } } }],
    },
  });

async function chat(lines: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clipper-chat-"));
  const file = path.join(dir, "chat.json");
  fs.writeFileSync(file, lines.join("\n"));
  try {
    return await chatPerSecond(file, SECONDS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a camera turn loses to a loud reaction", () => {
  near(best(scoreSignals({ ...quiet(), motion: at(300, 8), voice: at(700, 2) })), 700, 3);
});

test("chat reactions point at the moment before them", async () => {
  const lines = [...Array.from({ length: 60 }, (_, i) => message(i * 20 + 1, "halo bang")), ...Array.from({ length: 40 }, (_, i) => message(610 + (i % 10), "wkwkwk"))];
  near(best(scoreSignals(quiet(), { chat: await chat(lines) })), 600, 8);
});

test("only reactions count, and waiting-room or broken lines are skipped", async () => {
  const lines = ["not json", "{}", message(0, "wkwkwk"), message(5, "tolol"), ...Array.from({ length: 30 }, () => message(50, "KAGET"))];
  const counts = await chat(lines);
  assert.equal(counts?.[50], 30);
  assert.equal(counts?.reduce((a, b) => a + b), 30);
  assert.equal(await chat([message(50, "wkwkwk")]), undefined, "a handful of reactions says nothing");
});

test("the most replayed part wins, except the opening everybody plays", () => {
  const heatmap = Array.from({ length: 100 }, (_, i) => ({ start_time: i * 12, end_time: (i + 1) * 12, value: i === 0 ? 1 : i === 50 ? 0.9 : 0.1 }));
  const replay = replayPerSecond(heatmap, SECONDS);
  near(best(scoreSignals({ ...quiet(), voice: at(200, 2) }, { replay })), 606, 7);
  assert.equal(replayPerSecond(null, SECONDS), undefined);
});

test("a peak before a menu screen stays when viewers point at it", () => {
  const recurring = zeros().map((_, t) => t >= 605 && t < 640);
  const base = { ...quiet(), voice: at(575, 0.9).map((v, t) => v + at(600, 0.2)[t]), motion: at(600, 8), recurring };
  const replay = zeros().map((_, t) => (t >= 595 && t < 605 ? 1 : 0));
  const alone = findPeaks(scoreSignals(base), 1, 60)[0];
  near(alone.t, 575, 3);
  near(alone.movedFrom!, 600, 3);
  const watched = findPeaks(scoreSignals(base, { replay }), 1, 60)[0];
  near(watched.t, 600, 5);
  assert.equal(watched.movedFrom, undefined);
});

test("a command that takes too long is stopped", { timeout: 20_000 }, async () => {
  await assert.rejects(run(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { timeoutMs: 500 }), /took longer/);
});

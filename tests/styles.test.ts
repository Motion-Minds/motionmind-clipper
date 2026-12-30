// Edit styles: planning, cuts and on-screen text. No video tools needed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { toAss } from "../core/ass.ts";
import { popularLines } from "../core/audience.ts";
import { checkEvents } from "../core/edit.ts";
import { checkMoments } from "../core/moments-check.ts";
import { useReading } from "../core/reader.ts";
import { impactAt, meme } from "../core/styles/meme.ts";
import { readMoments } from "../core/styles/moments.ts";
import { phrasesFrom, phrasesFromCues } from "../core/styles/text.ts";
import { type EditEvent, type Moment, MOMENTS, STEP, type StyleContext } from "../core/styles/types.ts";
import { applyCuts, keptParts, type Part, placeFreezes, toClip, toOutput } from "../core/timeline.ts";

/** 20 s clip: quiet, a scream at 10.4 s while the peak says 10, talking from 13 s. */
const ctx = (over: Partial<StyleContext> = {}): StyleContext => ({
  duration: 20,
  peak: 10,
  face: true,
  energy: Array.from({ length: 20 / STEP }, (_, i) => (i * STEP >= 10.4 && i * STEP < 11.2 ? 1 : 0.1)),
  phrases: [{ start: 13, end: 13.8, text: "apa itu guys?" }, { start: 14, end: 15, text: "kabur" }],
  chat: [{ t: 14, text: "wkwkwk" }, { t: 15, text: "kaget" }],
  ...over,
});
const of = <T extends EditEvent["type"]>(events: EditEvent[], type: T) => events.filter((e): e is Extract<EditEvent, { type: T }> => e.type === type);

test("the hit lands on the scream, not on the rough peak", () => {
  assert.ok(Math.abs(impactAt(ctx()) - 10.4) <= 0.06, String(impactAt(ctx())));
});

test("the camera covers the whole clip; at the scream first what he sees, then his face", () => {
  const shots = of(meme.plan(ctx()), "camera");
  assert.equal(shots[0].t, 0);
  for (let i = 1; i < shots.length; i++) assert.ok(Math.abs(shots[i].t - shots[i - 1].end) < 0.02, "gap between shots");
  assert.equal(shots.at(-1)!.end, 20);
  const at = (t: number) => shots.find((s) => s.t <= t && s.end > t)!.view;
  assert.deepEqual([at(10.6), at(11.5), at(17)], ["game", "face", "wide"]);
  assert.ok(of(meme.plan(ctx({ face: false })), "camera").every((s) => s.view !== "face"));
});

test("dead air goes, the run-up, the scream and the talking stay", () => {
  const cuts = of(meme.plan(ctx()), "cut");
  assert.ok(cuts.length > 0);
  for (const keep of [8.5, 10.4, 12, 13.1, 14.9]) assert.ok(!cuts.some((c) => keep >= c.t && keep < c.end), `${keep} s was cut`);
});

test("cuts move everything after them forward and drop what was inside", () => {
  const events: EditEvent[] = [
    { type: "cut", t: 2, end: 5 },
    { type: "chat", t: 3, end: 4, text: "gone" },
    { type: "chat", t: 6, end: 7, text: "stays" },
    { type: "camera", t: 1, end: 6, view: "wide" },
  ];
  const parts = keptParts(events, 10);
  assert.deepEqual(parts, [[0, 2, 0], [5, 10, 0]]);
  assert.equal(toOutput(4, parts), 2);
  assert.deepEqual(applyCuts(events, parts).map((e) => [e.type, e.t, e.end]), [["camera", 1, 3], ["chat", 3, 4]]);
});

test("a freeze adds time, shows its title, and moves what follows", () => {
  const events: EditEvent[] = [
    { type: "freeze", look: "black", t: 4, end: 5.5, text: "sementara itu" },
    { type: "sound", sound: "snap", t: 4, end: 4.2 },
    { type: "chat", t: 6, end: 7, text: "later" },
    { type: "freeze", look: "still", t: 10, end: 11 },
  ];
  const parts = keptParts(events, 10);
  assert.deepEqual(parts, [[0, 4, 1.5], [4, 10, 1]]);
  const placed = applyCuts(events, parts);
  assert.deepEqual(of(placed, "text").map((e) => [e.kind, e.t, e.end]), [["card", 4, 5.5]]);
  assert.equal(of(placed, "chat")[0].t, 7.5);
  assert.equal(of(placed, "sound")[0].t, 4);
  assert.equal(of(applyCuts([...events, { type: "camera", view: "face", t: 4, end: 6 }], parts), "camera")[0].t, 5.5, "the camera waits");
});

test("a freeze at the start of the clip or right after a cut really stops it", () => {
  const events: EditEvent[] = [
    { type: "freeze", look: "black", t: 0, end: 1.5, text: "first" },
    { type: "cut", t: 4, end: 6 },
    { type: "freeze", look: "still", t: 6, end: 7 },
    { type: "freeze", look: "still", t: 9, end: 10 },
  ];
  const placed = placeFreezes(events, 12);
  assert.deepEqual(of(placed, "freeze").map((e) => [e.t, e.end]), [[0.1, 1.6], [6.1, 7.1], [9, 10]]);
  assert.deepEqual(keptParts(placed, 12).filter(([, , hold]) => hold).map(([, b, hold]) => [b, Math.round(hold * 100) / 100]), [[0.1, 1.5], [6.1, 1], [9, 1]]);
  assert.equal(checkEvents([events[0]], 12, [])[0].t, 0.1, "also in a plan from the browser");
});

test("a joke that falls flat: silence, crows, a stretching face, and nothing else", () => {
  const moments: Moment[] = [{ kind: "garing", t: 5, end: 7.5 }];
  const inside = meme.plan(ctx({ moments, phrases: [] })).filter((e) => e.t >= 5 && e.t < 7.5).map((e) => (e.type === "sound" ? e.sound : e.type === "effect" ? e.effect : e.type));
  assert.deepEqual(inside.sort(), ["camera", "crow", "quiet", "stretch"]);
});

test("moments are read from what he says and what viewers answer", () => {
  const read = (text: string, chat: StyleContext["chat"] = []) =>
    readMoments(ctx({ energy: [], phrases: [{ start: 5, end: 6, text }], chat }), 10).map((m) => m.kind).filter((k) => k !== "outro");
  assert.deepEqual(read("oke kita coba"), ["start"]);
  assert.deepEqual(read("apa itu guys?"), ["notice"]);
  const asked = readMoments(ctx({ energy: [], chat: [], phrases: [{ start: 1, end: 3, text: "udah pasti ada" }, { start: 3.1, end: 6, text: "apa itu guys?" }] }), 10);
  assert.deepEqual([asked[0].t, asked[0].end], [3.1, 4.9], "only the question");
  assert.deepEqual(read("jujur serem sih"), ["realise"]);
  assert.deepEqual(read("hahahaha"), ["laugh"]);
  assert.deepEqual(read("toko sepatu mulu"), []);
  assert.deepEqual(read("toko sepatu mulu", [{ t: 1, text: "toko sepatu bang" }]), ["chat"]);
  assert.deepEqual(read("musiknya manual", [{ t: 8, text: "garing" }, { t: 9, text: "krik krik" }]), ["garing"]);
  assert.deepEqual(readMoments(ctx({ chat: [], phrases: [] }), 10.4).map((m) => m.kind), ["tense", "shock", "outro"]);
});

test("moments from an agent are checked", () => {
  assert.deepEqual(checkMoments([{ kind: "notice", t: 1, end: 2, x: 1.7, y: 0.5, mark: "lens", junk: 1 }], 20), [{ kind: "notice", t: 1, end: 2, x: 1, y: 0.5, mark: "lens" }]);
  assert.throws(() => checkMoments([{ kind: "dance", t: 1, end: 2 }], 20), /unknown kind/);
  assert.throws(() => checkMoments([{ kind: "laugh", t: 30, end: 31 }], 20), /inside the clip/);
});

test("captions are a few words at a time and skip words Whisper doubts", () => {
  const words = "gua takut banget sama kuburan ini".split(" ").map((word, i) => ({ word, start: i * 0.3, end: i * 0.3 + 0.25, p: word === "banget" ? 0.1 : 0.9 }));
  const phrases = phrasesFrom(words);
  assert.ok(phrases.every((p) => p.text.split(" ").length <= 3 && p.text.length <= 16), JSON.stringify(phrases));
  assert.equal(phrases.map((p) => p.text).join(" "), "gua takut sama kuburan ini");
  assert.equal(phrasesFromCues([{ start: 1, end: 3, text: "ini teks yang sudah saya ubah" }]).map((p) => p.text).join(" "), "ini teks yang sudah saya ubah");
});

test("text on screen cannot carry drawing commands", () => {
  const ass = toAss([{ type: "text", kind: "say", t: 0, end: 1, text: "{\\pos(0,0)}hai\nDialogue: x" }]);
  const line = ass.trim().split("\n").at(-1)!;
  assert.match(line, /\(\/pos\(0,0\)\)hai Dialogue: x$/);
});

test("chat shows what several viewers wrote, once", () => {
  const lines = [[20, "wkwkwk"], [21, "WKWKWKWK"], [22, "halo bang"], [23, "sereem"], [24, "sereeem"], [25, "wkwkw"], [90, "telat"], [91, "telat"]].map(([t, text]) => ({ t: t as number, text: text as string }));
  assert.deepEqual(popularLines(lines, 10, 4).map((l) => l.text), ["wkwkwk", "sereem"]);
});

test("a changed plan is checked before it is rendered", () => {
  assert.deepEqual(checkEvents([{ type: "text", kind: "title", t: 1, end: 99, text: "  POV  kucing ", extra: 1 }], 20, []), [{ type: "text", kind: "title", t: 1, end: 20, text: "POV kucing" }]);
  assert.throws(() => checkEvents([{ type: "image", t: 1, end: 2, file: "../../secret.png" }], 20, ["a.png"]), /no picture/);
  assert.throws(() => checkEvents([{ type: "camera", t: 1, end: 2, view: "moon" }], 20, []), /unknown/);
  assert.throws(() => checkEvents([{ type: "cut", t: 3, end: 2 }], 20, []), /end must be after/);
});

test("captions sit on the chest on a face shot, also when the camera gets there halfway", () => {
  const say = (t: number, end: number): EditEvent => ({ type: "text", kind: "say", t, end, text: "kita coba" });
  const at = (e: EditEvent) => Number(/pos\(540,(\d+)\)/.exec(toAss([{ type: "camera", view: "game", t: 0, end: 2 }, { type: "camera", view: "face", t: 2, end: 4 }, e]))![1]);
  const low = toAss([{ type: "camera", view: "face", t: 0, end: 4 }, say(1, 2)], { 1: [[1, 540, 900, 600], [2, 540, 900, 600]] });
  assert.match(low, /pos\(540,780\)/, "above the hair when the chin is low");
  assert.deepEqual([at(say(0.5, 1.5)), at(say(1.5, 2.8)), at(say(2.5, 3))], [1390, 1590, 1590]);
});

test("a remark follows the head", () => {
  const aside: EditEvent = { type: "text", kind: "aside", t: 0, end: 0.2, text: "gw fokus" };
  const lines = toAss([aside], { 0: [[0, 500, 700, 400], [0.1, 540, 690, 400], [0.2, 600, 690, 400]] }).trim().split("\n").filter((l) => l.startsWith("Dialogue"));
  assert.equal(lines.length, 2);
  const [a, b] = lines.map((l) => /move\((\d+),(\d+),(\d+),(\d+)\)/.exec(l)!.slice(1).map(Number));
  assert.ok(a[0] < a[2] && a[2] === b[0] && b[0] < b[2], "moves right without jumps");
  assert.ok(a[1] < 700, "above the hair");
});

test("what Claude reads is made safe before it is used", () => {
  const c = ctx({ energy: [], chat: [{ t: 3, text: "garing" }], phrases: [{ start: 1, end: 2, text: "bajai nya" }, { start: 3, end: 4, text: "kaget" }] });
  const nothing = { text: null, lines: null, x: null, y: null, mark: null, sound: null, why: "karena" };
  const { moments, say, story } = useReading({
    story: " Takut  bajaj ",
    corrections: [{ phrase: 1, text: "bajajnya" }],
    moments: [
      { ...nothing, kind: "notice", t: 5, end: 9, x: 392, y: 110, mark: "lens" },
      { ...nothing, kind: "shock", t: 8, end: 10, lines: ["garing", "dibuat-buat"] },
      { ...nothing, kind: "freeze", t: 9, end: 10.5, text: "Wajahnya :" },
      { ...nothing, kind: "chat", t: 12, end: 14, lines: ["tidak pernah ditulis"] },
      { ...nothing, kind: "dance", t: 15, end: 16 },
      { ...nothing, kind: "sad", t: 40, end: 41 },
    ],
  }, c, { width: 784, height: 440 });
  assert.equal(story, "Takut bajaj");
  assert.deepEqual(moments.map((m) => [m.kind, m.t, m.end]), [["notice", 5, 8], ["shock", 8, 10], ["freeze", 9, 10.5]]);
  assert.deepEqual([moments[0].x, moments[0].y, moments[0].why], [0.5, 0.25, "karena"]);
  assert.deepEqual(moments[1].lines, ["garing"], "only what viewers wrote");
  assert.deepEqual(say!.map((p) => p.text), ["bajajnya", "kaget"]);
});

test("the clip ends on his stretched face with GET OUT, and music stops where the mood turns", () => {
  const moments: Moment[] = [
    { kind: "backsound", t: 2, end: 9.4, sound: "dexter" },
    { kind: "tense", t: 7, end: 10 },
    { kind: "outro", t: 19.5, end: 20 },
  ];
  const events = meme.plan(ctx({ moments, phrases: [] }));
  assert.deepEqual(of(events, "music").map((e) => [e.sound, e.t, e.end]), [["dexter", 2, 9.4]]);
  assert.deepEqual(of(events, "sound").map((e) => e.sound), ["getout"], "no drone over the music");
  assert.ok(of(events, "cut").some((c) => c.t < 6), "dead air under the music still goes");
  const parts = keptParts(events, 20);
  const stretch = of(applyCuts(events, parts), "effect").find((e) => e.effect === "stretch")!;
  assert.ok(stretch.end - stretch.t > 1.1, "the stretch lasts as long as the voice");
  assert.deepEqual(readMoments(ctx({ energy: [], chat: [], phrases: [] }), 10).map((m) => m.kind), ["outro"]);
  assert.throws(() => checkMoments([{ kind: "backsound", t: 1, end: 2 }], 20), /needs a sound/);
});

test("the player of an edit maps back to clip time, freezes included", () => {
  const parts: Part[] = [[1, 4, 2], [4, 6, 0]];
  assert.deepEqual([0, 2.5, 3, 4.9, 5, 6].map((t) => toClip(t, parts)), [1, 3.5, 4, 4, 4, 5]);
  for (const t of [1.5, 3.9, 5.5]) assert.ok(Math.abs(toClip(toOutput(t, parts), parts) - t) < 1e-9);
});

test("every kind of moment is described in docs/EDIT-CONTEXTS.md", () => {
  const doc = fs.readFileSync(new URL("../docs/EDIT-CONTEXTS.md", import.meta.url), "utf8");
  assert.deepEqual(Object.keys(MOMENTS).filter((k) => !doc.includes(`| \`${k}\` |`)), []);
});

test("rage comes closer step by step and ends when he calms down", () => {
  const phrases = [0, 1, 2, 3].map((i) => ({ start: 5 + i, end: 5.8 + i, text: "woi" }));
  const events = meme.plan(ctx({ phrases, moments: [{ kind: "rage", t: 5, end: 9 }] }));
  const zooms = of(events, "camera").filter((e) => e.t >= 5 && e.t < 9).map((e) => e.zoom!);
  assert.equal(zooms.length, 4);
  assert.ok(zooms.every((z, i) => i === 0 || z > zooms[i - 1]), String(zooms));
  assert.deepEqual(of(events, "effect").filter((e) => e.effect === "rage").map((e) => [e.t, e.end]), [[5, 9]]);
});

test("a message he reads replaces the captions; a footnote lies over other moments", () => {
  const events = meme.plan(ctx({ moments: [{ kind: "message", t: 12.8, end: 15.2, text: "bang potong dulu" }, { kind: "footnote", t: 13, end: 14, text: "telat" }] }));
  assert.deepEqual(of(events, "text").map((e) => [e.kind, e.text]), [["message", "bang potong dulu"], ["note", "telat"]]);
});

test("a context card opens the clip, also when the clip starts with a cut", () => {
  const text = "Orderan ga kelar kelar perkara tomat";
  for (const first of [0, 13]) {
    const events = meme.plan(ctx({ phrases: [{ start: 13, end: 15, text: "tomat" }], moments: [{ kind: "context", t: 0, end: 1, text }, { kind: "aside", t: Math.max(0.2, first), end: first + 1.5, text: "nah" }, { kind: "sad", t: 16, end: 18 }] }));
    const parts = keptParts(events, 20);
    const card = applyCuts(events, parts).find((e) => e.type === "text" && e.kind === "context")!;
    assert.ok(card && card.t < 0.2, `at ${card?.t}`);
    assert.ok(card.end - card.t >= 2, "long enough to read");
    const [tune] = of(applyCuts(events, parts), "music");
    assert.deepEqual([tune.sound, tune.solo, tune.t, tune.end], ["silly", true, card.t, card.end]);
  }
});

test("a split screen needs a face, and captions go on the line between the halves", () => {
  const moments: Moment[] = [{ kind: "split", t: 12, end: 16 }];
  const events = meme.plan(ctx({ moments }));
  assert.match(toAss(events), /pos\(540,960\)/);
  assert.ok(of(meme.plan(ctx({ moments, face: false })), "camera").every((e) => e.view !== "split"));
});

test("cards need a text; a long message is kept and wrapped", () => {
  assert.throws(() => checkMoments([{ kind: "message", t: 1, end: 2 }], 20), /needs a text/);
  const text = "bang ".repeat(40).trim();
  const [m] = checkMoments([{ kind: "message", t: 1, end: 5, text }], 20);
  assert.equal(m.text, text);
  const [e] = checkEvents([{ type: "text", kind: "message", t: 1, end: 5, text }], 20, []);
  assert.ok((toAss([e]).match(/,,bang|\}bang/g) ?? []).length >= 5);
});

test("every kind of moment becomes a valid plan, with its own look", () => {
  const seen = new Map<string, string>();
  for (const kind of Object.keys(MOMENTS) as Moment["kind"][]) {
    const [m] = checkMoments([{ kind, t: 13, end: 16, text: "tes", lines: ["satu", "dua", "tiga"], ...(kind === "backsound" ? { sound: "dexter" } : {}), ...(kind === "explain" ? { x: 0.4, y: 0.4 } : {}) }], 20);
    const events = meme.plan(ctx({ moments: [m] }));
    assert.deepEqual(checkEvents(events, 20, []).length, events.length, kind);
    assert.ok(toAss(applyCuts(events, keptParts(events, 20))).includes("[Events]"), kind);
    const key = JSON.stringify(events);
    assert.ok(!seen.has(key), `${kind} looks like ${seen.get(key)}`);
    seen.set(key, kind);
  }
});

test("another voice gets its own captions, and piled-up messages do not cover each other", () => {
  const other = of(meme.plan(ctx({ moments: [{ kind: "other", t: 12.9, end: 15.2 }] })), "text");
  assert.deepEqual(other.map((e) => e.kind), ["other", "other"]);
  const swarm = meme.plan(ctx({ moments: [{ kind: "swarm", t: 13, end: 17, lines: ["a", "b", "c", "d"] }] }));
  const spots = new Set([...toAss(swarm).matchAll(/pos\((\d+,\d+)\)\\1c&HFFFFFF&\\p1/g)].map((x) => x[1]));
  assert.equal(spots.size, 4);
});

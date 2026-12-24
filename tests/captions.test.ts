// How words become subtitle text: hyphenated words, masking.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rawTxt, wordsToCues } from "../core/captions.ts";
import type { Word } from "../core/jobs.ts";
import { cleanCaption } from "../core/words.ts";

const w = (word: string, start: number, end: number, p = 1): Word => ({ word, start, end, p });

test("hyphenated words are written as one word", () => {
  const words = [w("lampu", 0, 0.3), w("merah", 0.3, 0.6), w("-merahnya,", 0.6, 1), w("cepet", 1, 1.2, 0.9), w("-cepet", 1.2, 1.5, 0.4)];
  assert.deepEqual(wordsToCues(words), [{ start: 0, end: 1.5, text: "lampu merah-merahnya, cepet-cepet" }]);
  assert.match(rawTxt(words, 60), /lampu merah-merahnya, \(\?cepet-cepet\)$/);
});

test("a hyphenated word is not split over two lines", () => {
  const words = ["a", "b", "c", "d", "e", "f", "merah", "-merah", "g"].map((word, i) => w(word, i * 0.2, i * 0.2 + 0.2));
  assert.deepEqual(wordsToCues(words).map((c) => c.text), ["a b c d e f merah-merah", "g"]);
});

test("a dash that starts a new phrase stays separate", () => {
  assert.equal(wordsToCues([w("oke,", 0, 0.3), w("-halo", 0.3, 0.6)])[0].text, "oke, -halo");
  assert.equal(wordsToCues([w("oke", 0, 0.3), w("-halo", 0.8, 1.1)])[0].text, "oke -halo");
});

test("masking hides a letter in short words too", () => {
  const list = { seru: [], nama: [], koreksi: [], sensor: ["anjing", "asuh", "cok", "ff"] } as Parameters<typeof cleanCaption>[1];
  assert.equal(cleanCaption("Anjing, asuh cok! ff kocok cokelat", list), "Anj*ng, as*h c*k! f* kocok cokelat");
});

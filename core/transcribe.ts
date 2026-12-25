// Speech → words (DESIGN.md §3.4). faster-whisper when a Python with it is found, else the openai-whisper command.
import fs from "node:fs";
import path from "node:path";
import { clock } from "./format.ts";
import type { Word } from "./jobs.ts";
import { has, run } from "./proc.ts";

const MODEL = process.env.CLIPPER_WHISPER_MODEL ?? "small";
const LANGUAGE = process.env.CLIPPER_LANGUAGE ?? "id";

export interface Region {
  start: number;
  end: number;
}

/** How to transcribe on this machine; undefined when no Whisper is installed. */
export type Engine = { kind: "faster-whisper"; python: string } | { kind: "openai-whisper" };

export async function findEngine(): Promise<Engine | undefined> {
  const python = await findPython("faster_whisper");
  if (python) return { kind: "faster-whisper", python };
  return (await has("whisper")) ? { kind: "openai-whisper" } : undefined;
}

/** A Python that has `module`: $CLIPPER_PYTHON, else the project's .venv, else the one on the PATH. */
export async function findPython(module: string): Promise<string | undefined> {
  const windows = process.platform === "win32";
  const venv = path.join(process.cwd(), ".venv", ...(windows ? ["Scripts", "python.exe"] : ["bin", "python"]));
  const pythons = process.env.CLIPPER_PYTHON ? [process.env.CLIPPER_PYTHON] : [...(fs.existsSync(venv) ? [venv] : []), "python", "python3"];
  for (const python of pythons) {
    try {
      await run(python, ["-c", "import importlib.util, sys; sys.exit(importlib.util.find_spec(sys.argv[1]) is None)", module], { timeoutMs: 20_000 });
      return python;
    } catch {
      // Not installed, or no such Python: try the next one.
    }
  }
  return undefined;
}

interface Result {
  segments: { words?: { word: string; start: number; end: number; probability: number }[] }[];
}

/** Keeps the first 4 of a phrase (1–4 words) said over and over: beyond that it is mostly Whisper stuck in a loop. */
export function dropLoops(words: Word[]): Word[] {
  const same = (a?: Word, b?: Word) => !!a && !!b && a.word.toLowerCase().replace(/\W/g, "") === b.word.toLowerCase().replace(/\W/g, "");
  const out: Word[] = [];
  for (let i = 0; i < words.length; ) {
    let skip = 0;
    for (let n = 1; n <= 4 && !skip; n++) {
      let run = 0;
      while (same(words[i + run], words[i + run + n])) run++;
      const times = Math.floor(run / n) + 1;
      if (times > 4) {
        out.push(...words.slice(i, i + 4 * n));
        skip = times * n;
      }
    }
    if (!skip) out.push(words[i]);
    i += skip || 1;
  }
  return out;
}

/** Words in `regions` of `<work>/audio.wav`, in source time. Finished regions are cached in `<work>/whisper`. */
export async function transcribe(engine: Engine, work: string, regions: Region[], prompt: string, detail: (d: string) => void): Promise<Word[]> {
  const dir = path.join(work, "whisper");
  fs.mkdirSync(dir, { recursive: true });
  const audio = path.join(work, "audio.wav");
  // The two engines hear differently, so each has its own cache; openai-whisper names its output after the input.
  const suffix = engine.kind === "faster-whisper" ? `.fw-${MODEL.replace(/[^\w.-]/g, "_")}-${LANGUAGE}` : "";
  const all = regions.map((r) => ({ ...r, name: `r${Math.round(r.start)}-${Math.round(r.end)}` })).map((r) => ({ ...r, out: path.join(dir, `${r.name}${suffix}.json`) }));
  const todo = all.filter((r) => !fs.existsSync(r.out) || !fs.statSync(r.out).size);
  let device = "";
  const show = (i: number) => detail(`region ${i + 1}/${todo.length} (${clock(todo[i].start)}–${clock(todo[i].end)})${device}`);

  if (engine.kind === "faster-whisper" && todo.length) {
    detail("loading the speech model");
    const job = path.join(dir, "job.json");
    fs.writeFileSync(job, JSON.stringify({ audio, model: MODEL, language: LANGUAGE, prompt, regions: todo }));
    await run(engine.python, [path.join(process.cwd(), "core", "transcribe.py"), job], {
      onLine(line) {
        if (line.startsWith("device ")) device = line.includes("cuda") ? " · GPU" : " · CPU";
        const m = /^region (\d+)$/.exec(line);
        if (m && todo[Number(m[1]) - 1]) show(Number(m[1]) - 1);
      },
    });
    fs.rmSync(job, { force: true });
  } else
    for (const [i, r] of todo.entries()) {
      show(i);
      const wav = path.join(dir, `${r.name}.wav`);
      await run("ffmpeg", ["-v", "error", "-y", "-ss", String(r.start), "-t", String(r.end - r.start), "-i", audio, wav]);
      await run("whisper", [wav, "--model", MODEL, "--language", LANGUAGE, "--task", "transcribe",
        "--word_timestamps", "True", "--output_format", "json", "--output_dir", dir, "--fp16", "False",
        "--condition_on_previous_text", "False", "--verbose", "False", ...(prompt ? ["--initial_prompt", prompt] : [])]);
      fs.rmSync(wav, { force: true });
    }

  const words: Word[] = [];
  for (const r of all)
    for (const seg of (JSON.parse(fs.readFileSync(r.out, "utf8")) as Result).segments)
      for (const w of seg.words ?? [])
        words.push({
          start: +(r.start + w.start).toFixed(2),
          end: +(r.start + w.end).toFixed(2),
          word: w.word.trim(),
          p: +w.probability.toFixed(2),
        });
  return dropLoops(words.sort((a, b) => a.start - b.start));
}

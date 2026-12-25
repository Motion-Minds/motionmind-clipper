"use client";
import { useEffect, useState } from "react";
import { shortTime } from "@/core/format.ts";
import type { Clip } from "@/core/jobs.ts";
import { type EditEvent, SOUND_NAMES } from "@/core/styles/types.ts";

const round = (n: number) => Math.round(n * 10) / 10;

/** Everything that can be added or changed, as one list of choices. */
const KINDS: { key: string; label: string; make: (t: number, end: number, files: string[]) => EditEvent; seconds: number }[] = [
  { key: "title", label: "Meme title (top)", seconds: 3, make: (t, end) => ({ type: "text", kind: "title", t, end, text: "POV:" }) },
  { key: "action", label: "*Action* text", seconds: 1.5, make: (t, end) => ({ type: "text", kind: "action", t, end, text: "action" }) },
  { key: "aside", label: "Remark on the head", seconds: 1.5, make: (t, end) => ({ type: "text", kind: "aside", t, end, text: "remark" }) },
  { key: "say", label: "Caption", seconds: 1, make: (t, end) => ({ type: "text", kind: "say", t, end, text: "text" }) },
  { key: "chat", label: "Viewer chat", seconds: 2.5, make: (t, end) => ({ type: "chat", t, end, text: "wkwkwk" }) },
  { key: "image", label: "Meme picture", seconds: 1.5, make: (t, end, files) => ({ type: "image", t, end, file: files[0] ?? "" }) },
  { key: "face", label: "Camera: face", seconds: 2, make: (t, end) => ({ type: "camera", view: "face", t, end }) },
  { key: "game", label: "Camera: game close-up", seconds: 2, make: (t, end) => ({ type: "camera", view: "game", t, end }) },
  { key: "wide", label: "Camera: everything", seconds: 2, make: (t, end) => ({ type: "camera", view: "wide", t, end }) },
  { key: "away", label: "Camera: shrink into black", seconds: 3, make: (t, end) => ({ type: "camera", view: "away", t, end }) },
  { key: "freeze", label: "Freeze with title", seconds: 1.5, make: (t, end) => ({ type: "freeze", look: "still", t, end, text: "title" }) },
  { key: "black", label: "Words on black", seconds: 1.5, make: (t, end) => ({ type: "freeze", look: "black", t, end, text: "sementara itu…" }) },
  { key: "quiet", label: "Silence", seconds: 1.5, make: (t, end) => ({ type: "quiet", t, end }) },
  { key: "voice", label: "Squeaky voice", seconds: 2, make: (t, end) => ({ type: "voice", t, end }) },
  { key: "ring", label: "Red ring", seconds: 1.5, make: (t, end) => ({ type: "mark", shape: "ring", t, end, x: 0.5, y: 0.5 }) },
  { key: "lens", label: "Magnifier", seconds: 2, make: (t, end) => ({ type: "mark", shape: "lens", t, end, x: 0.5, y: 0.5 }) },
  { key: "alert", label: "Red !", seconds: 1, make: (t, end) => ({ type: "mark", shape: "alert", t, end, x: 0.5, y: 0.4 }) },
  { key: "question", label: "Yellow ?", seconds: 1, make: (t, end) => ({ type: "mark", shape: "question", t, end, x: 0.5, y: 0.4 }) },
  { key: "stretch", label: "Stretch sideways", seconds: 1.5, make: (t, end) => ({ type: "effect", effect: "stretch", t, end }) },
  { key: "pink", label: "Pink", seconds: 2, make: (t, end) => ({ type: "effect", effect: "pink", t, end }) },
  { key: "dark", label: "Dark edges", seconds: 2, make: (t, end) => ({ type: "effect", effect: "dark", t, end }) },
  { key: "flash", label: "White flash", seconds: 0.2, make: (t, end) => ({ type: "effect", effect: "flash", t, end }) },
  { key: "red", label: "Red", seconds: 0.8, make: (t, end) => ({ type: "effect", effect: "red", t, end }) },
  { key: "bw", label: "Black & white", seconds: 1, make: (t, end) => ({ type: "effect", effect: "bw", t, end }) },
  { key: "shake", label: "Shake", seconds: 0.6, make: (t, end) => ({ type: "effect", effect: "shake", t, end }) },
  ...SOUND_NAMES.map((sound) => ({
    key: `sound-${sound}`, label: `Sound: ${sound}`, seconds: 0.5, make: (t: number, end: number): EditEvent => ({ type: "sound", sound, t, end }),
  })),
  { key: "music", label: "Backsound: dexter", seconds: 6, make: (t, end) => ({ type: "music", sound: "dexter", t, end }) },
  { key: "cut", label: "Cut out", seconds: 1, make: (t, end) => ({ type: "cut", t, end }) },
];

const keyOf = (e: EditEvent) =>
  e.type === "text" ? e.kind : e.type === "mark" ? e.shape : e.type === "freeze" ? (e.look === "black" ? "black" : "freeze") : e.type === "camera" ? e.view : e.type === "effect" ? e.effect : e.type === "sound" ? `sound-${e.sound}` : e.type;

type Filter = "text" | "all";

/** The plan behind an edit, event by event. Nothing is rendered until the user saves. */
export function Effects({ clip, now, seek, busy, save }: {
  clip: Clip;
  now: number;
  seek: (t: number) => void;
  busy: boolean;
  save: (events: EditEvent[]) => void;
}) {
  const [changed, setChanged] = useState<EditEvent[] | null>(null);
  const [filter, setFilter] = useState<Filter>("text");
  const [add, setAdd] = useState(KINDS[0].key);
  const [memes, setMemes] = useState<{ files: string[]; folder: string }>({ files: [], folder: "" });
  const duration = clip.end - clip.start;
  const draft = changed ?? clip.edit?.events ?? [];
  // A new render brings a new plan.
  useEffect(() => setChanged(null), [clip.edit?.at, clip.edit?.status]);
  useEffect(() => {
    void fetch("/api/memes").then((r) => r.json()).then(setMemes).catch(() => {});
  }, []);

  const change = (i: number, e: EditEvent) => setChanged(draft.map((x, k) => (k === i ? e : x)));
  const rows = draft.map((e, i) => ({ e, i })).filter(({ e }) => filter === "all" || ["text", "chat", "image", "freeze"].includes(e.type));

  return (
    <div className="stack">
      <div className="row">
        <div className="switch" role="group" aria-label="Show">
          <button type="button" className={filter === "text" ? "on" : ""} aria-pressed={filter === "text"} onClick={() => setFilter("text")}>Texts & pictures</button>
          <button type="button" className={filter === "all" ? "on" : ""} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Everything ({draft.length})</button>
        </div>
        <span className="muted small">Times are seconds in the original clip.</span>
      </div>
      <div className="sub-edit">
      {rows.map(({ e, i }) => (
        <div key={i} className="sub-row edit-row">
          <button type="button" className="cue-time" title="Show in the original clip" onClick={() => seek(e.t)}>▶ {shortTime(e.t)}</button>
          <span className="sub-time">
            <input type="number" step={0.1} min={0} max={duration} value={e.t} aria-label={`Event ${i + 1} start`} onChange={(x) => change(i, { ...e, t: Number(x.target.value) })} />
            <input type="number" step={0.1} min={0} max={e.type === "freeze" ? undefined : duration} value={e.end} aria-label={`Event ${i + 1} end`} onChange={(x) => change(i, { ...e, end: Number(x.target.value) })} />
          </span>
          <span className="edit-kind">{KINDS.find((k) => k.key === keyOf(e))?.label}</span>
          {e.type === "text" || e.type === "chat" || e.type === "freeze" ? (
            <input className="sub-text" value={e.text ?? ""} aria-label={`Event ${i + 1} text`} onChange={(x) => change(i, { ...e, text: x.target.value })} />
          ) : e.type === "image" ? (
            <select className="sub-text" value={e.file} aria-label={`Event ${i + 1} picture`} onChange={(x) => change(i, { ...e, file: x.target.value })}>
              {!memes.files.includes(e.file) && <option value={e.file}>{e.file || "choose a picture"}</option>}
              {memes.files.map((f) => <option key={f}>{f}</option>)}
            </select>
          ) : e.type === "mark" ? (
            <span className="sub-time">
              {(["x", "y"] as const).map((axis) => (
                <label key={axis}>{axis === "x" ? "→" : "↓"} <input type="number" min={0} max={100} value={Math.round(e[axis] * 100)} aria-label={`Event ${i + 1} ${axis === "x" ? "from the left" : "from the top"}, percent`} onChange={(v) => change(i, { ...e, [axis]: Number(v.target.value) / 100 })} /></label>
              ))}
            </span>
          ) : (
            <span className="sub-text" />
          )}
          <button type="button" className="icon-btn" aria-label={`Delete event ${i + 1}`} onClick={() => setChanged(draft.filter((_, k) => k !== i))}>✕</button>
        </div>
      ))}
      {!rows.length && <div className="empty small">Nothing here yet. Add something below.</div>}
    </div>
      {add === "image" && (
        <div className="muted small">{memes.files.length ? `${memes.files.length} pictures` : "No pictures yet"}: put PNG, JPG or WebP files in <code>{memes.folder}</code></div>
      )}
      <div className="sub-foot">
        <select value={add} aria-label="What to add" onChange={(e) => setAdd(e.target.value)}>
          {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
        <button type="button" className="btn small" disabled={add === "image" && !memes.files.length} onClick={() => {
          const kind = KINDS.find((k) => k.key === add)!;
          const t = round(Math.min(now, Math.max(0, duration - kind.seconds)));
          setChanged([...draft, kind.make(t, round(Math.min(duration, t + kind.seconds)), memes.files)].sort((a, b) => a.t - b.t));
          if (!["title", "action", "aside", "say", "chat", "image", "freeze", "black"].includes(add)) setFilter("all");
        }}>
          + Add at {shortTime(now)}
        </button>
        <span className="spacer" />
        {changed && <button type="button" className="btn small" disabled={busy} onClick={() => setChanged(null)}>Undo changes</button>}
        <button type="button" className="btn small primary" disabled={busy || !changed} onClick={() => changed && save(changed)}>
          {busy ? "Saving…" : "Save & render"}
        </button>
      </div>
    </div>
  );
}

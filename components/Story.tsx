"use client";
import { useEffect, useState } from "react";
import { shortTime } from "@/core/format.ts";
import type { Clip, ClipEdit } from "@/core/jobs.ts";
import { STYLES } from "@/core/styles/index.ts";
import type { Moment, MomentKind } from "@/core/styles/types.ts";
import { Menu } from "./Menu";

/** What a moment is called for someone who edits, not for the renderer. */
const NAMES: Record<MomentKind, string> = {
  start: "Start", name: "Name", garing: "Flat joke", laugh: "Laugh", chat: "Chat", awkward: "Awkward", explain: "Explains", fast: "Talks fast",
  realise: "Realises", meanwhile: "Meanwhile", notice: "Notices", tense: "Tension", shock: "Scare", sad: "Sad", romance: "Romance", aside: "Remark",
  freeze: "Punchline", rage: "Rage", message: "Reads chat", footnote: "Footnote", context: "Context", old: "Old film", split: "Side by side",
  excuse: "Excuse", thinking: "Thinks hard", epic: "Epic", threat: "Threat", sing: "Sings", flashback: "Flashback", glory: "Proud", fried: "Cursed line",
  nervous: "Nervous", stuck: "Brain stuck", confused: "Confused", swarm: "Chat piles up", approve: "Approved", later: "Time jump", banner: "Repost bar",
  inside: "Not fine", disaster: "Disaster", quote: "Quote", other: "Other voice", backsound: "Backsound", outro: "Ending",
};
const words = (m: Moment) => m.text ?? m.lines?.join(" · ");

export const isWorking = (e?: ClipEdit) => e?.status === "queued" || e?.status === "running";

export interface StyleRequest {
  style: string;
  events?: unknown;
  fresh?: boolean;
  restore?: string;
}

/** The story of an edit: what happens when, and why it is told that way. Rendering again keeps it. */
export function Story({ clip, now, seek, busy, send, remove }: {
  clip: Clip;
  now: number;
  seek: (t: number) => void;
  busy: boolean;
  send: (body: StyleRequest) => void;
  remove: () => void;
}) {
  const edit = clip.edit;
  const [style, setStyle] = useState(edit?.style ?? STYLES[0].id);
  const [asking, setAsking] = useState(false);
  const [ai, setAi] = useState<{ ready: boolean; on: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const working = isWorking(edit);
  const locked = working || busy;
  const moments = edit?.moments ?? [];
  const reading = asking || !edit;

  useEffect(() => {
    if (reading) void fetch("/api/ai").then((r) => r.json()).then(setAi).catch(() => {});
  }, [reading]);
  const switchAi = (on: boolean) =>
    fetch("/api/ai", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) })
      .then((r) => r.json()).then(setAi).catch(() => setError("Could not reach Clipper."));

  const again = () => {
    if (edit?.custom && !window.confirm("Your own changes to texts and effects will be replaced. They stay under Earlier stories. Continue?")) return;
    send({ style });
  };

  const styles = (
    <label className="inline-field">
      Style
      <select value={style} disabled={locked} onChange={(e) => setStyle(e.target.value)}>
        {STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </label>
  );
  const choice = ai && (
    <label className="ai-choice small">
      <input type="checkbox" checked={ai.on} disabled={locked} onChange={(e) => void switchAi(e.target.checked)} />
      <span>
        Let Claude watch the clip to find the joke
        <span className="muted"> · {ai.ready || !ai.on ? "sends frames, speech and chat to Anthropic, about $0.10 per clip" : "no API key here: set ANTHROPIC_API_KEY and start Clipper from your own terminal"}</span>
      </span>
    </label>
  );

  return (
    <div className="stack">
      {edit?.note && !working && <div className="notice">{edit.note}</div>}
      {edit?.status === "error" && <div className="result err">{edit.detail}</div>}
      {error && <div className="result err">{error}</div>}

      {!edit ? (
        <div className="start-edit">
          <div>
            <b>Turn this clip into an edit</b>
            <p className="muted small">{STYLES.find((s) => s.id === style)?.about}</p>
          </div>
          {choice}
          <div className="row">
            {styles}
            <button type="button" className="btn small primary" disabled={locked} onClick={() => send({ style })}>Make edit</button>
          </div>
        </div>
      ) : (
        <>
          {moments.length ? (
            <ol className="story">
              {moments.map((m, i) => (
                <li key={i} className={now >= m.t && now < (m.kind === "freeze" ? m.t + 0.05 : m.end) ? "now" : ""}>
                  <button type="button" onClick={() => seek(m.t)} title="Play from here">
                    <span className="story-time">{shortTime(m.t)}</span>
                    <span className="story-kind">{NAMES[m.kind]}</span>
                    <span className="story-what">
                      {words(m) && <b>{words(m)}</b>}
                      {m.why && <span className="muted">{m.why}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">{working ? "Reading the clip…" : "Made from the obvious moments only: shouts, laughs, questions and chat. No story has been written for this clip yet."}</p>
          )}

          {asking ? (
            <div className="start-edit">
              <div>
                <b>Look for a new story</b>
                <p className="muted small">The clip is read from the start. {moments.length || edit.custom ? "The current story stays under Earlier stories." : ""}</p>
              </div>
              {choice}
              <div className="row">
                {styles}
                <span className="spacer" />
                <button type="button" className="btn small" onClick={() => setAsking(false)}>Cancel</button>
                <button type="button" className="btn small primary" disabled={locked} onClick={() => { setAsking(false); send({ style, fresh: true }); }}>Find new story</button>
              </div>
            </div>
          ) : (
            <div className="row">
              {STYLES.length > 1 && styles}
              <button type="button" className="btn small" disabled={locked} onClick={again}>Render again</button>
              <Menu label="More">
                <button type="button" disabled={locked} onClick={() => setAsking(true)}>Look for a new story…</button>
                <button type="button" className="danger" disabled={locked}
                  onClick={() => window.confirm("Remove the edited version? The original clip and the story stay.") && remove()}>Remove edit</button>
              </Menu>
              <span className="muted small">Rendering again keeps this story.</span>
            </div>
          )}
        </>
      )}

      {!!clip.stories?.length && (
        <details className="fold small">
          <summary>Earlier stories ({clip.stories.length})</summary>
          <ul className="earlier">
            {clip.stories.map((s) => (
              <li key={s.at}>
                <span>
                  {s.story ?? (s.events ? "Your own changes" : "Untitled story")}
                  <span className="muted"> · {new Date(s.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{s.moments ? ` · ${s.moments.length} moments` : ""}</span>
                </span>
                <button type="button" className="btn small" disabled={locked} onClick={() => send({ style: s.style, restore: s.at })}>Bring back</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { cueText, toCues } from "@/core/cues.ts";
import { clock } from "@/core/format.ts";
import type { Clip } from "@/core/jobs.ts";
import { describeReason } from "@/core/reasons.ts";
import { keptParts, toClip, toOutput } from "@/core/timeline.ts";
import { Effects } from "./Effects";
import { Menu } from "./Menu";
import { isWorking, Story, type StyleRequest } from "./Story";
import { Subtitles } from "./Subtitles";

type Tab = "story" | "effects" | "subtitles";

/** One clip: vertical player on the left; what it is, its download and one thing at a time to work on, on the right. */
export function ClipCard({ jobId, clip: initial, youtube, editable, transcribed, active, onEdit }: {
  jobId: string;
  clip: Clip;
  youtube?: string;
  editable: boolean;
  /** False when Whisper was not installed for this job. */
  transcribed: boolean;
  /** Shown now; the others stay mounted so nothing typed is lost. */
  active: boolean;
  /** An edit was queued or removed. */
  onEdit: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [clip, setClip] = useState(initial);
  const [time, setTime] = useState(0);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const [show, setShow] = useState<"edit" | "original">("edit");
  const [tab, setTab] = useState<Tab>(editable ? "story" : "subtitles");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edit = clip.edit;
  const edited = show === "edit" && edit?.video ? edit : undefined;
  const working = isWorking(edit);
  const media = (rel: string) => `/media/${jobId}/${rel}`;
  // The job page polls job.json; take its copy when it changes (e.g. a re-render), keep local edits otherwise.
  useEffect(() => setClip(initial), [initial]);
  useEffect(() => {
    if (!active) video.current?.pause();
  }, [active]);
  const lines = clip.cues ? clip.cues.map((c) => c.text) : toCues(clip.words).map(cueText);

  // Everything on this card is timed in the original clip; the edited version has parts cut out and freezes added.
  const parts = useMemo(() => (edited ? keptParts(edited.events, clip.end - clip.start) : null), [edited, clip.end, clip.start]);
  const now = parts ? toClip(time, parts) : time;
  const seek = (t: number) => {
    if (!video.current) return;
    video.current.currentTime = parts ? toOutput(t, parts) + 0.02 : t;
    void video.current.play().catch(() => {});
  };

  const request = async (method: "PUT" | "DELETE", body?: StyleRequest) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/jobs/${jobId}/clips/${clip.id}/style`, {
      method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError(data?.error ?? "Could not reach Clipper.");
    setClip(data as Clip);
    setShow("edit");
    onEdit();
  };

  const copy = async () => {
    // The clipboard API can refuse (permissions, an unfocused page): say so instead of failing silently.
    const ok = await navigator.clipboard?.writeText(lines.join("\n")).then(() => true, () => false);
    setCopied(ok ? "copied" : "failed");
    setTimeout(() => setCopied(null), ok ? 1500 : 3000);
  };

  const atSource = youtube ? `${youtube}${youtube.includes("?") ? "&" : "?"}t=${Math.floor(clip.start)}s` : undefined;
  const tabs: { id: Tab; label: string }[] = [
    ...(editable ? [{ id: "story" as const, label: edit ? "Story" : "Edit" }] : []),
    ...(editable && edit?.events.length && !working ? [{ id: "effects" as const, label: "Texts & effects" }] : []),
    { id: "subtitles", label: "Subtitles" },
  ];
  const open = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <section className="panel clip" hidden={!active} aria-label={`Clip ${clip.id}`}>
      <div className="clip-side">
        {edit?.video && (
          <div className="switch wide" role="group" aria-label="Version">
            <button type="button" className={edited ? "on" : ""} aria-pressed={!!edited} onClick={() => setShow("edit")}>Edited</button>
            <button type="button" className={edited ? "" : "on"} aria-pressed={!edited} onClick={() => setShow("original")}>Original</button>
          </div>
        )}
        <div className="clip-player">
          <video
            ref={video}
            src={media(edited?.video ?? clip.video)}
            poster={media(edited?.poster ?? clip.poster)}
            onLoadedMetadata={() => setTime(0)}
            controls
            playsInline
            preload="metadata"
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          />
        </div>
      </div>

      <div className="clip-info">
        <div className="clip-head">
          <div>
            <h2>{edit?.story ?? `Clip ${clip.id}`}</h2>
            <p className="muted small" title={clip.score > 0 ? `Score ${clip.score.toFixed(2)} (used to rank clips within this video)` : undefined}>
              {edit?.story ? `Clip ${clip.id} · ` : ""}{clock(clip.start)}–{clock(clip.end)} in the video · {Math.round(clip.end - clip.start)} s
            </p>
          </div>
          <div className="row">
            <a className="btn primary" href={`${media(edited?.video ?? clip.video)}?download`}>Download {edited ? "edit" : "clip"}</a>
            <Menu label="More">
              <a href={`${media(clip.srt)}?download`}>Subtitles (.srt)</a>
              <a href={`${media(clip.txt)}?download`}>Text (.txt)</a>
              <button type="button" onClick={copy} disabled={!lines.length}>Copy text</button>
              {atSource && <a href={atSource} target="_blank" rel="noreferrer">Open at {clock(clip.start)} ↗</a>}
            </Menu>
          </div>
        </div>
        <div role="status" className={copied ? "" : "sr-only"}>
          {copied && <span className={`pill ${copied === "copied" ? "ok" : "err"}`}>{copied === "copied" ? "Text copied" : "Copy failed: use Text (.txt)"}</span>}
        </div>
        {clip.reasons.length > 0 && (
          <div className="chips" aria-label="Why this clip was picked">
            {clip.reasons.map((r) => {
              const { label, detail } = describeReason(r);
              return <span key={r} className="pill wrap" title={detail}>{label}</span>;
            })}
          </div>
        )}

        {working && (
          <div className="working" role="status">
            <i className="dot running" /> {edit?.status === "queued" ? "Waiting for its turn" : `Editing: ${edit?.detail ?? "starting"}`}
            {edit?.video && <span className="muted"> · the previous version stays until this one is ready</span>}
          </div>
        )}
        {error && <div className="result err">{error}</div>}

        <div className="tabbar" role="group" aria-label="Work on">
          {tabs.map((t) => (
            <button key={t.id} type="button" className={open === t.id ? "on" : ""} aria-pressed={open === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>

        {editable && (
          <div hidden={open !== "story"}>
            <Story clip={clip} now={now} seek={seek} busy={busy} send={(body) => void request("PUT", body)} remove={() => void request("DELETE")} />
          </div>
        )}
        {tabs.some((t) => t.id === "effects") && (
          <div hidden={open !== "effects"}>
            <Effects clip={clip} now={now} seek={seek} busy={busy} save={(events) => void request("PUT", { style: edit!.style, events })} />
          </div>
        )}
        <div hidden={open !== "subtitles"}>
          <Subtitles jobId={jobId} clip={clip} now={now} seek={seek} editable={editable} transcribed={transcribed} onSaved={setClip} />
        </div>
      </div>
    </section>
  );
}

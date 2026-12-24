"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clock } from "@/core/format.ts";
import type { Job, TimeRange } from "@/core/jobs.ts";
import { ClipCard } from "./ClipCard";
import { StatusPill } from "./StatusPill";
import { isWorking } from "./Story";

const busy = (s?: string) => s === "queued" || s === "running";
const live = (j: Job) => busy(j.status);
const editing = (j: Job) => j.clips.some((c) => busy(c.edit?.status));

async function load(id: string): Promise<Job | null> {
  const res = await fetch(`/api/jobs/${id}`, { cache: "no-store" }).catch(() => null);
  return res?.ok ? ((await res.json()) as Job) : null;
}

export function JobView({ initial }: { initial: Job }) {
  const router = useRouter();
  const [job, setJob] = useState(initial);
  const [picked, setPicked] = useState<string | null>(null);
  // The open clip is in the address, so a reload or a shared link comes back to it.
  useEffect(() => {
    const read = () => setPicked(/^#clip-(.+)$/.exec(window.location.hash)?.[1] ?? null);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  useEffect(() => setJob(initial), [initial]);

  useEffect(() => {
    if (!live(job) && !editing(job)) return;
    const timer = setInterval(async () => {
      const next = await load(job.id);
      if (!next) return;
      setJob(next);
      // Sidebar dots and clip counts come from the server layout.
      if ((live(job) && !live(next)) || next.clips.length !== job.clips.length) router.refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [job, router]);

  const title = job.source?.title ?? job.input.value.split("/").pop() ?? job.id;
  const youtube = job.source?.platform?.toLowerCase().startsWith("youtube") ? job.source.url : undefined;
  const wanted = job.count + job.ranges.reduce((n, r) => n + r.count, 0);
  const sameRange = (a?: TimeRange, b?: TimeRange) => (a && b ? a.start === b.start && a.end === b.end : a === b);
  const groups = [
    ...job.ranges.map((r) => ({ key: `${r.start}`, title: `Range ${clock(r.start)}–${clock(r.end)}`, want: r.count, range: r as TimeRange | undefined })),
    ...(job.count > 0 || job.clips.some((c) => !c.range) ? [{ key: "any", title: "Anywhere", want: job.count, range: undefined }] : []),
  ];

  const open = job.clips.find((c) => c.id === picked)?.id ?? job.clips[0]?.id;
  const steps = (
    <div className="steps">
      {job.steps.map((s) => (
        <div key={s.id} className={`step ${s.status}`}>
          <div className="step-head">
            <i className="dot" />
            {s.label}
          </div>
          <div className="step-detail">{s.detail ?? (s.status === "pending" ? "waiting" : s.status)}</div>
        </div>
      ))}
    </div>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <div className="chips" style={{ marginTop: 10 }}>
            <StatusPill job={job} />
            {job.source?.platform && <span className="pill">{job.source.platform}</span>}
            {job.source?.uploader && <span className="pill">{job.source.uploader}</span>}
            {job.source?.duration ? <span className="pill">{clock(job.source.duration)}</span> : null}
            <span className="pill">
              {job.clips.length} / {wanted} clips
            </span>
            {job.ranges.map((r) => (
              <span key={r.start} className="pill ok">
                {clock(r.start)}–{clock(r.end)} × {r.count}
              </span>
            ))}
            {job.source?.url && (
              <a className="pill" href={job.source.url} target="_blank" rel="noreferrer">
                open source ↗
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Progress matters while it runs; afterwards it is only background. */}
      {job.status === "done" ? (
        <details className="fold small">
          <summary>How these clips were found</summary>
          {steps}
        </details>
      ) : steps}

      {job.error && (
        <div className="result err" style={{ marginTop: 18 }}>
          {job.error}
        </div>
      )}

      {groups.map((g) => {
        const clips = job.clips.filter((c) => sameRange(c.range, g.range));
        return (
          <div key={g.key} className="section">
            {(groups.length > 1 || g.range) && <h2>{g.title}</h2>}
            {clips.length === 0 ? (
              <div className="empty">{live(job) ? "Clips appear here as soon as each one is rendered." : "No clips."}</div>
            ) : (
              <nav className="rail" aria-label={g.title}>
                {clips.map((c) => (
                  <a key={c.id} href={`#clip-${c.id}`} className={c.id === open ? "on" : ""} aria-current={c.id === open ? "true" : undefined}
                    onClick={(e) => { e.preventDefault(); window.history.replaceState(null, "", `#clip-${c.id}`); setPicked(c.id); }}>
                    <img src={`/media/${job.id}/${c.edit?.poster ?? c.poster}`} alt="" />
                    <span className="rail-text">
                      <b>{c.edit?.story ?? `Clip ${c.id}`}</b>
                      <span className="muted">{c.id} · {clock(c.start)}</span>
                      <span className={isWorking(c.edit) ? "state busy" : c.edit?.status === "error" ? "state err" : c.edit?.video ? "state ok" : "state"}>
                        {isWorking(c.edit) ? "Editing…" : c.edit?.status === "error" ? "Edit failed" : c.edit?.video ? "Edited" : "Not edited"}
                      </span>
                    </span>
                  </a>
                ))}
              </nav>
            )}
          </div>
        );
      })}

      {job.clips.map((c) => (
        <ClipCard key={c.id} jobId={job.id} clip={c} youtube={youtube} editable={!live(job)} active={c.id === open} onEdit={async () => setJob((await load(job.id)) ?? job)} />
      ))}
    </>
  );
}

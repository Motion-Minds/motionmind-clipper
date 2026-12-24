"use client";
import { useRef } from "react";

/** A small menu for the actions nobody needs all the time. Closes after a choice, on Escape and when focus leaves. */
export function Menu({ label, children }: { label: string; children: React.ReactNode }) {
  const root = useRef<HTMLDetailsElement>(null);
  const close = () => root.current && (root.current.open = false);
  return (
    <details ref={root} className="menu"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !root.current?.open) return;
        close();
        root.current.querySelector("summary")?.focus();
      }}>
      <summary className="btn small">{label} <span aria-hidden>▾</span></summary>
      <div className="menu-list" onClick={close}>{children}</div>
    </details>
  );
}

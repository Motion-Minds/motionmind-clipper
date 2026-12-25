import { spawn } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  /** Raw stdout chunks (binary-safe); stdout is then not collected. */
  onStdout?: (chunk: Buffer) => void;
  /** Called with each complete stdout/stderr text line. */
  onLine?: (line: string) => void;
  /** Kill the command (and its children) and reject after this many milliseconds. */
  timeoutMs?: number;
}

/** The command ran longer than `timeoutMs`. */
export class TimeoutError extends Error {}

/** Run a command; resolves with stdout/stderr text, rejects with the stderr tail on a non-zero exit. */
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ stdout: string; stderr: string }>();
  // windowsHide: the detached worker has no console, so each child would otherwise open its own window.
  const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let timedOut = false;
  const timer = opts.timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        // yt-dlp.exe runs its real process as a child, which a plain kill leaves behind on Windows.
        if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        else child.kill();
      }, opts.timeoutMs)
    : undefined;
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let partial = "";
  const lines = (chunk: Buffer) => {
    if (!opts.onLine) return;
    partial += chunk.toString("utf8");
    const parts = partial.split(/\r?\n|\r/);
    partial = parts.pop() ?? "";
    for (const line of parts) if (line) opts.onLine(line);
  };
  child.stdout.on("data", (chunk: Buffer) => {
    if (opts.onStdout) opts.onStdout(chunk);
    else out.push(chunk);
    lines(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    err.push(chunk);
    lines(chunk);
  });
  child.on("error", (e) => {
    clearTimeout(timer);
    reject(new Error(`${cmd}: ${e.message}`));
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    if (timedOut) return reject(new TimeoutError(`${cmd} took longer than ${Math.round(opts.timeoutMs! / 1000)} s`));
    const stdout = Buffer.concat(out).toString("utf8");
    const stderr = Buffer.concat(err).toString("utf8");
    if (code === 0) resolve({ stdout, stderr });
    else reject(new Error(`${cmd} exited with ${code}: ${stderr.trim().split("\n").slice(-4).join(" | ")}`));
  });
  return promise;
}

/** Whether `cmd` is on the PATH (`where` on Windows, `which` elsewhere). */
export async function has(cmd: string): Promise<boolean> {
  try {
    await run(process.platform === "win32" ? "where" : "which", [cmd]);
    return true;
  } catch {
    return false;
  }
}

/** Homebrew keeps ffmpeg-full off the PATH, and its regular ffmpeg leaves some filters out. */
const FFMPEGS = ["ffmpeg", "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg", "/usr/local/opt/ffmpeg-full/bin/ffmpeg"];

/** An ffmpeg that has `filter`: the one on the PATH, else Homebrew's ffmpeg-full. */
export async function findFfmpeg(filter: string): Promise<string | undefined> {
  for (const ffmpeg of FFMPEGS) {
    try {
      const { stdout } = await run(ffmpeg, ["-hide_banner", "-filters"], { timeoutMs: 20_000 });
      if (stdout.split("\n").some((line) => line.trim().split(/\s+/)[1] === filter)) return ffmpeg;
    } catch {
      // Not installed: try the next one.
    }
  }
  return undefined;
}

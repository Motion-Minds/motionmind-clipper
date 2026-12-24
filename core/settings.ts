// $CLIPPER_HOME/settings.json: choices that hold for the whole app.
import fs from "node:fs";
import path from "node:path";
import { HOME } from "./jobs.ts";

export interface Settings {
  /** Let Claude read clips before they are edited. Sends frames, speech and chat to Anthropic and costs money, so off until chosen. */
  ai: boolean;
}

const FILE = path.join(HOME, "settings.json");

export function readSettings(): Settings {
  try {
    return { ai: (JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Settings>).ai === true };
  } catch {
    return { ai: false };
  }
}

export function saveSettings(change: Partial<Settings>): Settings {
  const next = { ...readSettings(), ...change };
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return next;
}

/** Only the user's own API key counts. Other Anthropic credentials in the environment (a coding agent that started this server
 *  passes its session token on) belong to something else and are never used. */
export const aiReady = (): boolean => !!process.env.ANTHROPIC_API_KEY;

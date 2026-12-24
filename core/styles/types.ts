// The editing model (DESIGN.md §3.8). A style turns a clip into a list of events; the renderer only knows events, so a
// new style is one file with a plan() function. No Node imports: the browser uses these types and labels too.
import type { SubtitleCue } from "../jobs.ts";

/** What the virtual camera shows: the whole frame, a closer look at the game, the streamer's face, or the whole
 *  picture shrinking away into black. */
export const VIEWS = ["wide", "game", "face", "away"] as const;
/** say = captions; aside = sticks to the head; action = *what happens*; title = meme heading; card = words on black. */
export const TEXTS = ["say", "aside", "action", "title", "card"] as const;
export const EFFECTS = ["flash", "red", "bw", "shake", "stretch", "pink", "dark", "black"] as const;
export const SOUND_NAMES = ["whoosh", "pop", "boom", "ding", "riser", "tick", "snap", "crow", "scratch", "drone", "alert", "huh", "love", "shock", "violin", "shutter", "faaah", "thud", "awkward", "getout", "dexter"] as const;
export const MARKS = ["ring", "lens", "alert", "question"] as const;
export type View = (typeof VIEWS)[number];
export type TextKind = (typeof TEXTS)[number];
export type Effect = (typeof EFFECTS)[number];
export type Sound = (typeof SOUND_NAMES)[number];
export type Mark = (typeof MARKS)[number];

/** Times are clip seconds (the original clip, before cuts). */
interface Span {
  t: number;
  end: number;
}
export type EditEvent =
  | (Span & { type: "camera"; view: View; /** Extra zoom on top of the view, 1 = none. */ zoom?: number; /** "game" only: what to look at, 0–1 of the source picture. */ x?: number; y?: number })
  | (Span & { type: "text"; kind: TextKind; text: string })
  /** A viewer's chat message; never with a name. */
  | (Span & { type: "chat"; text: string })
  | (Span & { type: "effect"; effect: Effect })
  /** A picture from the user's memes folder. */
  | (Span & { type: "image"; file: string })
  | (Span & { type: "sound"; sound: Sound })
  /** The same files as background music: repeated for the whole span, lower while he talks. */
  | (Span & { type: "music"; sound: Sound })
  /** Points at something in the game; x and y are 0–1 of the source picture. */
  | (Span & { type: "mark"; shape: Mark; x: number; y: number })
  /** No sound from the clip: the silence after a joke that fell flat, or before a scare. */
  | (Span & { type: "quiet" })
  /** The voice squeaky. */
  | (Span & { type: "voice" })
  /** The clip stops at `t` for `end - t` seconds, on its last frame or on black, with a title or card. */
  | (Span & { type: "freeze"; look: "still" | "bw" | "black"; text?: string })
  /** Leave this part out. */
  | (Span & { type: "cut" });

export interface StyleContext {
  /** Clip length, seconds. */
  duration: number;
  /** Speech with the user's corrections and masking applied. */
  phrases: SubtitleCue[];
  /** Loudness per 0.05 s, 0–1 of the clip's loudest. */
  energy: number[];
  /** The clip's peak, clip seconds. */
  peak: number;
  /** Whether a streamer's face was found. */
  face: boolean;
  /** Short chat messages, clip seconds of when they were sent. */
  chat: { t: number; text: string }[];
  /** What happens in the clip and why it is funny or scary; from a person or an agent, else read from the speech. */
  moments?: Moment[];
}

export const MOMENTS = {
  start: "He begins something (\"let's go\", \"kita coba\"): snap zoom with a whoosh",
  name: "The name of the game, a place or a person: finger snap and a title",
  garing: "A joke that falls flat: all sound stops, three crows, the face slowly stretches",
  laugh: "He laughs: the face stretches with it, ends in a flash",
  chat: "He reads or answers viewers: their messages pop up",
  awkward: "Embarrassing on its own: the picture shrinks into black under a title that says what it is",
  explain: "He explains or shows something: squeaky voice, magnifier on it",
  fast: "He rattles something off: squeaky voice",
  realise: "It dawns on him: stretch, record scratch, cut to black",
  meanwhile: "A jump elsewhere, or a contrast with what he just said: words on black",
  notice: "He spots or asks about something: the camera goes there, with a ring, \"!\" or \"?\"",
  tense: "Something is about to happen: slow push, dark edges, a drone, then silence",
  shock: "The scare: first what he sees, then his face, red and shaking",
  sad: "Regret or defeat: slow and black and white",
  romance: "He flirts or dreams: pink",
  aside: "A short remark: the words stick to his head",
  freeze: "The picture stops under a title: the punchline",
  backsound: "Music under a longer stretch, over other moments; it stops dead where the mood turns",
  outro: "The last second: his face is pulled apart sideways and a voice throws us out",
} as const;
export type MomentKind = keyof typeof MOMENTS;
export interface Moment {
  kind: MomentKind;
  t: number;
  end: number;
  /** Title, card or remark. */
  text?: string;
  /** Viewers' messages, for "chat". */
  lines?: string[];
  /** What to look at, 0–1 of the source picture. */
  x?: number;
  y?: number;
  mark?: Mark;
  /** The music of a backsound, or another sound for a freeze, an aside or an outro. */
  sound?: Sound;
  /** The reason for this moment, shown to the user. */
  why?: string;
}

export interface Style {
  id: string;
  label: string;
  about: string;
  plan(ctx: StyleContext): EditEvent[];
}

export const STEP = 0.05;

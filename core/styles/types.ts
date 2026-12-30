// The editing model (DESIGN.md §3.8). A style turns a clip into a list of events; the renderer only knows events, so a
// new style is one file with a plan() function. No Node imports: the browser uses these types and labels too.
import type { SubtitleCue } from "../jobs.ts";

/** What the virtual camera shows: the whole frame, a closer look at the game, the streamer's face, or the whole
 *  picture shrinking away into black, or the game above his face. */
export const VIEWS = ["wide", "game", "face", "away", "split"] as const;
/** say = captions; aside = sticks to the head; action = *what happens*; title = meme heading; card = words on black;
 *  note = the editor's dry footnote; message = a viewer's message on a card; context = what happened before;
 *  caption = under a framed picture; lyric = remark on a song; banner = white bar of a repost; quote = big words over the picture;
 *  other = what somebody else says; swarm = one of many viewers saying the same. */
export const TEXTS = ["say", "aside", "action", "title", "card", "note", "message", "context", "caption", "lyric", "banner", "quote", "other", "swarm"] as const;
export const EFFECTS = ["flash", "red", "bw", "shake", "stretch", "pink", "dark", "black", "rage", "old", "blur",
  // Drawn by core/looks.py.
  "frame", "memory", "ghost", "epic", "threat", "glory", "fried", "formulas", "sweat", "loading", "confused", "green", "rays"] as const;
export const SOUND_NAMES = ["whoosh", "pop", "boom", "ding", "riser", "tick", "snap", "crow", "scratch", "drone", "alert", "huh", "love", "shock", "violin", "shutter", "faaah", "thud", "awkward", "getout", "dexter", "silly"] as const;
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
  | (Span & { type: "music"; sound: Sound; /** Nothing else is heard: as loud as the voice. */ solo?: boolean })
  /** Points at something in the game; x and y are 0–1 of the source picture. */
  | (Span & { type: "mark"; shape: Mark; x: number; y: number })
  /** No sound from the clip: the silence after a joke that fell flat, or before a scare. */
  | (Span & { type: "quiet" })
  /** The voice squeaky. */
  | (Span & { type: "voice" })
  /** The clip stops at `t` for `end - t` seconds, on its last frame, blurred or on black, with words. */
  | (Span & { type: "freeze"; look: "still" | "bw" | "black" | "blur" | "rays"; text?: string; /** Music while it stands. */ sound?: Sound })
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
  rage: "He gets angrier with every sentence: his face turns red and jumps closer with each shout",
  message: "He reads one viewer's message aloud: the whole message on a card, his face blurred behind it",
  footnote: "The editor knows better: a small dry remark between asterisks, over whatever is on screen",
  context: "The joke needs something that happened earlier: one sentence on a blurred still, before the clip starts",
  old: "He tells something silly as if it were history, or remembers better days: old film",
  split: "Screen and face matter at the same time: the game above, his face below",
  excuse: "He keeps defending something nobody accepts, or apologises without meaning it: a small framed photo on black with the excuse under it",
  thinking: "He plans something stupid with great confidence: formulas drift over the picture, over silly music",
  epic: "He acts like a hero or a gangster, or the game takes itself very seriously: film bars, warm light, sparks",
  threat: "He threatens somebody, or drops an insult like a villain: black and white, lightning beside his face",
  sing: "He sings, badly or with strange words: his picture pale and see-through like an old music video, with a dry remark",
  flashback: "He tells what happened earlier, or the clip looks back: the picture small, pale and dim",
  glory: "He is proud of something or it is truly beautiful: strong colours and a rainbow around it",
  fried: "He says something so stupid or cursed that the picture breaks: burnt colours, right on that word",
  nervous: "He is in danger or caught, and tries to stay calm: sweat runs down his face",
  stuck: "He is asked something and nothing comes: a loading bar over his head that stops at 95 percent",
  confused: "He does not understand at all what is happening: question marks all around his head",
  swarm: "Many viewers say the same thing at once: their messages pile up over the blurred game",
  approve: "Something is granted, chosen or passed, best several times in a row: a green flash with a ding",
  later: "Time passes: a coloured page with \"a moment later\"",
  banner: "The whole situation is the joke, as a repost: a white bar on top with one ironic line, over whatever is on screen",
  inside: "He smiles, but is not fine: black and white, and what he really thinks small on his forehead",
  disaster: "Something is destroyed or lost at once: white flash, a hit, then silence on the damage",
  quote: "He says a line worth remembering, or imitates somebody: the sentence big between quotation marks",
  other: "Somebody else speaks: a character, a friend, a voice on the line. Their words in green, high on the picture",
  backsound: "Music under a longer stretch, over other moments; it stops dead where the mood turns",
  outro: "The last second: his face is pulled apart sideways and a voice throws us out",
} as const;
export type MomentKind = keyof typeof MOMENTS;
export interface Moment {
  kind: MomentKind;
  t: number;
  end: number;
  /** Title, card, remark, footnote, context or the message he reads. */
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

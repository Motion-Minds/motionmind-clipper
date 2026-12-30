# MotionMind Clipper: design (v0.1)

This document describes what is built and working. Usage is in [README.md](README.md).

## 1. What it does

Input: a stream VOD as a link (YouTube, TikTok, anything yt-dlp reads) or a video file. Output: vertical 1080×1920
clips of the strongest moments, each with its subtitles as `.srt` and `.txt`. The user asks for N clips anywhere and,
optionally, M clips from each of several time ranges (e.g. a boss fight). Detection is game-agnostic: it uses only the
stream's audio, the picture and what is said.

## 2. Architecture

```mermaid
flowchart LR
  UI["Next.js UI<br/>app/, components/"] -- "POST /api/jobs, /api/upload" --> JOBS[("$CLIPPER_HOME/jobs/&lt;id&gt;/<br/>job.json + files")]
  UI -- "starts" --> W["worker process<br/>node core/cli.ts run &lt;id&gt;"]
  W -- "writes progress, clips" --> JOBS
  UI -- "polls GET /api/jobs/&lt;id&gt;<br/>serves /media/…" --> JOBS
  CLI["CLI<br/>node core/cli.ts new / run / clips"] --> W
```

- **One folder per job**, `job.json` is the single source of truth (status, steps with progress text, clips). The
  worker rewrites it atomically (temp file + rename); the UI only reads it, except subtitle edits and queued
  edit styles on finished jobs. Those and the edits worker take turns through `job.lock` (`withJobLock`).
- **The worker is a separate, detached Node process** (Node's type stripping runs `core/*.ts` directly), so a job
  survives page reloads and does not block the UI server.
- **External tools**: ffmpeg/ffprobe for everything audio/video, yt-dlp for links, faster-whisper (or openai-whisper) for speech. No
  model or service is bundled; without whisper, clips have no subtitles.
- **Local request boundary**: `proxy.ts` rejects non-loopback `Host` values (DNS rebinding) and foreign origins /
  cross-site browser fetches before pages, APIs or media routes run. CLI clients without browser headers still
  work. This is defense in depth for the loopback-only server, not authentication or a sandbox.

Code map:

| File | Role |
|---|---|
| `core/jobs.ts` | job model, `job.json` read/write, `$CLIPPER_HOME` |
| `core/pipeline.ts` | the five steps, agent windows (`renderWindows`) |
| `core/signals.ts` | per-second signals, recurring screens, peaks |
| `core/audience.ts` | viewer data of a link: "most replayed" graph, chat reactions per second |
| `core/transcribe.ts`, `core/transcribe.py` | finding a speech engine, words of the wanted regions, cache |
| `core/words.ts` | `words.txt` parsing, checks, Whisper prompt, keyword matching, caption cleaning |
| `core/captions.ts`, `core/cues.ts` | words → subtitle lines, `.srt` / `.txt` |
| `core/subtitles.ts` | saving edited subtitles |
| `core/range.ts`, `core/format.ts` | time ranges, time formatting/parsing |
| `core/worker.ts`, `core/cli.ts` | starting the worker, command line |
| `proxy.ts`, `tests/local-access.test.ts` | loopback / origin boundary and its regression checks |
| `tests/captions.test.ts` | hyphenated words and masking in subtitle text |
| `core/styles/` | edit styles: event types, one file per style, speech → short phrases |
| `core/edit.ts` | queue, plan and render the edited version of a clip |
| `core/timeline.ts`, `core/ass.ts` | cuts → output time; events → on-screen text |
| `core/editor.py` | face finding, sound effects, virtual camera and effects (numpy, OpenCV) |
| `tests/styles.test.ts` | meme plan, cuts, text layout, plan checks |
| `tests/highlights.test.ts` | viewer data parsing and how the score uses it |
| `tests/transcribe.test.ts` | word times, cache and progress with a stand-in engine |
| `tests/pipeline.test.ts` | CLI end to end on synthetic footage (file, windows, link via yt-dlp); CI on Ubuntu + Windows |

## 3. Pipeline

### 3.1 Download

- **Link**: `yt-dlp -J` for title, length, uploader, thumbnail. Every call gets this Node as JavaScript runtime
  (`--js-runtimes`, yt-dlp 2025.11.12 or newer) and the user's cookies file when there is one (`ytdlpArgs`).
  - Up to 10 min long: the whole video at ≤ 1080p is downloaded and used as the source.
  - Longer: only an audio track (`ba[ext=m4a]`) and a ≤ 160p video are downloaded for analysis; each picked clip is
    later downloaded alone at ≤ 1080p with `--download-sections`.
- **Viewer data** (links only, best effort): the "most replayed" graph from `yt-dlp -J`, and the live chat replay, fetched
  alongside the media for at most 10 min; edits do not try again after such a timeout. Kept are reaction counts per second and short plain messages
  (for chat bubbles in edit styles), never who wrote them.
- **File**: used in place (uploads are streamed to `jobs/<id>/source/`, never buffered in memory).
- Then: `audio.wav` (16 kHz mono) and `proxy-video.mp4` (5 fps, 256 px wide) for analysis.

### 3.2 Signals (every second)

From ffmpeg output, computed in Node, plus viewer data when the link has it.

| Signal | How |
|---|---|
| speech band | RMS dB after `highpass=300,lowpass=3400` |
| game band | max of RMS dB below 250 Hz and above 4 kHz (impacts, explosions, gunfire) |
| speech present | speech band above its 20th percentile + 6 dB and within 4 dB of the full-band level |
| voice | rolling z-score of the speech band, counted only where speech is present (mixed tracks: explosions also hit the speech band) |
| game | rolling z-score of the game band |
| motion | rolling z-score of ffmpeg's scene score (5 fps, 128 px) |
| recurring screens | a 64-bit difference hash of each second's frame; a second whose frame matches (Hamming ≤ 5) many seconds elsewhere in the video (≥ 12, or 0.4 % of its length, at least 30 s away) is a loading, respawn, title or menu screen |

Rolling z-scores use the median and MAD of a 5-minute window, so a loud game or a loud streamer is not "always a
highlight". Score per second = 0.5 voice + 0.3 game + 0.1 motion (voice and game clamped to 0…8, motion to 0…4, smoothed
over 3 s) + 0.6 chat (0…8) + 3 replay (0…1), and 0 on recurring screens.

| Viewer signal | How |
|---|---|
| chat | laughing or shocked messages ("wkwk", "kaget", 😂 …) in the 3–23 s after each second, against the 10-minute mean |
| replay | YouTube's "most replayed" value above the video's own median; the first 2 % is ignored, since everybody plays it |

Checked on three Indonesian streams (58–115 min, December 2026): mean "most replayed" percentile of the top 5 peaks, where
random picks give 50. The weights were chosen on these same streams, and the last row is scored on data it also uses.

| Score | Mean percentile |
|---|---|
| v0.1 formula (0.2 motion, no viewer data) | 63 |
| this formula without viewer data (e.g. a local file) | 63 |
| + chat reactions | 82 |
| + chat reactions + replay | 88 |

Plain chat volume did not help (60), so only reactions count.

### 3.3 Peaks

- The highest-scoring seconds, at least 60 s apart (20 s when the searched span is ≤ 15 min); per group, 4× the clips
  wanted (at least 8).
- **Death/round-end rule**: when a recurring screen starts within 12 s after a peak, the peak moves back to the
  strongest voice + game burst in the 40 s before it (the moment happens before the loading screen, not on it).
  It stays when viewer data clearly favours the peak itself.
- **Groups**: each time range is searched on its own; the "anywhere" search ignores seconds inside any range.

### 3.4 Transcription

faster-whisper (`small`, language `id` by default) with word timestamps, only around the strongest peaks
(peak − 12 s … + 38 s, all a clip can cover, merged where they overlap; 2× the clips wanted per group, at least 3). The prompt is built from
the word list (names first, then excitement words). Results are cached per region.

One Python process loads the model once and does all regions, on an NVIDIA GPU when that works, else on the CPU, always
with int8 weights (half precision breaks on GTX 16-series cards). Parts without speech are skipped. Over screams and game
noise Whisper can get stuck repeating a phrase and lose the rest of its window, so windows are 10 s instead of 30 s, with
a length limit and a light repetition penalty; what still repeats more than 4 times is cut to 4. Without faster-whisper,
the `whisper` command of openai-whisper is used, one region at a time.

### 3.5 Picking clips

- **Window**: peak − 10 s … + 8 s; extended while speech continues (next word within 1 s, 45 s maximum), plus 1.5 s
  of reaction; the start never cuts a word; at least 15 s.
- **Score**: the peak's score, + 10 % per excitement word from the word list in the window (at most + 30 %).
- **No overlaps**: ranges are picked first; clips never overlap each other, and clips "anywhere" never enter a range.
- Every clip keeps its reasons (e.g. `voice +2.9σ`, `words: mati`, `moved back from 0:28:38`). The UI shows them in
  plain words (`core/reasons.ts`: "Voice much louder than usual") with the stored reason as the tooltip; the score is
  tooltip-only.

### 3.6 Cut and render

- Source: the local file or the downloaded section.
- Video: 1080×1920 "fit-blur": the whole frame scaled into the middle over a blurred, darkened copy that fills the
  frame; 30 fps, H.264 CRF 20.
- Audio: two-pass `loudnorm` to −14 LUFS, true peak −1.5 dB, AAC 160 kb/s.
- Poster: the frame at the peak.

### 3.7 Agent windows

`node core/cli.ts clips <job> "H:MM:SS-H:MM:SS|why" …` replaces a finished job's clips with exact windows: the
windows are transcribed, downloaded and rendered the same way; the note becomes the first reason. For moments a
person or an agent picked from the video itself.

### 3.8 Edit styles

A clip can get an edited version next to the plain one. A **style** (`core/styles/<id>.ts`) only plans: it gets the speech,
loudness, peak, chat and whether a face was found, and returns a list of **events** in clip time. The renderer knows events,
not styles, so a new style is one file plus a line in `core/styles/index.ts`.

| Event | What it does |
|---|---|
| `camera` | `wide` (whole frame over a blurred copy), `game` (close-up, optionally towards a spot), `face` (fills the screen, follows the head), `away` (the picture shrinks into black); moves snap in 0.24 s with motion blur |
| `text` | `say` captions, `aside` (sticks to the head), `action` (\*sneaks\*), `title` (Impact on white, top), `card` (words on black) |
| `chat` | a viewer's message, no name |
| `effect` | `flash`, `red`, `bw`, `shake`, `stretch` (pulled apart sideways only), `pink`, `dark`, `black` |
| `mark` | `ring`, `lens` (magnifies and lights), `alert` (!), `question` (?) on a spot of the source picture |
| `image` | a picture from `$CLIPPER_HOME/memes` |
| `sound` | `whoosh`, `pop`, `boom`, `ding`, `riser`, `tick`, `snap`, `crow`, `scratch`, `drone`, `alert`, `huh`, `love`, `shock`, `violin`, `shutter`, `faaah`, `thud`, `awkward`, `getout`, `dexter`, `silly`: made in code, or the user's `$CLIPPER_HOME/sounds/<name>.mp3` (silence around it is trimmed, loudness matched to the voice) |
| `music` | one of those sounds as background music: repeated, lower while he talks, stops dead |
| `quiet`, `voice` | no sound from the clip; the voice squeaky |
| `freeze` | the clip stops for a while, on its last frame or on black, with a title; at the very start (or right after a cut) it moves 0.1 s on, so there is a frame to hold |
| `cut` | leaves that part out |

**Moments.** The meme style never adds an effect because it is time for one. The clip is first read as a row of moments
(`MOMENTS` in `core/styles/types.ts`), and each kind is told in its own way (`tell` in `core/styles/meme.ts`). The
vocabulary comes from a Drazen Kanzen "EXE" edit; times are in that video.

| Moment | Why | How | Seen at |
|---|---|---|---|
| `start` | he begins something ("let's go", "kita coba") | snap zoom to the face, whoosh | 0:01 |
| `name` | this is the game, place or person | finger snap, flash, title | 0:04 |
| `garing` | the joke falls flat | **all sound stops**, three crows, the face slowly widens | 0:08–0:12 |
| `laugh` | he laughs | the face widens with it, ends in a flash | 0:13–0:15 |
| `chat` | he reads or answers viewers | exactly those messages, one tick each | 0:16, 0:40, 2:33 |
| `aside` | a short remark | words stick to his head | 0:18 |
| `awkward` | embarrassing on its own | the picture shrinks into black under a title naming it | 0:27–0:31 |
| `explain` / `fast` | a how-to, or rattling something off | squeaky voice, magnifier | 0:43–0:47 |
| `realise` | it dawns on him | stretch, scratch, cut to black and silence | 0:58 |
| `meanwhile` | contrast with what was just said | words on black | 0:59 |
| `notice` | he spots or asks about something | the camera goes there: ring, ! or ? | 3:09, 3:28, 4:18 |
| `tense` | something is coming | slow push, dark edges, drone, then a hole of silence | 5:00 |
| `shock` | the scare | first what he sees, **then** his face in red | 1:20 |
| `sad` | regret, defeat | slow, black and white | 10:42, 12:27 |
| `backsound` | he studies something suspicious | music under several moments, cut off right before the turn | user |
| `outro` | the clip is over | his face pulled apart, "GET OUT" | user |
| `rage` | angrier with every sentence | a step closer per sentence, redder and redder | |
| `message` | he reads one message aloud | the message on a card, his face blurred behind it, no captions | |
| `footnote` | the editor knows better | a small dry line between asterisks, over other moments | |
| `context` | the joke needs what came before | one sentence on a blurred still where the clip starts, over silly music | |
| `old` | silly told as history | old film | |
| `split` | screen and face both matter | game above, face below | |
| `excuse` | he keeps defending what nobody accepts, or says sorry without meaning it | A small framed photo of him on black, the excuse under it ("DIUPGRADE GAIS") | |
| `thinking` | he plans something stupid with great confidence | Formulas drift over the picture | |
| `epic` | he acts like a hero or gangster, or the game takes itself very seriously | Film bars, warm light, sparks | |
| `threat` | he threatens somebody, or insults like a villain | Black and white, lightning beside his face | |
| `sing` | he sings, badly or with strange words | Pale and see-through like an old music video, "*emang gitu liriknya*" | |
| `flashback` | he tells what happened earlier, or the clip looks back | The picture small, pale and dim | |
| `glory` | he is proud of what he made, or it is truly beautiful | Strong colours, a rainbow around it | |
| `fried` | he says something so stupid that the picture breaks | Burnt colours, exactly on that word | |
| `nervous` | he is in danger or caught, and tries to stay calm | Sweat runs down his face | |
| `stuck` | he is asked something and nothing comes | A loading bar over his head that stops at 95% | |
| `confused` | he does not understand at all what is happening | Question marks all around his head | |
| `swarm` | many viewers say the same thing at once | Their messages pile up, faster and faster, over the blurred game | |
| `approve` | something is granted or passed, best several times in a row | A green flash each time | |
| `later` | time passes | A coloured page: "beberapa saat kemudian…" | |
| `banner` | the whole situation is the joke | A white bar on top like a repost, with one ironic line; the clip runs on under it | |
| `inside` | he smiles, but is not fine | Black and white, "*help*" small on his forehead | |
| `disaster` | something is destroyed or lost at once | White flash, a hit, then silence on the damage; a title after a second | |
| `quote` | he says a line worth remembering, or imitates somebody | The sentence big between quotation marks | |
| `other` | somebody else speaks: a character, a friend | The camera goes there, the words in green, high on the picture | |
| `freeze` | the punchline | the picture stops under a title | 8:02 |

- **Claude reads the clip** (`core/reader.ts`), when the user switched that on (`$CLIPPER_HOME/settings.json`, off by
  default) and there is an Anthropic API key. It gets up to 40 brightened frames (784 px wide), loudness per second, the
  speech and the chat of that clip, without names, and answers in a fixed JSON shape: the story in one sentence, moments
  that each carry a reason (`why`, shown in the UI), and corrections of misheard speech. It never returns effects. The
  answer is checked (`useReading`): chat lines nobody wrote, unknown kinds and overlaps are dropped. Roughly $0.10 per clip;
  the estimate is stored as `edit.cost`. If it fails, the rules below take over and the edit carries a `note`.
- **Without Claude**: `core/styles/moments.ts` finds the ones that words, loudness and chat give away. Irony and
  jokes that need the picture take someone who understands the clip: `cli.ts brief <job> <clip>` prints speech, chat and
  the vocabulary, and `cli.ts moments <job> <clip> meme <file.json>` renders the answer (it may also correct the speech).
- **Stories are kept.** Rendering again plans from the same story. A story that is replaced or whose edit is removed moves to
  `clip.stories` (the last 20) and can be brought back. What fits when is collected in [docs/EDIT-CONTEXTS.md](docs/EDIT-CONTEXTS.md).
- **Run**: `PUT …/clips/<id>/style` queues, one `cli.ts edits <job>` worker per job renders the queue. State and plan are in
  `clip.edit`. The user can change the plan and render again; the plain clip is never touched. When the worker dies, the UI
  gets its edits as failed (`withDeadEdits`), so they can be started again.
- **Text** needs an ffmpeg with libass: the one on the `PATH`, else Homebrew's `ffmpeg-full` (`findFfmpeg`).
- **Speech on screen**: the user's edited subtitles, else the corrections of Claude or an agent, else Whisper's words. The word
  list (`[koreksi]`, `[sensor]`) is applied to it, and to the titles and chat lines of a story.
- **Source**: the clip in full quality, `clips/<id>/source.*` for links (downloaded again for older clips).
- **Face**: OpenCV's Haar detector once per second; the spot found in the most frames (at least 35 %) is the facecam, so faces
  in the game do not count. Without one, styles use the game close-up.
- **Head**: for `aside` the face is searched ten times per second around the facecam, bridged and smoothed.
- **Between moments** the camera only follows who matters: his face while he talks, the game while he plays. Silences
  outside moments are cut to 1 s. Captions have at most 3 words; words Whisper gives under 0.2 are left out.

## 4. Subtitles

- Raw Whisper words are stored per clip and never changed.
- Lines: ≤ 7 words, ≤ 3.2 s, split at pauses > 0.6 s and sentence ends. Hyphenated words ("cepet-cepet"), which
  Whisper splits, are joined first.
- `.srt`: the lines with the word list's `[koreksi]` then `[sensor]` applied. `.txt`: clip time, source time and the
  verbatim text, unsure words (probability < 0.5) as `(?word)`.
- **Editing** (finished jobs): lines can be retyped, retimed, deleted and added in the UI; saved lines live in
  `clip.cues` and rewrite both files. "Reset to Whisper" removes them.

## 5. Word list (`words.txt`)

Plain text so it can be edited without JSON. `defaults/words.txt` ships with the app;
`$CLIPPER_HOME/words.txt` is the user's own and is added on top (created on first run, editable in the UI).

```text
# comment
[seru]
walaah
mati meneh
[nama]
Fader
[koreksi]
Tentang mati => Tetep mati
[sensor]
anjing
```

| Section | Used for |
|---|---|
| `[seru]` | excitement words/phrases: keyword bonus when picking |
| `[nama]` | players, bosses, items: Whisper's vocabulary prompt |
| `[koreksi]` | `misheard => correct`, whole words, applied to the `.srt` |
| `[sensor]` | masked in the `.srt` (`anjing` → `anj*ng`); also counts as excitement |

One entry per line, case-insensitive matching, multi-word entries allowed. The UI rejects unknown sections, lines
above the first section and `[koreksi]` lines without `=>`.

## 6. Data

```text
$CLIPPER_HOME (default ~/MotionMindClipper)
├── words.txt
├── cookies.txt                  the user's cookies for yt-dlp, Netscape format (optional)
├── memes/, sounds/              the user's own pictures and sounds for edits (optional)
└── jobs/<id>/
    ├── job.json                 input, count, ranges, status, steps, source info, clips
    ├── worker.log
    ├── source/                  uploaded file, or the whole video for short links
    ├── .clipper/                audio.wav, proxies, signals.json, peaks.json, words.json, whisper/ cache
    └── clips/01/                video.mp4, poster.jpg, captions.srt, transcript.txt, clip.json, source.* and <style>-*.mp4 (edits)
```

## 7. Interfaces

| Surface | What |
|---|---|
| `/` | import: link or file, clips anywhere, time ranges (click-only H:MM:SS pickers bounded by the video length), word list modal, recent videos |
| `/j/<id>` | live steps, clips grouped by range, player, reasons, downloads, subtitles (raw or edited) |
| `POST /api/jobs` | `{url, count, ranges[], duration}` |
| `POST /api/upload?name&count&ranges&duration` | raw file body |
| `GET /api/jobs/<id>` | `job.json` |
| `GET /api/probe?url=` | title, length, thumbnail of a link |
| `GET/PUT /api/words` | the user's word list |
| `PUT /api/jobs/<id>/clips/<clip>/style` | `{style}` to make an edit, `{style, events}` to render a changed plan; `DELETE` removes it |
| `PUT /api/jobs/<id>/clips/<clip>/subtitles` | `{cues}` or `{cues: null}` to reset |
| `GET /media/<id>/…` | job files, with HTTP Range for seeking |
| CLI | `new <link\|file> [--count N] [--range H:MM:SS-H:MM:SSxN]…`, `run <id>`, `clips <id> "a-b\|note"…` |

## 8. Settings

| Variable | Default |
|---|---|
| `CLIPPER_HOME` | `~/MotionMindClipper` |
| `CLIPPER_WHISPER_MODEL` | `small` |
| `CLIPPER_DEVICE` | `auto` (NVIDIA GPU, else CPU) |
| `CLIPPER_PYTHON` | `.venv`, then `python` on `PATH` |
| `CLIPPER_LANGUAGE` | `id` |
| `CLIPPER_COOKIES` | `$CLIPPER_HOME/cookies.txt`, when it exists |

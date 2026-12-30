# MotionMind Clipper

**Turn long gaming VODs into vertical clips. Keep the processing on your machine.**

Import a recording or a YouTube / TikTok link, choose where to look, and export
1080 × 1920 clips with editable subtitle sidecars. No account or paid API key required.

**v0.1.0 · Alpha · MIT · Local, single-user app**

> Ready to experiment, not an automatic editor you can leave unchecked.
> Highlight selection is heuristic; review the picks and subtitles before publishing.

## A look inside

![MotionMind Clipper showing a completed job, vertical video player, selection reasons, and downloads](docs/assets/clips.png)

*Real UI, original synthetic test footage. This demo ran without Whisper; it demonstrates
the file → analysis → vertical export path, not subtitle accuracy or gaming highlight quality.*

### Plan your clips

![Animated UI walkthrough: select a local recording, adjust clip count, add a time range, and start processing](docs/assets/import-workflow.gif)

*Actual UI states, condensed into a looping walkthrough. No personal VODs, account data,
or third-party video footage are included in these assets.*

## What you can do

- **Import a link or file.** Links use [yt-dlp](https://github.com/yt-dlp/yt-dlp);
  recordings are streamed to disk rather than buffered in memory.
- **Choose clips anywhere, inside time ranges, or both.** For example, five clips
  from a stream plus three from a boss fight. Ranges cannot overlap; “anywhere” picks
  stay outside those ranges.
- **See why a moment was picked.** For YouTube links, the "most replayed" graph and laughing
  or shocked live-chat messages lead when available; voice, game-audio and motion peaks do the
  rest, and excitement words add a small bonus. Recurring loading/menu screens are suppressed.
- **Export vertical video.** H.264 / AAC MP4, 1080 × 1920 at 30 fps, full frame over
  a blurred background, with audio normalization targeting −14 LUFS.
- **Edit clips in a style.** *Meme* reads what happens (he starts something, a joke falls flat,
  he spots something, it scares him) and tells each moment its own way, silence included. Change any text, camera move or effect and render
  again; add your own pictures and sounds. The plain clip stays.
- **Keep every story.** Each edit shows its moments and why they are there. Rendering again keeps them, and a story you
  replace can be brought back. What fits when is collected in [docs/EDIT-CONTEXTS.md](docs/EDIT-CONTEXTS.md).
- **Claude finds the joke (optional).** Tick *Let Claude watch the clip* and it decides what the moments are, with a reason
  for each. This sends that clip's frames, speech and chat to Anthropic and costs about $0.10 per clip. It needs
  an Anthropic API key in `ANTHROPIC_API_KEY` (https://platform.claude.com) and is off by default.
- **Review and edit subtitles.** Click Whisper words to seek; edit, retime, add or
  delete subtitle lines. Download `.srt` / `.txt`, or reset edits to the original words.
- **Teach it your vocabulary.** A plain-text word list holds names, excitement phrases,
  transcription corrections and words to mask in captions.

## How it works

```mermaid
flowchart LR
  A["Recording or link"] --> B["Audio + low-res proxy"]
  B --> C["Find audio / motion / viewer peaks"]
  C --> D["Whisper near top peaks"]
  D --> E["Rank non-overlapping clips"]
  E --> F["Vertical MP4 + SRT + TXT"]
```

Whisper is optional: without it, transcription is skipped and subtitle files contain no
recognized speech. For links longer than ten minutes, Clipper analyzes audio and a low-resolution
proxy first, then downloads the selected sections at higher quality.
See [DESIGN.md](DESIGN.md) for the scoring rules, architecture and API.

## Quick start

Clone this repository using GitHub's **Code** menu, then open its directory in your terminal.

### 1. Install the tools

| Tool | Needed for |
| --- | --- |
| Node.js **22.18+** and npm | UI, CLI and background worker; native TypeScript execution |
| `ffmpeg` and `ffprobe` on `PATH` | All video/audio analysis and rendering |
| `yt-dlp` **2025.11.12+** on `PATH` | Importing links; not needed for local recordings. Older versions fail on every link |
| Python with `faster-whisper` | Optional local transcription (subtitles) |

On **macOS with Homebrew**:

```bash
brew install node ffmpeg yt-dlp
```

For subtitles, install [faster-whisper](https://github.com/SYSTRAN/faster-whisper) in a Python
environment inside this folder. Python 3.11 is a conservative choice:

```bash
brew install python@3.11
python3.11 -m venv .venv
.venv/bin/python -m pip install --upgrade faster-whisper
```

For edit styles, also install `numpy "opencv-python-headless<5"` in the same environment. On macOS they also need
Homebrew's `ffmpeg-full`, since its regular `ffmpeg` cannot draw text; Clipper finds it by itself:

```bash
brew install ffmpeg-full
```

Clipper finds `.venv` by itself; set `CLIPPER_PYTHON` to use another Python. The `whisper` command of
`openai-whisper` still works when `faster-whisper` is missing, but is much slower on a CPU.
The first transcription downloads the selected model; allow time and disk space for
the model, recordings, proxies and rendered clips.

On **Windows** (PowerShell):

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Gyan.FFmpeg -e
winget install --id yt-dlp.yt-dlp -e
```

Open a **new** terminal afterwards so the updated `PATH` is picked up, then check with
`node --version`, `ffmpeg -version` and `yt-dlp --version`. For subtitles:

```powershell
winget install --id Python.Python.3.11 -e
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade faster-whisper numpy "opencv-python-headless<5"
# Only with an NVIDIA graphics card (about 900 MB), several times faster:
.\.venv\Scripts\python.exe -m pip install nvidia-cublas-cu12
```

On Linux, install Node and FFmpeg using your preferred package manager, then follow
the upstream yt-dlp and faster-whisper installation instructions.

**Platform status:** macOS (Apple Silicon) is used day to day. CI runs the whole pipeline
(local file, exact windows, link download through yt-dlp; without Whisper) and renders one edit on Ubuntu
and Windows. Whisper transcription and real YouTube / TikTok downloads are not covered by CI.

### 2. Start Clipper

From the cloned repository:

```bash
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:4320**. For development, use `npm run dev` instead.
Optional UI fonts are not distributed; system fallbacks work out of the box.
See [font setup](public/fonts/README.md).

### 3. Make your first clips

1. Choose **Paste link** or **Upload file**, then select a source you have permission to use.
2. Set **Clips anywhere**. Add time ranges for specific fights, rounds or reactions;
   set “anywhere” to zero if you only want clips from those ranges.
3. Click **Find … clips**. The job page shows download, analysis, transcription,
   selection and rendering progress. Reloading the page does not stop the worker.
4. Review each clip, fix subtitles if needed, and download the MP4 and sidecars.

The requested count is a target, not a guarantee: short sources or too few
non-overlapping candidates can produce fewer clips.

## Command line

Run these commands from the repository root, with the same tools on `PATH`:

```bash
# Local recording
npm run clip -- new ./stream.mp4 --count 5

# Replace VIDEO_ID with a real video ID
npm run clip -- new "https://www.youtube.com/watch?v=VIDEO_ID" \
  --count 5 --range 1:00:30-1:11:00x3

# Re-run an existing job (replaces its current clip list)
npm run clip -- run JOB_ID

# Replace a finished job's clips with exact source-time windows
npm run clip -- clips JOB_ID \
  "1:01:36-1:02:12|boss appears" \
  "1:08:44-1:09:28|boss defeated"
```

Use the actual ID printed by the CLI in place of `JOB_ID`.
In PowerShell, write each command on one line (the trailing `\` is for macOS / Linux shells)
and use `.\stream.mp4` for a file in the current folder.
**`clips` replaces the job's existing clip directory, including subtitle edits.**
Copy exports you want to keep before re-rendering.

## Configuration and data

Export settings in the shell **before** starting the UI or CLI; detached workers inherit them:

```bash
export CLIPPER_HOME="$HOME/MotionMindClipper"
export CLIPPER_WHISPER_MODEL="small"
export CLIPPER_LANGUAGE="id"
npm start
```

In PowerShell:

```powershell
$env:CLIPPER_HOME = "$HOME\MotionMindClipper"
$env:CLIPPER_WHISPER_MODEL = "small"
$env:CLIPPER_LANGUAGE = "id"
npm start
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `CLIPPER_HOME` | `~/MotionMindClipper` | Job files, uploads, exports and your word list |
| `CLIPPER_WHISPER_MODEL` | `small` | Whisper model; larger models need more resources |
| `CLIPPER_DEVICE` | `auto` | `cuda`, `cpu`, or `auto`: the NVIDIA GPU when it works, else the CPU |
| `CLIPPER_PYTHON` | `.venv`, then `python` | Python that has `faster-whisper` |
| `CLIPPER_LANGUAGE` | `id` | Transcription language, e.g. `en` for English |
| `CLIPPER_COOKIES` | `cookies.txt` in `CLIPPER_HOME` | Cookies file for links that need a signed-in account |

**Links that need an account** (age-restricted, members-only, or "confirm you're not a bot"): export your browser's
cookies for that site in Netscape format, following the
[yt-dlp guide](https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp), and save them as
`~/MotionMindClipper/cookies.txt`. No restart is needed. yt-dlp uses the file for every link and also updates it, so
give it a copy of its own. Whoever has this file can use your account: never share or commit it, and delete it when you no
longer need it.

```text
~/MotionMindClipper/
├── words.txt                 Your vocabulary, created on first use
├── memes/                    Your PNG/JPG/WebP pictures for edits
├── sounds/                   Your sounds instead of the built-in ones: whoosh, pop, boom, ding, riser,
                              tick, snap, crow, scratch, drone, alert, huh, love, shock,
                              violin, shutter, faaah, thud, awkward, getout, dexter (.mp3/.wav)
└── jobs/<id>/
    ├── job.json              Source, progress, selection reasons and edits
    ├── worker.log            Background worker output
    ├── source/               Uploaded file or downloaded short video
    ├── .clipper/             Audio, proxies, signals and transcription cache
    └── clips/01/
        ├── video.mp4
        ├── poster.jpg
        ├── captions.srt
        ├── transcript.txt
        └── clip.json
```

Use **Edit word list** on the import page, or edit `words.txt` directly.
Your entries are added to [the defaults](defaults/words.txt); word-list changes apply to
future processing. The [format reference](DESIGN.md#5-word-list-wordstxt) explains each section.
There is no automatic storage cleanup; archive or remove finished job folders when no
worker is using them.

## Limits and safety

- **Heuristics, not semantic understanding.** Without viewer data (local files, other sites, brand-new
  streams) only sound and motion are left. They can miss a quiet clutch
  or overrate camera movement. Long, uniformly intense fights may not stand out.
  Constrain the search with ranges, or use exact CLI windows.
- **Subtitles need review.** Mixed game audio, names and overlapping voices can confuse
  Whisper. Subtitles are separate files, **not burned into the MP4**.
- **One layout.** Fit-blur preserves the source frame; it does not separately arrange
  a facecam and gameplay.
- **Local only, no authentication.** Start scripts bind to `127.0.0.1`; request guards
  reject non-loopback hosts and cross-origin browser requests. These are not a substitute
  for authentication or isolation. Do not deploy this on Vercel, a public server,
  a tunnel, a shared machine, or a reverse proxy.
- **Not a sandbox.** Clipper launches local media tools with your user permissions.
  Keep FFmpeg, yt-dlp and Whisper updated; use trusted inputs.
- **Network is still used.** Link imports contact the source platform; Whisper downloads
  model weights on first use. Media processing does not use a hosted inference API.
  Remote thumbnails may also be loaded by your browser.
- **Rights matter.** Only download, clip and publish material you own or have permission
  to use, and follow the source platform's terms. The code's MIT license does not grant
  rights to third-party recordings, fonts or model weights.

## Contributing

Small, focused issues and pull requests are welcome. Include the platform, Node and
media-tool versions, steps to reproduce, and expected vs. actual behavior.
Redact private URLs, local paths, transcripts and credentials from logs.
Do not attach copyrighted recordings without permission.

```bash
npm ci
npm run typecheck
npm test
npm run build
```

`npm test` needs `ffmpeg`, `ffprobe` and `yt-dlp` on `PATH`: besides the local request
boundaries and upload names, it runs the real CLI end to end on synthetic footage
(local file, exact windows, link download through a local HTTP server), under a data
folder with a space and a non-ASCII character. The edit renderer is tested when OpenCV and an ffmpeg with
libass are installed, and always in CI. CI runs all checks on Ubuntu and Windows,
Node 22.18 and 24. Highlight quality and Whisper are not covered; for processing
changes, also exercise a short recording you are allowed to share and inspect the output.
Keep job data, models, recordings, optional font files and personal word lists out of PRs.

For security problems, prefer GitHub's private vulnerability reporting if enabled.
Do not post credentials or working exploits in a public issue.

## Release notes · v0.1.0 alpha

- Local UI and CLI for heuristic highlight selection, time ranges and vertical exports.
- Optional Whisper transcription, word-list customization and subtitle editing.
- Publication hardening: loopback / origin guards, regression checks and GitHub Actions CI.
- Windows support: no console windows from the background worker, portable clip paths,
  encoding-safe yt-dlp downloads, retries for transient file locks and safe upload names.
  CI runs the end-to-end pipeline on Ubuntu and Windows; Whisper on Windows is not covered.

## License

[MIT](LICENSE) © 2026 Vinzzztty. External tools, models and optional fonts retain
their respective licenses. The README screenshots and GIF use original synthetic footage.

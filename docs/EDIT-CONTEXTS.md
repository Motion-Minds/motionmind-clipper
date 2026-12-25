# Edit contexts

What we have learned about *when* to use an effect. An effect is never added because it is time for one: first say what
happens in the clip and why it is funny, scary or awkward, then look up how that is told here.

This file is the memory of the meme style. **Add to it, do not replace it.** A test checks that every kind of moment in
`core/styles/types.ts` is described below, so a context cannot disappear unnoticed.

## Contexts

| Moment | When it fits | How it is told | Sound |
|---|---|---|---|
| `start` | He begins something: "let's go", "kita coba" | Snap zoom to his face | whoosh |
| `name` | The game, a place or a person is named | Flash and a title | finger snap |
| `garing` | A joke falls flat | Everything goes silent, his face slowly widens | crows, nothing else |
| `laugh` | He laughs | His face is pulled sideways with the laugh, ends in a flash | his own laugh |
| `chat` | He reads chat, chat warns him, or chat turns out to be right | Real messages pop up over his face | one tick each |
| `awkward` | Embarrassing on its own: he flirted with a ghost, died after three minutes | The picture shrinks into black under a title that names it | awkward chime, then crows |
| `explain` | He shows how something works | Magnifier on it | squeaky voice |
| `fast` | He rattles something off in a panic | Closer with every few words | squeaky voice |
| `realise` | It dawns on him | His face stretches, cut to black | record scratch |
| `meanwhile` | Contrast with what he just said | Words on black ("sementara itu…") | silence |
| `notice` | He spots or asks about something. `lens` for something small or hidden, `ring` for "this one", `question` when he asks, `alert` when somebody is there | The camera goes to it, with the mark on it | thud for suspicious things, huh for a question, alert for ! |
| `tense` | Something is about to happen | Slow push, dark edges, then a hole of silence right before it | drone, unless a backsound plays |
| `shock` | The scare | First what he sees, then his face, red and shaking | boom |
| `sad` | Regret or defeat | Slow, black and white | violin |
| `romance` | He flirts or dreams | Pink | love impact |
| `aside` | A short remark, or a reaction that needs no words | The words stick to his head | – |
| `freeze` | The punchline | The picture stops under a title ending in a colon: the picture is the answer | shutter, or shock for a face |
| `backsound` | He studies something suspicious or walks into trouble | Music under several moments; stops dead right before the scare | dexter |
| `outro` | The clip is over | His last face pulled apart sideways | "GET OUT" |

## Patterns that worked

- **False safety, then the truth.** Freeze on the harmless thing ("Cuma kursi :"), let the clip run half a second, freeze
  again on what is really there ("Bukan cuma kursi :").
- **He asks, the game answers.** "Can I go here?", silence, then the death screen under "Nggak boleh :".
- **Chat was right.** Show the warnings early, and the "I told you" after the scare.
- **Harmless cause.** After a big scream, shrink the picture and name what it was: "Kaget sama bajaj parkir :".
- **Text in the game that says the joke itself.** Put the magnifier on it: a "GET OUT" button, then the voice says it.

## Rules

- Every moment carries a `why`. If you cannot write one, leave the moment out.
- Chat lines are real messages from that stream, never invented.
- Do not caption words you cannot make out. Listen again first.
- The scare needs the silence before it. No sound may fill that hole.
- One backsound per clip, and it ends before the turn.
- Between moments the camera only follows who matters. Dead air is cut.

## Adding a context

1. Does it fit a moment above? Then add the situation to its row, or a line under *Patterns that worked*.
2. If it is told in a new way: add the kind to `MOMENTS` (`core/styles/types.ts`), tell it in `tell()`
   (`core/styles/meme.ts`), name it in `components/Story.tsx`, and add a row here.
3. A new sound: add its name to `SOUND_NAMES`, a level and a built-in fallback in `core/editor.py`. The file itself goes in
   `$CLIPPER_HOME/sounds`, not in the repository.

Use it on a clip: `node core/cli.ts brief <job> <clip>` prints speech, chat and the vocabulary;
`node core/cli.ts moments <job> <clip> meme <story.json>` renders `{ "story", "say", "moments" }`.
Rendering again keeps the story, and a story that gets replaced can be brought back in the app under *Earlier stories*.

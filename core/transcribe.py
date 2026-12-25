"""Transcribe parts of a WAV with faster-whisper (DESIGN.md 3.4). Run by core/transcribe.ts, once for all regions.

Usage: python transcribe.py job.json
job.json: {"audio", "model", "language", "prompt", "regions": [{"start", "end", "out"}]}
Writes one JSON per region in openai-whisper's shape ({"segments": [{"words": [...]}]}), times relative to the region.
Prints "device NAME" once, then "region N" before each region.
"""
import glob
import json
import os
import re
import sys
import sysconfig
import wave

import numpy as np

# On Windows, pip puts the CUDA libraries (nvidia-cublas-cu12) where the loader does not look.
if os.name == "nt":
    for folder in glob.glob(os.path.join(sysconfig.get_paths()["purelib"], "nvidia", "*", "bin")):
        os.environ["PATH"] = folder + os.pathsep + os.environ["PATH"]
        os.add_dll_directory(folder)

from faster_whisper import BatchedInferencePipeline, WhisperModel

RATE = 16000

# What Whisper writes when nobody talks: YouTube outros from its training data. Dropped only as a whole segment, and a
# plain "terima kasih" stays, since streamers really say that.
OUTRO = re.compile(
    r"^\W*(terima ?kasih( (kerana|karena|sudah|telah|untuk))* (menonton|menyaksikan)|thank(s| you) for watching|subtitles? by .*)\W*$",
    re.IGNORECASE,
)


def read(path, start, end):
    """Samples of a 16 kHz mono 16-bit WAV between two times, as floats."""
    with wave.open(path, "rb") as f:
        if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (RATE, 1, 2):
            raise SystemExit("expected a 16 kHz mono 16-bit WAV")
        f.setpos(min(f.getnframes(), int(start * RATE)))
        data = f.readframes(int((end - start) * RATE))
    return np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0


def load(name):
    """The model on an NVIDIA GPU when one works, else on the CPU."""
    wanted = os.environ.get("CLIPPER_DEVICE", "auto")
    if wanted != "cpu":
        try:
            # Not float16: half precision gives garbage on GTX 16-series cards.
            model = WhisperModel(name, device="cuda", compute_type="int8_float32")
            # Missing CUDA libraries only show up on first use.
            list(model.transcribe(np.zeros(RATE, dtype=np.float32), language="en")[0])
            print("device cuda", flush=True)
            return model
        except Exception as e:  # no GPU, no CUDA libraries, or not enough video memory
            if wanted == "cuda":
                raise
            print(f"no GPU: {e}", file=sys.stderr, flush=True)
    print("device cpu", flush=True)
    return WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=max(1, (os.cpu_count() or 4) // 2))


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        job = json.load(f)
    model = BatchedInferencePipeline(load(job["model"]))
    for i, region in enumerate(job["regions"], 1):
        print(f"region {i}", flush=True)
        segments, _ = model.transcribe(
            read(job["audio"], region["start"], region["end"]),
            language=job["language"],
            initial_prompt=job.get("prompt") or None,
            word_timestamps=True,
            condition_on_previous_text=False,
            # Skip parts without speech, where Whisper is slowest and invents text.
            vad_filter=True,
            # Over screams and game noise Whisper can get stuck repeating a phrase, and then loses the rest of its
            # window: 10 s windows with a length limit instead of 30 s keep that loss (and the time spent on it) small.
            chunk_length=10,
            max_new_tokens=100,
            repetition_penalty=1.1,
            batch_size=4,
        )
        out = [
            {
                "start": s.start,
                "end": s.end,
                "text": s.text,
                "words": [{"word": w.word, "start": w.start, "end": w.end, "probability": w.probability} for w in s.words or []],
            }
            for s in segments
            if not OUTRO.match(s.text)
        ]
        # Rename last, so a stopped run never leaves half a file in the cache.
        with open(region["out"] + ".part", "w", encoding="utf-8") as f:
            json.dump({"segments": out}, f, ensure_ascii=False)
        os.replace(region["out"] + ".part", region["out"])


main()

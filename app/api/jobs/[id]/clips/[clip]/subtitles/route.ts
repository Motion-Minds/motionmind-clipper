// PUT {cues: [{start, end, text}] | null} → save edited subtitles for one clip (null = back to Whisper's words).
import { withDeadEdits } from "@/core/edit.ts";
import { readJob } from "@/core/jobs.ts";
import { saveSubtitles } from "@/core/subtitles.ts";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string; clip: string }> }) {
  const { id, clip } = await params;
  const body = (await request.json().catch(() => ({}))) as { cues?: unknown };
  try {
    const saved = saveSubtitles(id, clip, body.cues ?? null);
    const job = readJob(id);
    return Response.json((job && withDeadEdits(job).clips.find((c) => c.id === clip)) ?? saved);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

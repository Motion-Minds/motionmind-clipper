// PUT {style, events?, fresh?, restore?} → render this clip in a style (see EditRequest). DELETE → remove the edited version.
import { queueEdit, removeEdit } from "@/core/edit.ts";
import { startWorker } from "@/core/worker.ts";

type Params = { params: Promise<{ id: string; clip: string }> };

export async function PUT(request: Request, { params }: Params) {
  const { id, clip } = await params;
  const body = (await request.json().catch(() => ({}))) as { style?: string; events?: unknown; fresh?: unknown; restore?: unknown };
  try {
    const queued = queueEdit(id, clip, String(body.style ?? ""), {
      events: body.events ?? undefined,
      fresh: body.fresh === true,
      restore: typeof body.restore === "string" ? body.restore : undefined,
    });
    if (queued.start) startWorker(id, "edits");
    return Response.json(queued.clip);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  const { id, clip } = await params;
  try {
    return Response.json(removeEdit(id, clip));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

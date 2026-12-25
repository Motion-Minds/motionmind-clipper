// GET → the user's own pictures for edits, and where to put them.
import { listMemes, MEMES, SOUNDS } from "@/core/edit.ts";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ files: listMemes(), folder: MEMES, sounds: SOUNDS });
}

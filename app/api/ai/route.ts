// GET → {ready, on}: whether Claude can be reached with a key, and whether the user lets it read clips. PUT {on} changes that.
import { aiReady, readSettings, saveSettings } from "@/core/settings.ts";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ready: aiReady(), on: readSettings().ai });
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { on?: unknown };
  return Response.json({ ready: aiReady(), on: saveSettings({ ai: body.on === true }).ai });
}

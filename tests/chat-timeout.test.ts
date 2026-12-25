// A chat replay that is too slow must not hold up every edit; a passing failure is tried again. Uses a stand-in yt-dlp.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fetchChat } from "../core/pipeline.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clipper chat-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

// Windows starts no script by the name "yt-dlp" without a shell.
test("a chat timeout is remembered, another failure is not", { skip: process.platform === "win32" ? "needs a shell script" : false, timeout: 20_000 }, async () => {
  const ytdlp = path.join(dir, "yt-dlp");
  const lines = path.join(dir, "chat-lines.json");
  const before = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${before}`;
  try {
    fs.writeFileSync(ytdlp, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await fetchChat("https://example.com/v", 60, dir);
    assert.ok(!fs.existsSync(lines), "no connection: try again next time");
    fs.writeFileSync(ytdlp, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
    await fetchChat("https://example.com/v", 60, dir, 300);
    assert.equal(fs.readFileSync(lines, "utf8"), "[]");
    fs.writeFileSync(lines, '[{"t":1,"text":"kaget"}]');
    await fetchChat("https://example.com/v", 60, dir, 300);
    assert.match(fs.readFileSync(lines, "utf8"), /kaget/, "messages from before stay");
  } finally {
    process.env.PATH = before;
  }
});

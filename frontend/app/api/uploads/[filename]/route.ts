import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

const UPLOADS_DIR = path.join(process.cwd(), "data", "uploads");

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".webm": "audio/webm",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".flac": "audio/flac",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;
  const safeName = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) {
    return NextResponse.json({ error: "Invalid filename." }, { status: 400 });
  }

  const filePath = path.join(UPLOADS_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }

  const ext = path.extname(safeName).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const fileStat = fs.statSync(filePath);
  const fileSize = fileStat.size;
  const rangeHeader = request.headers.get("range");

  // Support HTTP Range requests so browser <audio> seeking works smoothly
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? parseInt(match[2], 10) : fileSize - 1;
      const clampedEnd = Math.min(end, fileSize - 1);
      if (start >= 0 && start <= clampedEnd) {
        const buffer = Buffer.alloc(clampedEnd - start + 1);
        const fd = fs.openSync(filePath, "r");
        try {
          fs.readSync(fd, buffer, 0, buffer.length, start);
        } finally {
          fs.closeSync(fd);
        }
        return new NextResponse(buffer, {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Range": `bytes ${start}-${clampedEnd}/${fileSize}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(buffer.length),
          },
        });
      }
    }
  }

  const buffer = fs.readFileSync(filePath);
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(buffer.length),
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}

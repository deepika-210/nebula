export type SupportedAudioFormat =
  | "wav"
  | "mp3"
  | "m4a"
  | "aac"
  | "flac"
  | "ogg"
  | "webm";

export const SUPPORTED_AUDIO_EXTENSIONS = [
  ".wav",
  ".mp3",
  ".mpeg",
  ".m4a",
  ".aac",
  ".flac",
  ".ogg",
  ".oga",
  ".opus",
  ".webm",
] as const;

const MIME_BY_FORMAT: Record<SupportedAudioFormat, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  webm: "audio/webm",
};

const FORMAT_BY_EXTENSION: Record<string, SupportedAudioFormat> = {
  ".wav": "wav",
  ".wave": "wav",
  ".mp3": "mp3",
  ".mpeg": "mp3",
  ".m4a": "m4a",
  ".mp4": "m4a",
  ".aac": "aac",
  ".flac": "flac",
  ".ogg": "ogg",
  ".oga": "ogg",
  ".opus": "ogg",
  ".webm": "webm",
};

const FORMAT_BY_MIME: Record<string, SupportedAudioFormat> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/vnd.wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/x-mpeg": "mp3",
  "audio/mpeg3": "mp3",
  "audio/x-mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "aac",
  "audio/x-aac": "aac",
  "audio/aacp": "aac",
  "video/mp4": "m4a",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/ogg": "ogg",
  "application/ogg": "ogg",
  "audio/vorbis": "ogg",
  "audio/opus": "ogg",
  "audio/x-ogg": "ogg",
  "audio/webm": "webm",
  "video/webm": "webm",
};

function getExtension(fileName: string): string {
  const lower = (fileName || "").trim().toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot) : "";
}

function sniffNonAudioSignature(buf: Buffer): string | null {
  if (buf.length >= 4) {
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
      return "PDF document";
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return "PNG image";
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return "JPEG image";
    }
    if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
      return "ZIP/Office archive";
    }
    if (buf[0] === 0x4d && buf[1] === 0x5a) {
      return "Windows executable";
    }
  }
  return null;
}

export function sniffAudioContainer(buf: Buffer): SupportedAudioFormat | null {
  if (buf.length >= 12) {
    const first4 = buf.subarray(0, 4).toString("ascii");
    const bytes8to12 = buf.subarray(8, 12).toString("ascii");
    if ((first4 === "RIFF" || first4 === "RF64") && bytes8to12 === "WAVE") {
      return "wav";
    }
    const ftyp = buf.subarray(4, 8).toString("ascii");
    if (ftyp === "ftyp") {
      return "m4a";
    }
  }
  if (buf.length >= 4) {
    const first4 = buf.subarray(0, 4).toString("ascii");
    if (first4 === "fLaC") return "flac";
    if (first4 === "OggS") return "ogg";
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return "webm";
    }
  }
  if (buf.length >= 3 && buf.subarray(0, 3).toString("ascii") === "ID3") {
    return "mp3";
  }
  // ADTS AAC frame sync (0xFFF0 / 0xFFF1 / 0xFFF9) — common for WhatsApp .aac voice notes
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) {
    return "aac";
  }
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    return "mp3";
  }
  return null;
}

export interface AudioInspectionResult {
  ok: boolean;
  error?: string;
  format: SupportedAudioFormat | null;
  mimeType: string;
  declaredExtension: string;
  sniffedFormat: SupportedAudioFormat | null;
  discrepancies: string[];
}

/**
 * Validates WAV, MP3, M4A, FLAC, OGG (and live-mic WebM) bytes, normalizes
 * inconsistent browser MIME types, blocks empty/corrupt/renamed non-audio
 * files, and reports extension-vs-container discrepancies honestly.
 */
export function inspectAudioUpload(
  buffer: Buffer,
  rawMime: string,
  fileName: string
): AudioInspectionResult {
  const ext = getExtension(fileName);
  const cleanMime = (rawMime || "").split(";")[0].trim().toLowerCase();
  const extFormat = FORMAT_BY_EXTENSION[ext] ?? null;
  const mimeFormat = FORMAT_BY_MIME[cleanMime] ?? null;
  const discrepancies: string[] = [];

  if (!buffer || buffer.length === 0) {
    return {
      ok: false,
      error: `Empty (0-byte) audio file blocked: ${fileName || "audio"}.`,
      format: null,
      mimeType: "application/octet-stream",
      declaredExtension: ext,
      sniffedFormat: null,
      discrepancies: ["Empty 0-byte audio file"],
    };
  }

  const fakeType = sniffNonAudioSignature(buffer);
  if (fakeType) {
    return {
      ok: false,
      error: `Invalid audio file blocked: "${fileName}" contains a ${fakeType}, not audio.`,
      format: null,
      mimeType: "application/octet-stream",
      declaredExtension: ext,
      sniffedFormat: null,
      discrepancies: [`Disguised non-audio content detected (${fakeType})`],
    };
  }

  const sniffedFormat = sniffAudioContainer(buffer);

  if (!sniffedFormat && !extFormat && !mimeFormat) {
    return {
      ok: false,
      error: `Unsupported audio format "${ext || cleanMime || "unknown"}". Supported formats: WAV, MP3, MPEG, M4A, AAC, FLAC, OGG, OPUS (and live-mic WebM).`,
      format: null,
      mimeType: cleanMime || "application/octet-stream",
      declaredExtension: ext,
      sniffedFormat: null,
      discrepancies: [`Unsupported audio format (${ext || cleanMime || "unknown"})`],
    };
  }

  if (!sniffedFormat && (extFormat || mimeFormat)) {
    return {
      ok: false,
      error: `Corrupted or unrecognized audio container in "${fileName}". Header bytes do not match WAV, MP3, MPEG, M4A, AAC, FLAC, OGG, OPUS, or WebM.`,
      format: null,
      mimeType: MIME_BY_FORMAT[extFormat ?? mimeFormat!] ?? "application/octet-stream",
      declaredExtension: ext,
      sniffedFormat: null,
      discrepancies: ["Corrupted or invalid audio container header"],
    };
  }

  const finalFormat = sniffedFormat ?? extFormat ?? mimeFormat!;

  if (extFormat && sniffedFormat && extFormat !== sniffedFormat) {
    discrepancies.push(
      `Format discrepancy: file extension is '${ext}' (${extFormat.toUpperCase()}) but actual audio header is ${sniffedFormat.toUpperCase()}. Processed using detected ${sniffedFormat.toUpperCase()} MIME type.`
    );
  }
  if (mimeFormat && sniffedFormat && mimeFormat !== sniffedFormat) {
    discrepancies.push(
      `MIME discrepancy: browser reported '${cleanMime}' (${mimeFormat.toUpperCase()}) but actual audio header is ${sniffedFormat.toUpperCase()}.`
    );
  }

  return {
    ok: true,
    format: finalFormat,
    mimeType: MIME_BY_FORMAT[finalFormat],
    declaredExtension: ext,
    sniffedFormat,
    discrepancies,
  };
}

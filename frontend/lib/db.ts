import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AnalyzedLineItem,
  AudioEntities,
  AudioSegment,
  DbRecord,
  DetectedType,
  WorkspaceKpis,
} from "./recordTypes";

export type {
  AnalyzedLineItem,
  AudioEntities,
  AudioSegment,
  DbRecord,
  DetectedType,
  WorkspaceKpis,
};

const DATA_DIR = path.join(process.cwd(), "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const RECORDS_FILE = path.join(DATA_DIR, "records.json");

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(RECORDS_FILE)) {
    fs.writeFileSync(RECORDS_FILE, "[]", "utf8");
  }
}

export function getUploadsDir(): string {
  ensureStorage();
  return UPLOADS_DIR;
}

export function readAllRecords(): DbRecord[] {
  ensureStorage();
  try {
    const raw = fs.readFileSync(RECORDS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DbRecord[]) : [];
  } catch {
    return [];
  }
}

function writeAllRecords(records: DbRecord[]) {
  ensureStorage();
  fs.writeFileSync(RECORDS_FILE, JSON.stringify(records, null, 2), "utf8");
}

export function computeKpis(records: DbRecord[]): WorkspaceKpis {
  const totalProcessed = records.length;
  const timed = records.filter(
    (r) =>
      r.status === "Completed" &&
      typeof r.processingTime === "number" &&
      r.processingTime > 0
  );
  const scored = records.filter(
    (r) =>
      r.status === "Completed" &&
      typeof r.accuracy === "number" &&
      r.accuracy > 0
  );

  const avgProcessingTime =
    timed.length > 0
      ? Number(
          (
            timed.reduce((sum, r) => sum + r.processingTime, 0) / timed.length
          ).toFixed(1)
        )
      : null;

  const overallAccuracy =
    scored.length > 0
      ? Number(
          (
            scored.reduce((sum, r) => sum + (r.accuracy ?? 0), 0) / scored.length
          ).toFixed(1)
        )
      : null;

  return {
    totalProcessed,
    avgProcessingTime,
    overallAccuracy,
  };
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("webm")) return "webm";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("flac")) return "flac";
  return "bin";
}

function persistDataUrlMedia(
  dataUrl: string,
  recordId: string,
  suffix: "original" | "enhanced" | "audio"
): string | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;

  const mimeType = match[1];
  const base64Body = match[2];
  const ext = extensionForMime(mimeType);
  const safeName = `${recordId}_${suffix}.${ext}`;
  const targetPath = path.join(getUploadsDir(), safeName);
  const buffer = Buffer.from(base64Body, "base64");
  fs.writeFileSync(targetPath, buffer);
  return `/api/uploads/${safeName}`;
}

export interface CreateRecordInput {
  id?: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sizeLabel?: string;
  category?: DbRecord["category"];
  contentType?: string;
  pipelineType?: string;
  detectedType: DetectedType;
  isDocumentOrReceipt: boolean;
  merchant?: string | null;
  date?: string | null;
  billNo?: string | null;
  currency?: string | null;
  lineItems?: AnalyzedLineItem[];
  subtotal?: number | null;
  tax?: number | null;
  total?: number | null;
  detectedIssues?: string[];
  summary: string;
  qualityNotes?: string | null;
  accuracy?: number | null;
  processingTime: number;
  status: "Completed" | "Failed";
  availability?: string;
  compressedNote?: string;
  originalImageUrl?: string | null;
  enhancedImageUrl?: string | null;
  enhancedBy?: "nano_banana" | "opencv_scan" | "canvas" | null;
  audioUrl?: string | null;
  durationSeconds?: number | null;
  transcript?: string | null;
  segments?: AudioSegment[];
  entities?: AudioEntities | null;
  language?: string | null;
  speakersCount?: number | null;
  waveformPeaks?: number[];
  extractedJson?: Record<string, unknown>;
}

export function createRecord(input: CreateRecordInput): DbRecord {
  ensureStorage();
  const id =
    input.id && /^[a-zA-Z0-9_-]+$/.test(input.id)
      ? input.id
      : `rec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  let originalImageUrl: string | null = input.originalImageUrl ?? null;
  if (originalImageUrl && originalImageUrl.startsWith("data:image/")) {
    originalImageUrl = persistDataUrlMedia(originalImageUrl, id, "original");
  }

  let enhancedImageUrl: string | null = input.enhancedImageUrl ?? null;
  if (enhancedImageUrl && enhancedImageUrl.startsWith("data:image/")) {
    enhancedImageUrl = persistDataUrlMedia(enhancedImageUrl, id, "enhanced");
  }

  let audioUrl: string | null = input.audioUrl ?? null;
  if (audioUrl && audioUrl.startsWith("data:audio/")) {
    audioUrl = persistDataUrlMedia(audioUrl, id, "audio");
  }

  const sizeLabel =
    input.sizeLabel ||
    `${Math.max(0.1, input.fileSize / (1024 * 1024)).toFixed(1)} MB`;

  const category: DbRecord["category"] =
    input.category ??
    (input.status === "Failed"
      ? "Failed"
      : input.mimeType.startsWith("image/")
        ? "Images"
        : input.mimeType.startsWith("audio/") || input.detectedType === "audio"
          ? "Audio"
          : "Documents");

  const ext = input.fileName.split(".").pop()?.toUpperCase() || "FILE";
  const contentType =
    input.contentType ??
    (category === "Failed"
      ? "Executable / Blocked"
      : category === "Images"
        ? `Image / ${ext}`
        : category === "Audio"
          ? `Audio / ${ext}`
          : input.detectedType === "csv"
            ? `Table / ${ext}`
            : `Document / ${ext}`);

  const pipelineType =
    input.pipelineType ??
    (category === "Failed"
      ? "Ingest Guardrail (src/ingest.py)"
      : category === "Images"
        ? "Gemini Vision + Doc Scanner"
        : category === "Audio"
          ? "Gemini 3.5 Flash-Lite Audio"
          : input.detectedType === "csv"
            ? "Schema Validator"
            : "Document Parser + OCR");

  const availability =
    input.availability ??
    (input.status === "Failed"
      ? "Unsupported/executable MIME type blocked"
      : category === "Audio" && typeof input.accuracy === "number"
        ? `${Math.round(input.accuracy)}% conf`
        : input.isDocumentOrReceipt && typeof input.accuracy === "number"
          ? `${Math.round(input.accuracy)}% conf`
          : input.detectedType === "photo_or_person"
            ? "Non-Receipt Photo"
            : input.detectedType === "other"
              ? "General Image"
              : "Processed");

  const record: DbRecord = {
    id,
    fileName: input.fileName,
    mimeType: input.mimeType,
    fileSize: input.fileSize,
    sizeLabel,
    category,
    contentType,
    pipelineType,
    detectedType: input.detectedType,
    isDocumentOrReceipt: Boolean(input.isDocumentOrReceipt),
    merchant: input.merchant ?? null,
    date: input.date ?? null,
    billNo: input.billNo ?? null,
    currency: input.currency ?? null,
    lineItems: Array.isArray(input.lineItems) ? input.lineItems : [],
    subtotal: typeof input.subtotal === "number" ? input.subtotal : null,
    tax: typeof input.tax === "number" ? input.tax : null,
    total: typeof input.total === "number" ? input.total : null,
    detectedIssues: Array.isArray(input.detectedIssues)
      ? input.detectedIssues
      : [],
    summary: input.summary,
    qualityNotes: input.qualityNotes ?? null,
    accuracy: typeof input.accuracy === "number" ? input.accuracy : null,
    processingTime: Number((input.processingTime || 0).toFixed(2)),
    status: input.status,
    availability,
    compressedNote: input.compressedNote,
    originalImageUrl,
    enhancedImageUrl,
    enhancedBy: input.enhancedBy ?? null,
    audioUrl,
    durationSeconds:
      typeof input.durationSeconds === "number" ? input.durationSeconds : null,
    transcript: input.transcript ?? null,
    segments: Array.isArray(input.segments) ? input.segments : [],
    entities: input.entities ?? null,
    language: input.language ?? null,
    speakersCount:
      typeof input.speakersCount === "number" ? input.speakersCount : null,
    waveformPeaks: Array.isArray(input.waveformPeaks)
      ? input.waveformPeaks
      : [],
    extractedJson: input.extractedJson ?? {},
    createdAt: new Date().toISOString(),
  };

  const records = readAllRecords();
  records.unshift(record);
  writeAllRecords(records);

  return record;
}

export function getRecordById(id: string): DbRecord | null {
  const records = readAllRecords();
  return records.find((r) => r.id === id) ?? null;
}

export function updateRecordById(
  id: string,
  patch: {
    enhancedImageUrl?: string | null;
    enhancedBy?: DbRecord["enhancedBy"];
  }
): DbRecord | null {
  const records = readAllRecords();
  const idx = records.findIndex((r) => r.id === id);
  if (idx === -1) return null;

  const existing = records[idx];
  let nextEnhancedUrl = existing.enhancedImageUrl;
  if (patch.enhancedImageUrl) {
    if (patch.enhancedImageUrl.startsWith("data:image/")) {
      const persisted = persistDataUrlMedia(
        patch.enhancedImageUrl,
        id,
        "enhanced"
      );
      if (persisted) nextEnhancedUrl = persisted;
    } else {
      nextEnhancedUrl = patch.enhancedImageUrl;
    }
  }

  const updated: DbRecord = {
    ...existing,
    enhancedImageUrl: nextEnhancedUrl,
    enhancedBy:
      patch.enhancedBy !== undefined ? patch.enhancedBy : existing.enhancedBy,
  };
  records[idx] = updated;
  writeAllRecords(records);
  return updated;
}

function tryDeleteUploadedFile(url: string | null | undefined) {
  if (!url || !url.startsWith("/api/uploads/")) return;
  const filename = path.basename(url);
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return;
  const filePath = path.join(getUploadsDir(), filename);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function deleteRecordById(id: string): boolean {
  const records = readAllRecords();
  const target = records.find((r) => r.id === id);
  if (!target) return false;

  tryDeleteUploadedFile(target.originalImageUrl);
  tryDeleteUploadedFile(target.enhancedImageUrl);
  tryDeleteUploadedFile(target.audioUrl);

  const remaining = records.filter((r) => r.id !== id);
  writeAllRecords(remaining);
  return true;
}

import crypto from "node:crypto";
import { connectToDatabase } from "@/lib/mongodb";
import { RecordModel, serializeRecord } from "@/models/Record";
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

// Keep stored inline media URLs safely beneath MongoDB's 16 MB BSON document limit
const MAX_INLINE_DATA_URL_LENGTH = 10 * 1024 * 1024;

function sanitizeMediaUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  if (url.startsWith("data:") && url.length > MAX_INLINE_DATA_URL_LENGTH) {
    return null;
  }
  return url;
}

export async function readAllRecords(): Promise<DbRecord[]> {
  await connectToDatabase();
  const docs = await RecordModel.find({})
    .sort({ createdAt: -1 })
    .lean<Record<string, unknown>[]>();
  return docs.map((doc) => serializeRecord(doc));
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
  userEmail?: string | null;
}

export async function createRecord(input: CreateRecordInput): Promise<DbRecord> {
  await connectToDatabase();

  const id =
    input.id && /^[a-zA-Z0-9_-]+$/.test(input.id)
      ? input.id
      : `rec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const originalImageUrl = sanitizeMediaUrl(input.originalImageUrl);
  const enhancedImageUrl = sanitizeMediaUrl(input.enhancedImageUrl);
  const audioUrl = sanitizeMediaUrl(input.audioUrl);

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
    input.contentType ||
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
    input.pipelineType ||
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
    input.availability ||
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

  const created = await RecordModel.create({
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
    userEmail: input.userEmail ?? null,
  });

  return serializeRecord(created.toObject() as unknown as Record<string, unknown>);
}

export async function getRecordById(id: string): Promise<DbRecord | null> {
  await connectToDatabase();
  const doc = await RecordModel.findOne({ id }).lean<Record<string, unknown> | null>();
  return doc ? serializeRecord(doc) : null;
}

export async function updateRecordById(
  id: string,
  patch: {
    enhancedImageUrl?: string | null;
    enhancedBy?: DbRecord["enhancedBy"];
  }
): Promise<DbRecord | null> {
  await connectToDatabase();

  const updateFields: Record<string, unknown> = {};
  if (patch.enhancedImageUrl !== undefined) {
    const safeUrl = sanitizeMediaUrl(patch.enhancedImageUrl);
    if (safeUrl !== null || patch.enhancedImageUrl === null) {
      updateFields.enhancedImageUrl = safeUrl;
    }
  }
  if (patch.enhancedBy !== undefined) {
    updateFields.enhancedBy = patch.enhancedBy;
  }

  const updated = await RecordModel.findOneAndUpdate(
    { id },
    { $set: updateFields },
    { new: true }
  ).lean<Record<string, unknown> | null>();

  return updated ? serializeRecord(updated) : null;
}

export async function deleteRecordById(id: string): Promise<boolean> {
  await connectToDatabase();
  const result = await RecordModel.deleteOne({ id });
  return (result.deletedCount ?? 0) > 0;
}

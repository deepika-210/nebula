import mongoose, { Schema, type Model, type Document } from "mongoose";
import type {
  AnalyzedLineItem,
  AudioEntities,
  AudioSegment,
  DbRecord,
  DetectedType,
} from "@/lib/recordTypes";

export interface IRecordDocument extends Document {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sizeLabel: string;
  category: "Images" | "Audio" | "Documents" | "Failed";
  contentType: string;
  pipelineType: string;
  detectedType: DetectedType;
  isDocumentOrReceipt: boolean;
  merchant: string | null;
  date: string | null;
  billNo: string | null;
  currency: string | null;
  lineItems: AnalyzedLineItem[];
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  detectedIssues: string[];
  summary: string;
  qualityNotes: string | null;
  accuracy: number | null;
  processingTime: number;
  status: "Completed" | "Failed";
  availability: string;
  compressedNote?: string;
  originalImageUrl: string | null;
  enhancedImageUrl: string | null;
  enhancedBy: "nano_banana" | "opencv_scan" | "canvas" | null;
  originalPdfData?: Buffer | null;
  hasOriginalPdf?: boolean;
  audioUrl: string | null;
  durationSeconds: number | null;
  transcript: string | null;
  segments: AudioSegment[];
  entities: AudioEntities | null;
  language: string | null;
  speakersCount: number | null;
  waveformPeaks: number[];
  extractedJson: Record<string, unknown>;
  userEmail: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const LineItemSchema = new Schema<AnalyzedLineItem>(
  {
    item: { type: String, required: true },
    qty: { type: Number, required: true, default: 1 },
    price: { type: Number, required: true, default: 0 },
    confidence: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const AudioSegmentSchema = new Schema<AudioSegment>(
  {
    start: { type: String, required: true },
    end: { type: String, required: true },
    speaker: { type: String, required: true },
    text: { type: String, required: true },
    confidence: { type: Number, required: true, default: 0 },
  },
  { _id: false }
);

const AudioEntitiesSchema = new Schema<AudioEntities>(
  {
    merchant: { type: String, default: null },
    date: { type: String, default: null },
    items: { type: [String], default: [] },
    total: { type: String, default: null },
    orderId: { type: String, default: null },
    email: { type: String, default: null },
    phone: { type: String, default: null },
    personName: { type: String, default: null },
  },
  { _id: false }
);

const RecordSchema = new Schema<IRecordDocument>(
  {
    id: { type: String, required: true, unique: true, index: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true, default: "application/octet-stream" },
    fileSize: { type: Number, required: true, default: 0 },
    sizeLabel: { type: String, required: true },
    category: {
      type: String,
      enum: ["Images", "Audio", "Documents", "Failed"],
      required: true,
    },
    contentType: { type: String, required: true },
    pipelineType: { type: String, required: true },
    detectedType: {
      type: String,
      enum: [
        "receipt",
        "invoice",
        "document",
        "photo_or_person",
        "other",
        "audio",
        "csv",
        "blocked",
      ],
      required: true,
    },
    isDocumentOrReceipt: { type: Boolean, required: true, default: false },
    merchant: { type: String, default: null },
    date: { type: String, default: null },
    billNo: { type: String, default: null },
    currency: { type: String, default: null },
    lineItems: { type: [LineItemSchema], default: [] },
    subtotal: { type: Number, default: null },
    tax: { type: Number, default: null },
    total: { type: Number, default: null },
    detectedIssues: { type: [String], default: [] },
    summary: { type: String, required: true },
    qualityNotes: { type: String, default: null },
    accuracy: { type: Number, default: null },
    processingTime: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: ["Completed", "Failed"],
      required: true,
      default: "Completed",
    },
    availability: { type: String, required: true },
    compressedNote: { type: String, required: false },
    originalImageUrl: { type: String, default: null },
    enhancedImageUrl: { type: String, default: null },
    enhancedBy: {
      type: String,
      enum: ["nano_banana", "opencv_scan", "canvas", null],
      default: null,
    },
    originalPdfData: { type: Buffer, default: null, select: false },
    hasOriginalPdf: { type: Boolean, default: false },
    audioUrl: { type: String, default: null },
    durationSeconds: { type: Number, default: null },
    transcript: { type: String, default: null },
    segments: { type: [AudioSegmentSchema], default: [] },
    entities: { type: AudioEntitiesSchema, default: null },
    language: { type: String, default: null },
    speakersCount: { type: Number, default: null },
    waveformPeaks: { type: [Number], default: [] },
    extractedJson: { type: Schema.Types.Mixed, default: {} },
    userEmail: { type: String, default: null, index: true },
  },
  {
    timestamps: true,
    minimize: false,
  }
);

export function serializeRecord(doc: Record<string, unknown>): DbRecord {
  const createdAtRaw = doc.createdAt;
  const updatedAtRaw = doc.updatedAt;
  const createdAt =
    createdAtRaw instanceof Date
      ? createdAtRaw.toISOString()
      : typeof createdAtRaw === "string"
        ? createdAtRaw
        : new Date().toISOString();
  const updatedAt =
    updatedAtRaw instanceof Date
      ? updatedAtRaw.toISOString()
      : typeof updatedAtRaw === "string"
        ? updatedAtRaw
        : undefined;

  return {
    id: String(doc.id ?? doc._id ?? ""),
    fileName: String(doc.fileName ?? ""),
    mimeType: String(doc.mimeType ?? "application/octet-stream"),
    fileSize: typeof doc.fileSize === "number" ? doc.fileSize : 0,
    sizeLabel: String(doc.sizeLabel ?? "0.0 MB"),
    category: (doc.category as DbRecord["category"]) ?? "Documents",
    contentType: String(doc.contentType ?? ""),
    pipelineType: String(doc.pipelineType ?? ""),
    detectedType: (doc.detectedType as DetectedType) ?? "other",
    isDocumentOrReceipt: Boolean(doc.isDocumentOrReceipt),
    merchant: (doc.merchant as string | null) ?? null,
    date: (doc.date as string | null) ?? null,
    billNo: (doc.billNo as string | null) ?? null,
    currency: (doc.currency as string | null) ?? null,
    lineItems: Array.isArray(doc.lineItems)
      ? (doc.lineItems as AnalyzedLineItem[])
      : [],
    subtotal: typeof doc.subtotal === "number" ? doc.subtotal : null,
    tax: typeof doc.tax === "number" ? doc.tax : null,
    total: typeof doc.total === "number" ? doc.total : null,
    detectedIssues: Array.isArray(doc.detectedIssues)
      ? (doc.detectedIssues as string[])
      : [],
    summary: String(doc.summary ?? ""),
    qualityNotes: (doc.qualityNotes as string | null) ?? null,
    accuracy: typeof doc.accuracy === "number" ? doc.accuracy : null,
    processingTime:
      typeof doc.processingTime === "number" ? doc.processingTime : 0,
    status: doc.status === "Failed" ? "Failed" : "Completed",
    availability: String(doc.availability ?? ""),
    compressedNote:
      typeof doc.compressedNote === "string" ? doc.compressedNote : undefined,
    originalImageUrl: (doc.originalImageUrl as string | null) ?? null,
    enhancedImageUrl: (doc.enhancedImageUrl as string | null) ?? null,
    enhancedBy: (doc.enhancedBy as DbRecord["enhancedBy"]) ?? null,
    hasOriginalPdf: Boolean(doc.hasOriginalPdf),
    audioUrl: (doc.audioUrl as string | null) ?? null,
    durationSeconds:
      typeof doc.durationSeconds === "number" ? doc.durationSeconds : null,
    transcript: (doc.transcript as string | null) ?? null,
    segments: Array.isArray(doc.segments)
      ? (doc.segments as AudioSegment[])
      : [],
    entities: (doc.entities as AudioEntities | null) ?? null,
    language: (doc.language as string | null) ?? null,
    speakersCount:
      typeof doc.speakersCount === "number" ? doc.speakersCount : null,
    waveformPeaks: Array.isArray(doc.waveformPeaks)
      ? (doc.waveformPeaks as number[])
      : [],
    extractedJson:
      doc.extractedJson && typeof doc.extractedJson === "object"
        ? (doc.extractedJson as Record<string, unknown>)
        : {},
    userEmail: (doc.userEmail as string | null) ?? null,
    createdAt,
    updatedAt,
  };
}

export const RecordModel: Model<IRecordDocument> =
  mongoose.models.Record ||
  mongoose.model<IRecordDocument>("Record", RecordSchema);

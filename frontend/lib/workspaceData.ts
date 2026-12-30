export type FilterCategory = "All" | "Images" | "Audio" | "Documents" | "Failed";

export type ExtractionProfileId =
  | "auto"
  | "receipts"
  | "audio"
  | "documents"
  | "tables";

export interface ExtractionProfileConfig {
  id: ExtractionProfileId;
  label: string;
  accept: string;
  helperCaption: string;
  routeSummary: string;
  pipelineLabel: string;
}

export interface OversizedFileInfo {
  name: string;
  fileType: string;
  sizeMB: number;
  compressedName: string;
  compressedSizeMB: number;
  reductionPercent: number;
}

export interface DriveSampleFile {
  id: string;
  name: string;
  contentType: string;
  category: Exclude<FilterCategory, "All">;
  pipelineType: string;
  availability: string;
  sizeLabel: string;
  modified: string;
  folder: string;
  durationSeconds: number;
  detectedType: "receipt" | "invoice" | "document" | "audio" | "csv";
  summary: string;
  extractedJson: Record<string, unknown>;
}

export const EXTRACTION_PROFILE_CONFIGS: ExtractionProfileConfig[] = [
  {
    id: "auto",
    label: "Auto-Detect (Recommended)",
    accept:
      "image/*,.opus,.ogg,.oga,.m4a,.aac,.mpeg,.mp3,.wav,.flac,.webm,audio/*,.pdf,.csv,.xlsx,.docx,.txt",
    helperCaption:
      "Supports Images, Audio (.opus, .ogg, .m4a, .aac, .mpeg, .mp3, .wav), Documents, Tables • Max 25MB limit",
    routeSummary:
      "Detects MIME type and routes automatically (Image → Gemini Vision, Audio → Librosa+Faster-Whisper, PDF/CSV → Document/Table Parser).",
    pipelineLabel: "Auto-Detect AI Pipeline",
  },
  {
    id: "receipts",
    label: "Receipts & Invoices",
    accept: "image/jpeg,image/png,image/webp,image/heic,.jpg,.jpeg,.png,.webp,.pdf",
    helperCaption:
      "Accepts Receipt Photos & Scans (.jpg, .png, .webp, .pdf) • Max 25MB limit",
    routeSummary:
      "Gemini Vision extraction + non-destructive canvas enhancement.",
    pipelineLabel: "Gemini Vision + Canvas Enhance",
  },
  {
    id: "audio",
    label: "Audio Speech-to-Text",
    accept: ".opus,.ogg,.oga,.m4a,.aac,.mpeg,.mp3,.wav,.flac,.webm,audio/*",
    helperCaption:
      "Accepts Audio & WhatsApp Voice Notes (.opus, .ogg, .m4a, .aac, .mpeg, .mp3, .wav, .flac, .webm) • Max 25MB limit",
    routeSummary: "Librosa + Noisereduce + Faster-Whisper transcription.",
    pipelineLabel: "Librosa + Faster-Whisper",
  },
  {
    id: "documents",
    label: "Multi-page Documents",
    accept: ".pdf,.docx,.doc,.tiff,.tif",
    helperCaption:
      "Accepts Multi-page PDFs & Docs (.pdf, .docx, .tiff) • Max 25MB limit",
    routeSummary: "PDF page splitter + layout-aware OCR.",
    pipelineLabel: "Document Parser + OCR",
  },
  {
    id: "tables",
    label: "Tables & CSVs",
    accept: ".csv,.tsv,.xlsx,.xls,text/csv",
    helperCaption:
      "Accepts Spreadsheets & Tables (.csv, .tsv, .xlsx) • Max 25MB limit",
    routeSummary: "Structured delimiter/schema parser & numeric validator.",
    pipelineLabel: "Schema Validator & Table Parser",
  },
];

export const GOOGLE_DRIVE_SAMPLES: DriveSampleFile[] = [
  {
    id: "drive-1",
    name: "drive_field_interview.wav",
    contentType: "Audio / WAV",
    category: "Audio",
    pipelineType: "Gemini 3.5 Flash-Lite Audio",
    availability: "Pending real audio",
    sizeLabel: "9.4 MB",
    modified: "Yesterday",
    folder: "My Drive / Field Audio",
    durationSeconds: 0,
    detectedType: "audio",
    summary:
      "Cloud audio placeholder imported without audio bytes. Upload a real audio file for live Gemini transcription.",
    extractedJson: {
      source: "Google Drive",
      file: "drive_field_interview.wav",
      status: "unreadable",
      extractedItems: [],
      confidence: 0,
      rawText: "",
      errorMessage:
        "No readable audio bytes were attached by the cloud picker preview. Upload an actual audio file for live STT.",
    },
  },
  {
    id: "drive-2",
    name: "drive_vendor_invoice_2026.pdf",
    contentType: "Document / PDF",
    category: "Documents",
    pipelineType: "Document Parser + OCR",
    availability: "Pending real PDF",
    sizeLabel: "4.2 MB",
    modified: "3 days ago",
    folder: "My Drive / Finance",
    durationSeconds: 0,
    detectedType: "invoice",
    summary:
      "Cloud PDF placeholder imported without file bytes. Upload a real document for live extraction.",
    extractedJson: {
      source: "Google Drive",
      file: "drive_vendor_invoice_2026.pdf",
      status: "unreadable",
      extractedItems: [],
      confidence: 0,
      rawText: "",
      errorMessage:
        "No readable document bytes were attached by the cloud picker preview.",
    },
  },
  {
    id: "drive-3",
    name: "drive_monthly_ledger.csv",
    contentType: "Table / CSV",
    category: "Documents",
    pipelineType: "Schema Validator & Table Parser",
    availability: "Pending real CSV",
    sizeLabel: "0.6 MB",
    modified: "Dec 18, 2026",
    folder: "My Drive / Spreadsheets",
    durationSeconds: 0,
    detectedType: "csv",
    summary:
      "Cloud CSV placeholder imported without file bytes. Upload a real CSV to parse rows.",
    extractedJson: {
      source: "Google Drive",
      file: "drive_monthly_ledger.csv",
      status: "unreadable",
      extractedItems: [],
      confidence: 0,
      rawText: "",
      errorMessage:
        "No readable CSV rows were attached by the cloud picker preview.",
    },
  },
];

export const DEFAULT_OVERSIZED_DEMO: OversizedFileInfo = {
  name: "large_receipt_batch.pdf",
  fileType: "PDF Document",
  sizeMB: 38.4,
  compressedName: "large_receipt_batch_compressed.pdf",
  compressedSizeMB: 11.2,
  reductionPercent: 71,
};

export function formatBytesToMB(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

export function buildOversizedInfo(file: File): OversizedFileInfo {
  const sizeMB = Math.max(25.1, formatBytesToMB(file.size));
  const dotIndex = file.name.lastIndexOf(".");
  const base = dotIndex > 0 ? file.name.slice(0, dotIndex) : file.name;
  const ext = dotIndex > 0 ? file.name.slice(dotIndex) : ".pdf";
  const compressedSizeMB = Math.min(
    22.4,
    Math.max(4.2, Number((sizeMB * 0.29).toFixed(1)))
  );
  const reductionPercent = Math.round(
    ((sizeMB - compressedSizeMB) / sizeMB) * 100
  );

  return {
    name: file.name,
    fileType: file.type
      ? file.type.split("/")[1]?.toUpperCase() || "FILE"
      : ext.replace(".", "").toUpperCase(),
    sizeMB,
    compressedName: `${base}_compressed${ext}`,
    compressedSizeMB,
    reductionPercent,
  };
}

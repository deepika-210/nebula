export type DetectedType =
  | "receipt"
  | "invoice"
  | "document"
  | "photo_or_person"
  | "other"
  | "audio"
  | "csv"
  | "blocked";

export interface AnalyzedLineItem {
  item: string;
  qty: number;
  price: number;
  confidence: number;
}

export interface AudioSegment {
  start: string;
  end: string;
  speaker: string;
  text: string;
  confidence: number;
}

export interface AudioEntities {
  merchant: string | null;
  date: string | null;
  items: string[];
  total: string | null;
  orderId: string | null;
  email: string | null;
  phone: string | null;
  personName: string | null;
}

export interface DbRecord {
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
  billNo?: string | null;
  currency?: string | null;
  lineItems: AnalyzedLineItem[];
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  detectedIssues: string[];
  summary: string;
  qualityNotes?: string | null;
  accuracy: number | null;
  processingTime: number;
  status: "Completed" | "Failed";
  availability: string;
  compressedNote?: string;
  originalImageUrl: string | null;
  enhancedImageUrl: string | null;
  enhancedBy?: "nano_banana" | "opencv_scan" | "canvas" | null;
  audioUrl?: string | null;
  durationSeconds?: number | null;
  transcript?: string | null;
  segments?: AudioSegment[];
  entities?: AudioEntities | null;
  language?: string | null;
  speakersCount?: number | null;
  waveformPeaks?: number[];
  extractedJson: Record<string, unknown>;
  userEmail?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface WorkspaceKpis {
  totalProcessed: number;
  avgProcessingTime: number | null;
  overallAccuracy: number | null;
}

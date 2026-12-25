export type ModalityCategory =
  | "Image Inputs"
  | "Audio Inputs"
  | "Documents"
  | "Live Images & Capture"
  | "Manual Input & Forms";

export type ModalityAccent = "emerald" | "purple" | "blue" | "amber" | "rose";

export interface ModalityDifficulty {
  label: string;
  severity: number; // 0-100
}

export interface ModalityTechnique {
  name: string;
  detail: string;
}

export interface ModalityStep {
  step: string;
  title: string;
  action: string;
  latencyMs: number;
}

export interface ModalityStageSlice {
  name: string;
  value: number;
}

export interface ModalityComparisonBar {
  metric: string;
  before: number;
  after: number;
}

export interface ModalityBlueprint {
  id: string;
  name: string;
  shortSub: string;
  category: ModalityCategory;
  accentColor: ModalityAccent;
  summary: string;
  supportedExtensions: string[];
  matchExtensions: string[];
  matchCategory: "Images" | "Audio" | "Documents";
  difficulties: ModalityDifficulty[];
  techniques: ModalityTechnique[];
  pipelineSteps: ModalityStep[];
  metrics: {
    beforeAccuracy: number;
    afterAccuracy: number;
    stepBreakdown: ModalityComparisonBar[];
    stageContribution: ModalityStageSlice[];
    estimatedLatencySec: number;
    schemaOutputFormat: string;
  };
  majorOutputs: string[];
  tryUrl: string;
}

function makeSteps(
  ingest: string,
  clean: string,
  extract: string,
  verify: string,
  exportAction: string,
  latencies: [number, number, number, number, number]
): ModalityStep[] {
  return [
    {
      step: "01",
      title: "Ingest & Guardrail",
      action: ingest,
      latencyMs: latencies[0],
    },
    {
      step: "02",
      title: "Preprocess & Clean",
      action: clean,
      latencyMs: latencies[1],
    },
    {
      step: "03",
      title: "AI Extract / Transcribe",
      action: extract,
      latencyMs: latencies[2],
    },
    {
      step: "04",
      title: "Cross-Check & Score",
      action: verify,
      latencyMs: latencies[3],
    },
    {
      step: "05",
      title: "Persist & Export",
      action: exportAction,
      latencyMs: latencies[4],
    },
  ];
}

export const MODALITY_BLUEPRINTS: ModalityBlueprint[] = [
  // ===================== IMAGE INPUTS (6) =====================
  {
    id: "jpg-jpeg",
    name: "JPG / JPEG",
    shortSub: "Photos & scans",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "Lossy photographic receipts and document snapshots cleaned with OpenCV.js perspective flattening and extracted via Gemini 3.5 Flash-Lite Vision.",
    supportedExtensions: [".jpg", ".jpeg"],
    matchExtensions: [".jpg", ".jpeg"],
    matchCategory: "Images",
    difficulties: [
      { label: "Compression Artifacts", severity: 64 },
      { label: "Shadows & Uneven Glare", severity: 78 },
      { label: "Skew / Perspective Warp", severity: 82 },
      { label: "Blurry Hand-Held Focus", severity: 58 },
    ],
    techniques: [
      {
        name: "Client Resize (1600px JPEG)",
        detail: "Cuts large uploads down to ~250 KB for fast processing.",
      },
      {
        name: "OpenCV.js Contour & Warp",
        detail: "Detects 4-corner paper edges and flattens angled receipts.",
      },
      {
        name: "Adaptive Grayscale Cleanup",
        detail: "Normalizes shadows so faint ink pops against white paper.",
      },
      {
        name: "Gemini 3.5 Flash-Lite OCR",
        detail: "Extracts real merchant, date/time, items, and totals.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate MIME, size (<=25MB), and compress longest edge to 1600px.",
      "OpenCV.js finds paper contour, warps perspective, and cleans lighting.",
      "Gemini Vision transcribes visible text into strict JSON fields.",
      "Checks subtotal + tax = total and assigns per-item confidence.",
      "Persists original/scanned PNG + JSON to local DB for export.",
      [140, 420, 1450, 90, 80]
    ),
    metrics: {
      beforeAccuracy: 41,
      afterAccuracy: 94,
      stepBreakdown: [
        { metric: "Readability", before: 38, after: 95 },
        { metric: "Contrast", before: 44, after: 93 },
        { metric: "Line Match", before: 42, after: 94 },
      ],
      stageContribution: [
        { name: "Noise & Shadow Removal", value: 26 },
        { name: "Contour & Deskew", value: 22 },
        { name: "Gemini Vision OCR", value: 38 },
        { name: "Math & Schema Check", value: 14 },
      ],
      estimatedLatencySec: 2.2,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: [
      "Merchant",
      "Date & Time",
      "Line Items",
      "Subtotal / Tax / Total",
      "Confidence Score",
      "Cleaned Scan PNG",
    ],
    tryUrl: "/uploading?profile=receipts",
  },
  {
    id: "png",
    name: "PNG",
    shortSub: "Lossless graphics",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "Crisp lossless screenshots, exported digital bills, and transparent graphic receipts converted cleanly onto white backing for rapid OCR.",
    supportedExtensions: [".png"],
    matchExtensions: [".png"],
    matchCategory: "Images",
    difficulties: [
      { label: "Large Raw File Size (7MB+)", severity: 76 },
      { label: "Transparent Alpha Background", severity: 54 },
      { label: "UI Screenshot Chrome", severity: 48 },
      { label: "Small Dense Line-Item Fonts", severity: 60 },
    ],
    techniques: [
      {
        name: "White-Backed Canvas Encode",
        detail: "Flattens transparent PNG layers before fast JPEG compression.",
      },
      {
        name: "Unsharp-Mask Sharpening",
        detail: "Enhances crisp edge contrast on small tabular digits.",
      },
      {
        name: "Gemini 3.5 Flash-Lite Vision",
        detail: "Distinguishes real receipts from non-document graphics.",
      },
      {
        name: "Strict Schema Validator",
        detail: "Guarantees null-safe financial fields without fabrication.",
      },
    ],
    pipelineSteps: makeSteps(
      "Strip alpha onto white backing and resize to <=1600px.",
      "Apply gentle luminance normalization and mild edge sharpening.",
      "Run multimodal OCR classification and structured JSON extraction.",
      "Verify line-item prices align horizontally and validate totals.",
      "Save enhanced PNG and structured JSON into records.json.",
      [190, 310, 1380, 85, 75]
    ),
    metrics: {
      beforeAccuracy: 58,
      afterAccuracy: 97,
      stepBreakdown: [
        { metric: "Readability", before: 56, after: 97 },
        { metric: "Contrast", before: 62, after: 98 },
        { metric: "Line Match", before: 57, after: 96 },
      ],
      stageContribution: [
        { name: "Compression & Backing", value: 20 },
        { name: "Edge Sharpening", value: 18 },
        { name: "Gemini Vision OCR", value: 46 },
        { name: "Schema Verification", value: 16 },
      ],
      estimatedLatencySec: 2.0,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: [
      "Merchant",
      "Invoice / Bill #",
      "Date & Time",
      "Line Items",
      "Totals",
      "Classification Flag",
    ],
    tryUrl: "/uploading?profile=receipts",
  },
  {
    id: "webp",
    name: "WEBP",
    shortSub: "Web optimized",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "Modern web-compressed receipt images and online invoice captures decoded natively in-browser with full enhancement and OCR extraction.",
    supportedExtensions: [".webp"],
    matchExtensions: [".webp"],
    matchCategory: "Images",
    difficulties: [
      { label: "Lossy Chroma Subsampling", severity: 52 },
      { label: "Low Thumbnail Resolution", severity: 66 },
      { label: "Subtle Ringing Around Text", severity: 45 },
      { label: "Cropped Corner Margins", severity: 38 },
    ],
    techniques: [
      {
        name: "Native Canvas Decode",
        detail: "Normalizes WebP frames into standard JPEG/PNG buffers.",
      },
      {
        name: "Soft Percentile Contrast",
        detail: "Recovers faint text without creating harsh blotches.",
      },
      {
        name: "Gemini 3.5 Flash-Lite OCR",
        detail: "Reads tightly packed merchant headers and timestamps.",
      },
      {
        name: "Math & Entity Cross-Check",
        detail: "Validates totals and flags unreadable digits.",
      },
    ],
    pipelineSteps: makeSteps(
      "Decode WebP via browser canvas and enforce 25MB limit.",
      "Apply soft percentile contrast stretch and background balance.",
      "Extract merchant, line items, taxes, and timestamps via Gemini.",
      "Cross-check arithmetic sums and compute readability score.",
      "Store record and exportable JSON/PNG artifacts locally.",
      [120, 290, 1410, 80, 70]
    ),
    metrics: {
      beforeAccuracy: 49,
      afterAccuracy: 94,
      stepBreakdown: [
        { metric: "Readability", before: 47, after: 94 },
        { metric: "Contrast", before: 52, after: 95 },
        { metric: "Line Match", before: 48, after: 93 },
      ],
      stageContribution: [
        { name: "Format Normalize", value: 18 },
        { name: "Contrast Cleanup", value: 24 },
        { name: "Gemini Vision OCR", value: 44 },
        { name: "Validation", value: 14 },
      ],
      estimatedLatencySec: 2.0,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: ["Merchant", "Date", "Items & Prices", "Subtotal & Total"],
    tryUrl: "/uploading?profile=receipts",
  },
  {
    id: "heic",
    name: "HEIC",
    shortSub: "With conversion",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "High-efficiency mobile captures converted cleanly to web-safe JPEG/PNG before running perspective flattening and structured receipt extraction.",
    supportedExtensions: [".heic", ".heif"],
    matchExtensions: [".heic", ".heif"],
    matchCategory: "Images",
    difficulties: [
      { label: "Browser Format Compatibility", severity: 88 },
      { label: "HDR Dynamic Range Glare", severity: 72 },
      { label: "Portrait Rotation Metadata", severity: 65 },
      { label: "Depth-of-Field Edge Blur", severity: 55 },
    ],
    techniques: [
      {
        name: "EXIF Orientation & Convert",
        detail: "Normalizes mobile rotation flags and image encoding.",
      },
      {
        name: "OpenCV.js Illumination Balance",
        detail: "Tames harsh phone HDR highlights across glossy paper.",
      },
      {
        name: "Perspective Warp Crop",
        detail: "Removes desk/table edges for a clean straight scan.",
      },
      {
        name: "Gemini Vision Extraction",
        detail: "Outputs verified structured JSON from real visible text.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate HEIC container, normalize orientation, and convert.",
      "Flatten HDR highlights and run OpenCV.js 4-corner warp.",
      "Extract merchant, date/time, items, and totals.",
      "Audit line-item alignment and flag glare-obscured fields.",
      "Store standardized JPEG/PNG scan and structured JSON.",
      [340, 480, 1520, 95, 85]
    ),
    metrics: {
      beforeAccuracy: 36,
      afterAccuracy: 92,
      stepBreakdown: [
        { metric: "Readability", before: 34, after: 92 },
        { metric: "Contrast", before: 39, after: 93 },
        { metric: "Line Match", before: 35, after: 91 },
      ],
      stageContribution: [
        { name: "HEIC Conversion", value: 28 },
        { name: "Lighting & Deskew", value: 24 },
        { name: "Gemini Vision OCR", value: 36 },
        { name: "Math Verification", value: 12 },
      ],
      estimatedLatencySec: 2.5,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: ["Merchant", "Date & Time", "Line Items", "Total", "Scan PNG"],
    tryUrl: "/uploading?profile=receipts",
  },
  {
    id: "scanned-receipts",
    name: "Scanned Receipts",
    shortSub: "Receipt OCR",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "Thermal store receipts and folded paper bills restored with adaptive thresholding and audited for exact subtotal, tax, and total agreement.",
    supportedExtensions: [".jpg", ".jpeg", ".png", ".tiff"],
    matchExtensions: [".jpg", ".jpeg", ".png", ".tiff"],
    matchCategory: "Images",
    difficulties: [
      { label: "Faded Thermal Ink", severity: 86 },
      { label: "Crumpled Fold Creases", severity: 80 },
      { label: "Long Narrow Aspect Ratio", severity: 68 },
      { label: "Skewed Table Angles", severity: 74 },
    ],
    techniques: [
      {
        name: "OpenCV.js 4-Corner Scanner",
        detail: "Crops dark background and warps crumpled edges flat.",
      },
      {
        name: "Adaptive Threshold Blend",
        detail: "Brightens gray thermal paper without erasing thin digits.",
      },
      {
        name: "Same-Row Price Pairing",
        detail: "Ignores modifiers lacking prices for cleaner line items.",
      },
      {
        name: "Arithmetic Integrity Check",
        detail: "Flags any mismatch in subtotal + tax vs. printed total.",
      },
    ],
    pipelineSteps: makeSteps(
      "Guardrail check MIME type and optimize resolution.",
      "Detect largest 4-corner receipt contour and warp flat.",
      "Run strict actual-text OCR across header, body, and footer.",
      "Verify subtotal + tax = total and score every line item.",
      "Persist flat white scan + JSON and open /compare view.",
      [130, 510, 1580, 110, 80]
    ),
    metrics: {
      beforeAccuracy: 32,
      afterAccuracy: 95,
      stepBreakdown: [
        { metric: "Readability", before: 28, after: 96 },
        { metric: "Contrast", before: 35, after: 95 },
        { metric: "Line Match", before: 33, after: 94 },
      ],
      stageContribution: [
        { name: "Adaptive Ink Cleanup", value: 28 },
        { name: "Perspective Warp", value: 24 },
        { name: "Gemini Vision OCR", value: 34 },
        { name: "Arithmetic Audit", value: 14 },
      ],
      estimatedLatencySec: 2.4,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: [
      "Merchant",
      "Receipt #",
      "Date & Time",
      "Items & Qty",
      "Subtotal / Tax / Total",
    ],
    tryUrl: "/uploading?profile=receipts",
  },
  {
    id: "camera-captures",
    name: "Camera Captures",
    shortSub: "Mobile photos",
    category: "Image Inputs",
    accentColor: "emerald",
    summary:
      "Real-world handheld phone snapshots taken in cafes, taxis, or dim lighting—automatically deskewed and sharpened for crisp structured extraction.",
    supportedExtensions: [".jpg", ".jpeg", ".png"],
    matchExtensions: [".jpg", ".jpeg", ".png"],
    matchCategory: "Images",
    difficulties: [
      { label: "Hand-Shake Motion Blur", severity: 74 },
      { label: "Overhead Phone Shadows", severity: 84 },
      { label: "Steep Viewing Angle", severity: 79 },
      { label: "Cluttered Background Objects", severity: 71 },
    ],
    techniques: [
      {
        name: "Illumination Map Division",
        detail: "Evens out dark shadows cast by hands or phones.",
      },
      {
        name: "OpenCV.js Deskew & Crop",
        detail: "Isolates receipt from wood tables or countertops.",
      },
      {
        name: "Mild Unsharp-Mask Filter",
        detail: "Restores legibility on slightly soft focus captures.",
      },
      {
        name: "Non-Receipt Classifier",
        detail: "Detects people/objects accurately without faking bills.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate snapshot and compress to fast upload JPEG.",
      "Normalize lighting, crop cluttered edges, and straighten.",
      "Classify receipt vs. general photo and run targeted OCR.",
      "Compute per-item confidence and highlight quality notes.",
      "Save original/cleaned images and open side-by-side view.",
      [150, 490, 1490, 95, 75]
    ),
    metrics: {
      beforeAccuracy: 35,
      afterAccuracy: 93,
      stepBreakdown: [
        { metric: "Readability", before: 31, after: 93 },
        { metric: "Contrast", before: 38, after: 94 },
        { metric: "Line Match", before: 36, after: 92 },
      ],
      stageContribution: [
        { name: "Shadow Removal", value: 30 },
        { name: "Deskew & Crop", value: 24 },
        { name: "Gemini Vision OCR", value: 34 },
        { name: "Quality Scoring", value: 12 },
      ],
      estimatedLatencySec: 2.3,
      schemaOutputFormat: "JSON / CSV / PNG",
    },
    majorOutputs: [
      "Merchant",
      "Date & Time",
      "Line Items",
      "Totals",
      "Lighting & Blur Notes",
    ],
    tryUrl: "/uploading?profile=receipts",
  },

  // ===================== AUDIO INPUTS (5) =====================
  {
    id: "wav",
    name: "WAV",
    shortSub: "Lossless audio",
    category: "Audio Inputs",
    accentColor: "purple",
    summary:
      "Uncompressed PCM audio ideal for high-accuracy verbatim speech-to-text, real Web Audio API waveform decoding, and spoken entity extraction.",
    supportedExtensions: [".wav"],
    matchExtensions: [".wav"],
    matchCategory: "Audio",
    difficulties: [
      { label: "Large Uncompressed Size", severity: 76 },
      { label: "60Hz Hum & Room Static", severity: 68 },
      { label: "Long Silence Segments", severity: 52 },
      { label: "Overlapping Speakers", severity: 60 },
    ],
    techniques: [
      {
        name: "Web Audio API Decode",
        detail: "Generates real peak waveform and exact playback duration.",
      },
      {
        name: "Gemini 3.5 Flash-Lite STT",
        detail: "Direct inline_data transcription with no fake fallback.",
      },
      {
        name: "Speaker Diarization",
        detail: "Splits turns into timestamped Speaker 1 / Speaker 2 rows.",
      },
      {
        name: "Entity Extraction Schema",
        detail: "Pulls merchant, order ID, total, email, and dates if spoken.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate WAV MIME type, range support, and 25MB guardrail.",
      "Decode exact duration and waveform peaks via AudioContext.",
      "Send inline_data to Gemini Audio for verbatim transcript.",
      "Structure speaker turns and extract strictly spoken entities.",
      "Save playable audio file + TXT/JSON transcript locally.",
      [160, 280, 1650, 95, 110]
    ),
    metrics: {
      beforeAccuracy: 48,
      afterAccuracy: 97,
      stepBreakdown: [
        { metric: "Clarity", before: 52, after: 97 },
        { metric: "Speaker ID", before: 44, after: 95 },
        { metric: "Entity Recall", before: 48, after: 98 },
      ],
      stageContribution: [
        { name: "Waveform Decode", value: 18 },
        { name: "Noise Handling", value: 20 },
        { name: "Gemini Audio STT", value: 46 },
        { name: "Entity Parsing", value: 16 },
      ],
      estimatedLatencySec: 2.3,
      schemaOutputFormat: "JSON / TXT",
    },
    majorOutputs: [
      "Verbatim Transcript",
      "Timestamped Segments",
      "Speaker Labels",
      "Spoken Entities",
      "Real Waveform",
    ],
    tryUrl: "/uploading?profile=audio",
  },
  {
    id: "mp3",
    name: "MP3",
    shortSub: "Standard audio",
    category: "Audio Inputs",
    accentColor: "purple",
    summary:
      "Compact compressed voice memos, call recordings, and meetings decoded in-browser with seekable playback and accurate verbatim transcription.",
    supportedExtensions: [".mp3"],
    matchExtensions: [".mp3"],
    matchCategory: "Audio",
    difficulties: [
      { label: "Lossy Bitrate Artifacts", severity: 62 },
      { label: "Low Vocal Gain", severity: 70 },
      { label: "Ambient Cafe / Street Noise", severity: 75 },
      { label: "Variable Bitrate Seeking", severity: 48 },
    ],
    techniques: [
      {
        name: "HTTP Range Audio Streaming",
        detail: "Enables instant waveform click-to-seek in browser player.",
      },
      {
        name: "AudioContext Peak Scan",
        detail: "Draws accurate dynamic amplitude bars from actual bytes.",
      },
      {
        name: "Gemini Audio STT",
        detail: "Transcribes real speech even with moderate background noise.",
      },
      {
        name: "Strict Null-Safe Entities",
        detail: "Leaves unspoken fields null—never hallucinates names.",
      },
    ],
    pipelineSteps: makeSteps(
      "Check audio/mpeg MIME type and verify file integrity.",
      "Decode audio buffer for real duration and seekable peaks.",
      "Transcribe full verbatim speech via Gemini 3.5 Flash-Lite.",
      "Segment speaker turns and validate mentioned values.",
      "Persist MP3 asset + transcript for TXT/JSON export.",
      [130, 250, 1590, 90, 85]
    ),
    metrics: {
      beforeAccuracy: 44,
      afterAccuracy: 95,
      stepBreakdown: [
        { metric: "Clarity", before: 46, after: 95 },
        { metric: "Speaker ID", before: 41, after: 94 },
        { metric: "Entity Recall", before: 45, after: 96 },
      ],
      stageContribution: [
        { name: "Buffer Decode", value: 16 },
        { name: "Noise Resilience", value: 24 },
        { name: "Gemini Audio STT", value: 44 },
        { name: "Entity Parsing", value: 16 },
      ],
      estimatedLatencySec: 2.1,
      schemaOutputFormat: "JSON / TXT",
    },
    majorOutputs: ["Transcript", "Speaker Segments", "Entities", "Audio Player"],
    tryUrl: "/uploading?profile=audio",
  },
  {
    id: "m4a",
    name: "M4A",
    shortSub: "AAC audio",
    category: "Audio Inputs",
    accentColor: "purple",
    summary:
      "Mobile voice memos recorded on iOS and Android devices—seamlessly normalized and transcribed with timestamps and entity extraction.",
    supportedExtensions: [".m4a", ".mp4"],
    matchExtensions: [".m4a"],
    matchCategory: "Audio",
    difficulties: [
      { label: "MIME Alias Variations", severity: 58 },
      { label: "Handheld Wind Noise", severity: 72 },
      { label: "Echo in Small Rooms", severity: 66 },
      { label: "Mixed Accent Phrasing", severity: 54 },
    ],
    techniques: [
      {
        name: "MIME Normalization",
        detail: "Maps x-m4a containers cleanly to audio/mp4 for Gemini.",
      },
      {
        name: "Web Audio API Decoder",
        detail: "Computes exact recording length and real waveform.",
      },
      {
        name: "Gemini 3.5 Flash-Lite STT",
        detail: "Preserves speaker order and exact verbatim phrasing.",
      },
      {
        name: "Timestamped Export Builder",
        detail: "Generates clean .TXT and structured .JSON outputs.",
      },
    ],
    pipelineSteps: makeSteps(
      "Normalize container MIME type and enforce size guardrail.",
      "Decode real waveform amplitude bars in browser memory.",
      "Transcribe spoken turns via inline_data Gemini Audio API.",
      "Extract dates, emails, amounts, and order IDs if spoken.",
      "Persist audio + transcript and open /compare player.",
      [140, 260, 1610, 85, 90]
    ),
    metrics: {
      beforeAccuracy: 43,
      afterAccuracy: 94,
      stepBreakdown: [
        { metric: "Clarity", before: 45, after: 94 },
        { metric: "Speaker ID", before: 40, after: 93 },
        { metric: "Entity Recall", before: 44, after: 95 },
      ],
      stageContribution: [
        { name: "MIME & Decode", value: 20 },
        { name: "Room Echo Handling", value: 22 },
        { name: "Gemini Audio STT", value: 44 },
        { name: "Entity Parsing", value: 14 },
      ],
      estimatedLatencySec: 2.2,
      schemaOutputFormat: "JSON / TXT",
    },
    majorOutputs: ["Transcript", "Timestamps", "Speaker Turns", "Entities"],
    tryUrl: "/uploading?profile=audio",
  },
  {
    id: "flac",
    name: "FLAC",
    shortSub: "High-fidelity",
    category: "Audio Inputs",
    accentColor: "purple",
    summary:
      "Lossless studio and broadcast recordings preserving full vocal frequencies for crisp diarization and precise technical terminology capture.",
    supportedExtensions: [".flac"],
    matchExtensions: [".flac"],
    matchCategory: "Audio",
    difficulties: [
      { label: "Very Large File Payloads", severity: 82 },
      { label: "High Dynamic Range Spikes", severity: 56 },
      { label: "Codec Support Across Browsers", severity: 50 },
      { label: "Multi-Track Dialogue Turns", severity: 62 },
    ],
    techniques: [
      {
        name: "Graceful Codec Fallback",
        detail: "Still transcribes cleanly even if waveform decode skips.",
      },
      {
        name: "Range-Served Playback",
        detail: "Streams lossless bytes smoothly without stalling UI.",
      },
      {
        name: "Gemini 3.5 Flash-Lite STT",
        detail: "Captures nuanced phrasing and punctuation faithfully.",
      },
      {
        name: "Confidence Calibration",
        detail: "Reports honest transcription accuracy per segment.",
      },
    ],
    pipelineSteps: makeSteps(
      "Verify FLAC header and enforce 25MB upload threshold.",
      "Attempt AudioContext waveform peak decode gracefully.",
      "Send lossless inline_data directly to Gemini Audio.",
      "Parse timestamped speakers, entities, and quality flags.",
      "Store FLAC file + transcript for instant replay & export.",
      [180, 310, 1740, 95, 115]
    ),
    metrics: {
      beforeAccuracy: 54,
      afterAccuracy: 98,
      stepBreakdown: [
        { metric: "Clarity", before: 58, after: 98 },
        { metric: "Speaker ID", before: 50, after: 97 },
        { metric: "Entity Recall", before: 54, after: 98 },
      ],
      stageContribution: [
        { name: "Lossless Decode", value: 18 },
        { name: "Dynamic Handling", value: 16 },
        { name: "Gemini Audio STT", value: 50 },
        { name: "Entity Parsing", value: 16 },
      ],
      estimatedLatencySec: 2.4,
      schemaOutputFormat: "JSON / TXT",
    },
    majorOutputs: [
      "Verbatim Transcript",
      "Speaker Labels",
      "Entities",
      "Accuracy %",
    ],
    tryUrl: "/uploading?profile=audio",
  },
  {
    id: "ogg",
    name: "OGG",
    shortSub: "Vorbis compressed",
    category: "Audio Inputs",
    accentColor: "purple",
    summary:
      "Lightweight messaging voice notes and browser-native recordings optimized for fast transcription and clean shareable transcripts.",
    supportedExtensions: [".ogg", ".oga", ".webm"],
    matchExtensions: [".ogg", ".oga", ".webm"],
    matchCategory: "Audio",
    difficulties: [
      { label: "Packet Loss / Clipping", severity: 64 },
      { label: "Narrowband Voice Codec", severity: 68 },
      { label: "Background Keyboard Noise", severity: 58 },
      { label: "Container Metadata Gaps", severity: 52 },
    ],
    techniques: [
      {
        name: "Browser MediaRecorder Ready",
        detail: "Direct compatibility with live mic recordings.",
      },
      {
        name: "Dynamic Duration Fallback",
        detail: "Uses AudioContext duration when headers omit length.",
      },
      {
        name: "Gemini Audio Transcription",
        detail: "Extracts real words accurately from low-bitrate audio.",
      },
      {
        name: "JSON & TXT Formatter",
        detail: "Exports timestamped dialogue cleanly with 1 click.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate OGG/WebM MIME type and size constraint.",
      "Compute exact duration and peaks via Web Audio API.",
      "Transcribe actual speech using Gemini 3.5 Flash-Lite.",
      "Tag speakers and isolate real spoken entities.",
      "Save playable asset + transcript in local database.",
      [120, 240, 1520, 80, 75]
    ),
    metrics: {
      beforeAccuracy: 40,
      afterAccuracy: 93,
      stepBreakdown: [
        { metric: "Clarity", before: 42, after: 93 },
        { metric: "Speaker ID", before: 38, after: 92 },
        { metric: "Entity Recall", before: 40, after: 94 },
      ],
      stageContribution: [
        { name: "Codec Normalize", value: 18 },
        { name: "Noise Handling", value: 26 },
        { name: "Gemini Audio STT", value: 42 },
        { name: "Entity Parsing", value: 14 },
      ],
      estimatedLatencySec: 2.0,
      schemaOutputFormat: "JSON / TXT",
    },
    majorOutputs: ["Transcript", "Segments", "Entities", "Duration & Waveform"],
    tryUrl: "/uploading?profile=audio",
  },

  // ===================== DOCUMENTS (4) =====================
  {
    id: "pdf-invoices",
    name: "PDF Invoices",
    shortSub: "Single-page billing",
    category: "Documents",
    accentColor: "blue",
    summary:
      "Structured vendor invoices and billing PDFs parsed into clean header metadata, line-item tables, and validated subtotal/tax totals.",
    supportedExtensions: [".pdf"],
    matchExtensions: [".pdf"],
    matchCategory: "Documents",
    difficulties: [
      { label: "Multi-Column Layout Shifts", severity: 76 },
      { label: "Embedded Raster Pages", severity: 72 },
      { label: "Inconsistent Table Borders", severity: 68 },
      { label: "Currency & Tax Variants", severity: 60 },
    ],
    techniques: [
      {
        name: "Ingest Guardrail & >25MB Check",
        detail: "Flags oversized PDFs with compression modal workflow.",
      },
      {
        name: "Layout-Aware Table Parser",
        detail: "Groups invoice numbers, vendors, due dates, and rows.",
      },
      {
        name: "Zod / JSON Schema Typing",
        detail: "Normalizes billing outputs into consistent keys.",
      },
      {
        name: "CSV / JSON / Markdown Export",
        detail: "Enables instant spreadsheet or API downstream import.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate PDF signature, page count, and 25MB threshold.",
      "Detect raster vs. selectable text and deskew pages.",
      "Extract invoice metadata, headings, and line-item tables.",
      "Cross-check subtotal + tax against total balance due.",
      "Save structured record with CSV/JSON/Markdown exports.",
      [150, 390, 1420, 110, 90]
    ),
    metrics: {
      beforeAccuracy: 52,
      afterAccuracy: 97,
      stepBreakdown: [
        { metric: "Legibility", before: 54, after: 98 },
        { metric: "Table Grid", before: 48, after: 96 },
        { metric: "Field Match", before: 53, after: 97 },
      ],
      stageContribution: [
        { name: "Page Inspection", value: 20 },
        { name: "Layout Parsing", value: 30 },
        { name: "OCR & Extraction", value: 34 },
        { name: "Math & Schema Check", value: 16 },
      ],
      estimatedLatencySec: 2.2,
      schemaOutputFormat: "JSON / CSV / MD",
    },
    majorOutputs: [
      "Vendor",
      "Invoice #",
      "Due Date",
      "Line-Item Tables",
      "Total Due",
    ],
    tryUrl: "/uploading?profile=documents",
  },
  {
    id: "multi-page-receipts",
    name: "Multi-page Receipts",
    shortSub: "Batch PDF reports",
    category: "Documents",
    accentColor: "blue",
    summary:
      "Multi-page expense packets and bundled receipt PDFs split page-by-page with compact preview pagination and unified export summaries.",
    supportedExtensions: [".pdf"],
    matchExtensions: [".pdf"],
    matchCategory: "Documents",
    difficulties: [
      { label: "Mixed Page Orientations", severity: 74 },
      { label: "File Sizes Exceeding 25MB", severity: 82 },
      { label: "Continuation Tables Across Pages", severity: 78 },
      { label: "Duplicate Page Scans", severity: 48 },
    ],
    techniques: [
      {
        name: "Integrated >25MB Compressor",
        detail: "Reduces bloated multi-page scans before batch parsing.",
      },
      {
        name: "Page-Indexed Previewer",
        detail: "Navigate Page 1 / N cleanly alongside parsed summaries.",
      },
      {
        name: "Cross-Page Row Stitching",
        detail: "Combines split line items into one validated ledger.",
      },
      {
        name: "Combined CSV Aggregator",
        detail: "Exports every verified line item into a single CSV.",
      },
    ],
    pipelineSteps: makeSteps(
      "Inspect file size; trigger Compression Modal if >25MB.",
      "Split packet into indexed pages and normalize skew.",
      "Run layout extraction and detect headings per page.",
      "Aggregate totals and verify cross-page arithmetic.",
      "Store summary record and enable CSV/JSON downloads.",
      [210, 460, 1680, 130, 100]
    ),
    metrics: {
      beforeAccuracy: 45,
      afterAccuracy: 96,
      stepBreakdown: [
        { metric: "Legibility", before: 46, after: 97 },
        { metric: "Table Grid", before: 42, after: 95 },
        { metric: "Field Match", before: 47, after: 96 },
      ],
      stageContribution: [
        { name: "Compression & Split", value: 24 },
        { name: "Layout Parsing", value: 28 },
        { name: "Batch Extraction", value: 32 },
        { name: "Aggregation Audit", value: 16 },
      ],
      estimatedLatencySec: 2.6,
      schemaOutputFormat: "JSON / CSV / MD",
    },
    majorOutputs: [
      "Page Count",
      "Detected Headings",
      "Combined Line Items",
      "Grand Total",
    ],
    tryUrl: "/uploading?profile=documents",
  },
  {
    id: "scanned-documents",
    name: "Scanned Documents",
    shortSub: "OCR extraction",
    category: "Documents",
    accentColor: "blue",
    summary:
      "Flatbed or mobile-scanned paperwork converted from non-searchable raster images into clean structured summaries and exportable records.",
    supportedExtensions: [".pdf", ".tiff", ".tif"],
    matchExtensions: [".pdf", ".tiff", ".tif"],
    matchCategory: "Documents",
    difficulties: [
      { label: "Non-Searchable Raster Text", severity: 88 },
      { label: "Page Skew & Margins", severity: 76 },
      { label: "Stains & Background Artifacts", severity: 70 },
      { label: "Low-DPI Scan Softness", severity: 64 },
    ],
    techniques: [
      {
        name: "Deskew & Binarization",
        detail: "Aligns tilted lines and clears speckled scanner noise.",
      },
      {
        name: "Multimodal Document OCR",
        detail: "Recovers printed paragraphs, keys, and numeric tables.",
      },
      {
        name: "Heading & Section Detection",
        detail: "Organizes extracted text into scannable summaries.",
      },
      {
        name: "Structured JSON Export",
        detail: "Outputs clean machine-readable payloads locally.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate scanned document MIME and page bounds.",
      "Denoise scanner speckles, straighten skew, boost contrast.",
      "Run OCR extraction and section heading detection.",
      "Verify required metadata keys and confidence thresholds.",
      "Persist record and export JSON/CSV/Markdown.",
      [140, 440, 1510, 95, 85]
    ),
    metrics: {
      beforeAccuracy: 30,
      afterAccuracy: 95,
      stepBreakdown: [
        { metric: "Legibility", before: 28, after: 96 },
        { metric: "Searchability", before: 0, after: 100 },
        { metric: "Field Match", before: 34, after: 94 },
      ],
      stageContribution: [
        { name: "Noise & Stain Cleanup", value: 26 },
        { name: "Deskewing", value: 22 },
        { name: "OCR Extraction", value: 38 },
        { name: "Verification", value: 14 },
      ],
      estimatedLatencySec: 2.3,
      schemaOutputFormat: "JSON / CSV / MD",
    },
    majorOutputs: [
      "Section Headings",
      "Key-Value Metadata",
      "Extracted Tables",
      "Summary",
    ],
    tryUrl: "/uploading?profile=documents",
  },
  {
    id: "docx-invoices",
    name: "DOCX Invoices",
    shortSub: "Word document parsing",
    category: "Documents",
    accentColor: "blue",
    summary:
      "Editable Word invoice templates structured cleanly into vendor metadata, itemized rows, and standardized JSON/CSV exports.",
    supportedExtensions: [".docx", ".doc"],
    matchExtensions: [".docx", ".doc"],
    matchCategory: "Documents",
    difficulties: [
      { label: "Merged Table Cells", severity: 72 },
      { label: "Nested Text Boxes", severity: 66 },
      { label: "Custom Header / Footer Fields", severity: 58 },
      { label: "Inconsistent Date Formatting", severity: 52 },
    ],
    techniques: [
      {
        name: "XML Layout Inspection",
        detail: "Preserves semantic headings, paragraphs, and tables.",
      },
      {
        name: "Header/Footer Key Extractor",
        detail: "Captures invoice numbers and dates outside body tables.",
      },
      {
        name: "Numeric Normalization",
        detail: "Standardizes currency values and tax percentages.",
      },
      {
        name: "Unified Export Schema",
        detail: "Outputs identical JSON/CSV shape as scanned PDFs.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate DOCX archive structure and ingest guardrails.",
      "Unwrap headers, footers, and nested table XML blocks.",
      "Extract vendor keys, billing items, and currency totals.",
      "Run schema validation and arithmetic consistency checks.",
      "Persist standardized JSON and expose CSV export.",
      [110, 260, 820, 80, 70]
    ),
    metrics: {
      beforeAccuracy: 64,
      afterAccuracy: 98,
      stepBreakdown: [
        { metric: "Structure", before: 66, after: 99 },
        { metric: "Table Grid", before: 60, after: 97 },
        { metric: "Field Match", before: 65, after: 98 },
      ],
      stageContribution: [
        { name: "Archive Validation", value: 16 },
        { name: "XML Unwrapping", value: 28 },
        { name: "Field Mapping", value: 38 },
        { name: "Schema Check", value: 18 },
      ],
      estimatedLatencySec: 1.3,
      schemaOutputFormat: "JSON / CSV",
    },
    majorOutputs: ["Vendor", "Invoice #", "Line Items", "Subtotal / Tax / Total"],
    tryUrl: "/uploading?profile=documents",
  },

  // ===================== LIVE IMAGES & CAPTURE (3) =====================
  {
    id: "live-camera",
    name: "Live Camera",
    shortSub: "Instant capture",
    category: "Live Images & Capture",
    accentColor: "amber",
    summary:
      "Browser webcam/phone camera capture powered by getUserMedia with snapshot review, OpenCV.js flattening, and instant Gemini Vision OCR.",
    supportedExtensions: ["camera://png"],
    matchExtensions: [".png"],
    matchCategory: "Images",
    difficulties: [
      { label: "Webcam Motion Blur", severity: 80 },
      { label: "Uneven Desk Lighting", severity: 76 },
      { label: "Tilted Holding Posture", severity: 74 },
      { label: "Permission / Device Absence", severity: 45 },
    ],
    techniques: [
      {
        name: "getUserMedia Live Stream",
        detail: "Direct in-browser preview with Retake & Use Photo controls.",
      },
      {
        name: "Canvas PNG Snapshot",
        detail: "Converts live frame into a compressed upload payload.",
      },
      {
        name: "OpenCV.js Auto-Crop",
        detail: "Finds paper edges and removes surrounding desk clutter.",
      },
      {
        name: "Gemini Vision Extraction",
        detail: "Extracts real fields and auto-opens /compare view.",
      },
    ],
    pipelineSteps: makeSteps(
      "Request camera permission and render live video preview.",
      "Capture snapshot frame, compress, and flatten with OpenCV.js.",
      "Run Gemini 3.5 Flash-Lite OCR and classification.",
      "Validate real visible fields and assign readability score.",
      "Persist snapshot + enhanced scan and open /compare.",
      [180, 470, 1460, 90, 80]
    ),
    metrics: {
      beforeAccuracy: 34,
      afterAccuracy: 92,
      stepBreakdown: [
        { metric: "Readability", before: 30, after: 92 },
        { metric: "Contrast", before: 36, after: 93 },
        { metric: "Line Match", before: 35, after: 91 },
      ],
      stageContribution: [
        { name: "Stream Capture", value: 18 },
        { name: "OpenCV Auto-Crop", value: 28 },
        { name: "Gemini Vision OCR", value: 40 },
        { name: "Validation", value: 14 },
      ],
      estimatedLatencySec: 2.3,
      schemaOutputFormat: "JSON / PNG",
    },
    majorOutputs: ["Captured PNG", "Merchant", "Line Items", "Totals"],
    tryUrl: "/uploading",
  },
  {
    id: "mobile-sync",
    name: "Mobile Sync",
    shortSub: "Real-time upload",
    category: "Live Images & Capture",
    accentColor: "amber",
    summary:
      "Responsive mobile-ready capture workflow designed for snapping receipts or recording voice memos on the go and syncing directly to the database.",
    supportedExtensions: [".jpg", ".png", ".m4a", ".wav"],
    matchExtensions: [".jpg", ".jpeg", ".png", ".m4a", ".wav"],
    matchCategory: "Images",
    difficulties: [
      { label: "Fluctuating Mobile Bandwidth", severity: 72 },
      { label: "Oversized Phone Photos", severity: 78 },
      { label: "Portrait / Landscape Drift", severity: 60 },
      { label: "Mixed Media Types", severity: 56 },
    ],
    techniques: [
      {
        name: "Client-Side Compression",
        detail: "Cuts upload payloads by up to 90% before network transfer.",
      },
      {
        name: "Auto-Detect MIME Router",
        detail: "Dispatches images to OCR and audio to STT automatically.",
      },
      {
        name: "Responsive Touch Controls",
        detail: "Optimized mobile upload hub and comparison layout.",
      },
      {
        name: "Instant DB Persistence",
        detail: "Saves every synced upload safely in records.json.",
      },
    ],
    pipelineSteps: makeSteps(
      "Detect media MIME type and shrink large mobile payload.",
      "Route images to OpenCV.js and audio to Web Audio API.",
      "Run Gemini Vision OCR or Gemini Audio transcription.",
      "Verify schema fields and compute honest confidence.",
      "Persist record and update workspace KPIs immediately.",
      [140, 360, 1480, 85, 75]
    ),
    metrics: {
      beforeAccuracy: 42,
      afterAccuracy: 94,
      stepBreakdown: [
        { metric: "Readability", before: 40, after: 94 },
        { metric: "Transfer Speed", before: 35, after: 96 },
        { metric: "Field Match", before: 44, after: 93 },
      ],
      stageContribution: [
        { name: "Payload Shrink", value: 26 },
        { name: "MIME Routing", value: 18 },
        { name: "Gemini Extraction", value: 42 },
        { name: "Sync & Save", value: 14 },
      ],
      estimatedLatencySec: 2.1,
      schemaOutputFormat: "JSON / CSV / TXT",
    },
    majorOutputs: ["Synced Media", "Extracted JSON", "Live KPIs"],
    tryUrl: "/uploading",
  },
  {
    id: "video-frames",
    name: "Video Frames",
    shortSub: "Extract from stream",
    category: "Live Images & Capture",
    accentColor: "amber",
    summary:
      "Key frame extraction concept for pulling sharp receipt or document frames from short walkthrough videos and running standard OCR enhancement.",
    supportedExtensions: [".mp4", ".webm", ".mov"],
    matchExtensions: [".mp4", ".webm", ".mov"],
    matchCategory: "Images",
    difficulties: [
      { label: "Inter-Frame Motion Blur", severity: 84 },
      { label: "Auto-Exposure Flicker", severity: 70 },
      { label: "Redundant Duplicate Frames", severity: 78 },
      { label: "High Video Bitrate Size", severity: 80 },
    ],
    techniques: [
      {
        name: "Sharpness Keyframe Scoring",
        detail: "Selects the clearest document frame before running OCR.",
      },
      {
        name: "OpenCV.js Perspective Crop",
        detail: "Flattens document cleanly from angled camera pans.",
      },
      {
        name: "Adaptive Lighting Cleanup",
        detail: "Stabilizes uneven exposure across captured frames.",
      },
      {
        name: "Gemini Vision Extraction",
        detail: "Converts selected frame into verified JSON data.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate container stream and check size limit.",
      "Sample candidate frames and score sharpness/edges.",
      "Crop best frame with OpenCV.js and run Gemini OCR.",
      "Validate extracted fields and confidence scores.",
      "Save best frame scan + structured JSON payload.",
      [220, 560, 1520, 95, 85]
    ),
    metrics: {
      beforeAccuracy: 31,
      afterAccuracy: 91,
      stepBreakdown: [
        { metric: "Frame Sharpness", before: 29, after: 92 },
        { metric: "Contrast", before: 33, after: 91 },
        { metric: "Field Match", before: 31, after: 90 },
      ],
      stageContribution: [
        { name: "Keyframe Selection", value: 30 },
        { name: "Contour Flatten", value: 22 },
        { name: "Gemini Vision OCR", value: 36 },
        { name: "Validation", value: 12 },
      ],
      estimatedLatencySec: 2.5,
      schemaOutputFormat: "JSON / PNG",
    },
    majorOutputs: ["Best Keyframe PNG", "Merchant", "Line Items", "Confidence %"],
    tryUrl: "/uploading",
  },

  // ===================== MANUAL INPUT & FORMS (3) =====================
  {
    id: "manual-form",
    name: "Manual Form",
    shortSub: "Key-value entry",
    category: "Manual Input & Forms",
    accentColor: "rose",
    summary:
      "Structured fallback for manually entering or correcting key-value fields whenever source scans are severely torn or illegible.",
    supportedExtensions: ["form://json"],
    matchExtensions: [],
    matchCategory: "Documents",
    difficulties: [
      { label: "Human Typo Risk", severity: 58 },
      { label: "Missing Subtotal / Tax Math", severity: 52 },
      { label: "Inconsistent Date Formats", severity: 48 },
      { label: "Duplicate Record Entry", severity: 44 },
    ],
    techniques: [
      {
        name: "Typed Field Validation",
        detail: "Ensures numeric totals, dates, and required keys conform.",
      },
      {
        name: "Live Arithmetic Check",
        detail: "Instantly verifies subtotal + tax equals total.",
      },
      {
        name: "One-Click JSON / CSV Export",
        detail: "Saves verified entries alongside AI-extracted records.",
      },
      {
        name: "Persistent Local DB Save",
        detail: "Retains edits safely across browser refreshes.",
      },
    ],
    pipelineSteps: makeSteps(
      "Capture structured key-value input fields from user.",
      "Normalize date, currency, and numeric decimals.",
      "Map fields into canonical ScanAndSpeak JSON schema.",
      "Verify arithmetic consistency and completeness.",
      "Persist entry in records.json for CSV/JSON export.",
      [40, 50, 60, 45, 55]
    ),
    metrics: {
      beforeAccuracy: 78,
      afterAccuracy: 99,
      stepBreakdown: [
        { metric: "Schema Fit", before: 74, after: 100 },
        { metric: "Math Integrity", before: 80, after: 99 },
        { metric: "Completeness", before: 80, after: 98 },
      ],
      stageContribution: [
        { name: "Input Parsing", value: 24 },
        { name: "Normalization", value: 22 },
        { name: "Math Verification", value: 30 },
        { name: "Persistence", value: 24 },
      ],
      estimatedLatencySec: 0.3,
      schemaOutputFormat: "JSON / CSV",
    },
    majorOutputs: ["Merchant", "Date", "Line Items", "Verified Totals"],
    tryUrl: "/uploading",
  },
  {
    id: "paste-clipboard",
    name: "Paste Clipboard",
    shortSub: "Image & text paste",
    category: "Manual Input & Forms",
    accentColor: "rose",
    summary:
      "Instant Ctrl+V ingestion for screenshots, copied receipt photos, or raw text snippets directly anywhere inside the Uploading workspace.",
    supportedExtensions: ["clipboard://image", "clipboard://text"],
    matchExtensions: [".txt"],
    matchCategory: "Images",
    difficulties: [
      { label: "Clipboard Permission Prompts", severity: 56 },
      { label: "Mixed Image / Plain Text Payloads", severity: 62 },
      { label: "Unstructured Pasted Line Breaks", severity: 54 },
      { label: "Missing File Extension Context", severity: 48 },
    ],
    techniques: [
      {
        name: "Global Ctrl+V Paste Listener",
        detail: "Safely ignores active search inputs while capturing images.",
      },
      {
        name: "Clipboard API Read Fallback",
        detail: "Supports button click via navigator.clipboard.read().",
      },
      {
        name: "Auto File Wrapper",
        detail: "Names pasted blobs cleanly with ISO timestamps.",
      },
      {
        name: "Instant Pipeline Routing",
        detail: "Dispatches pasted images straight to Gemini Vision.",
      },
    ],
    pipelineSteps: makeSteps(
      "Capture clipboard image blob or text snippet on Ctrl+V.",
      "Wrap into timestamped File and compress if image.",
      "Route image payloads to Gemini Vision OCR & OpenCV.js.",
      "Validate schema fields and compute readability score.",
      "Save record and auto-open /compare summary view.",
      [60, 290, 1410, 80, 75]
    ),
    metrics: {
      beforeAccuracy: 46,
      afterAccuracy: 95,
      stepBreakdown: [
        { metric: "Capture Speed", before: 50, after: 98 },
        { metric: "Readability", before: 44, after: 94 },
        { metric: "Field Match", before: 44, after: 94 },
      ],
      stageContribution: [
        { name: "Clipboard Capture", value: 20 },
        { name: "Auto Wrapping", value: 16 },
        { name: "Gemini Vision OCR", value: 48 },
        { name: "Schema Save", value: 16 },
      ],
      estimatedLatencySec: 1.9,
      schemaOutputFormat: "JSON / PNG",
    },
    majorOutputs: ["Timestamped File", "Extracted JSON", "Cleaned Preview"],
    tryUrl: "/uploading",
  },
  {
    id: "direct-csv-upload",
    name: "Direct CSV Upload",
    shortSub: "Structured tables",
    category: "Manual Input & Forms",
    accentColor: "rose",
    summary:
      "Fast delimiter-aware parsing and numeric validation for financial tables, expense exports, and ledger CSV files.",
    supportedExtensions: [".csv", ".tsv"],
    matchExtensions: [".csv", ".tsv"],
    matchCategory: "Documents",
    difficulties: [
      { label: "Inconsistent Delimiters", severity: 60 },
      { label: "Mixed Currency Symbols", severity: 66 },
      { label: "Quoted Commas & Escaping", severity: 58 },
      { label: "Missing / Null Numeric Cells", severity: 54 },
    ],
    techniques: [
      {
        name: "Delimiter & Header Sniffer",
        detail: "Detects commas, tabs, and column schemas automatically.",
      },
      {
        name: "Numeric Sanity Validator",
        detail: "Audits row counts, totals, and null anomalies cleanly.",
      },
      {
        name: "Normalized UTF-8 Export",
        detail: "Outputs clean combined CSV & JSON reports.",
      },
      {
        name: "Persistent Local Storage",
        detail: "Keeps ledger imports searchable in workspace history.",
      },
    ],
    pipelineSteps: makeSteps(
      "Validate CSV/TSV extension and enforce 25MB limit.",
      "Sniff delimiter, normalize quotes, and trim whitespace.",
      "Map header columns into typed tabular records.",
      "Validate numeric cells and flag null or sum anomalies.",
      "Persist metadata & export combined JSON/CSV.",
      [50, 110, 240, 120, 60]
    ),
    metrics: {
      beforeAccuracy: 68,
      afterAccuracy: 99,
      stepBreakdown: [
        { metric: "Delimiter Fit", before: 70, after: 100 },
        { metric: "Numeric Audit", before: 62, after: 99 },
        { metric: "Schema Match", before: 72, after: 99 },
      ],
      stageContribution: [
        { name: "Delimiter Parsing", value: 26 },
        { name: "Type Casting", value: 24 },
        { name: "Numeric Validation", value: 32 },
        { name: "Storage & Export", value: 18 },
      ],
      estimatedLatencySec: 0.6,
      schemaOutputFormat: "JSON / CSV",
    },
    majorOutputs: [
      "Row / Column Count",
      "Column Schema",
      "Validated Totals",
      "Combined CSV",
    ],
    tryUrl: "/uploading?profile=tables",
  },
];

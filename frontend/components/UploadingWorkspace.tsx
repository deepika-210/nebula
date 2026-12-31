"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import {
  AlertCircle,
  Archive,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardPaste,
  Clock,
  CloudUpload,
  Database,
  Download,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Files,
  FlaskConical,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Mic,
  ReceiptText,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  buildOversizedInfo,
  DEFAULT_OVERSIZED_DEMO,
  EXTRACTION_PROFILE_CONFIGS,
  formatBytesToMB,
  type DriveSampleFile,
  type ExtractionProfileId,
  type FilterCategory,
  type OversizedFileInfo,
} from "@/lib/workspaceData";
import type { DbRecord, WorkspaceKpis } from "@/lib/recordTypes";
import { CompressionModal } from "./CompressionModal";
import { RecordDetailModal } from "./RecordDetailModal";
import { CameraModal } from "./CameraModal";
import { AudioRecorderModal } from "./AudioRecorderModal";
import { GoogleDriveModal } from "./GoogleDriveModal";
import { DatasetPickerModal } from "./DatasetPickerModal";
import { GoogleIcon } from "./GoogleIcon";
import { NebulaLogo } from "./NebulaLogo";
import { useUploadedFiles } from "./UploadedFilesProvider";
import { compressImageForUpload } from "@/lib/imageEnhancer";
import { decodeAudioWaveform } from "@/lib/audioUtils";
import {
  enhancePdfPageImage,
  renderPdfPageToImage,
} from "@/lib/pdfPageRenderer";
import { deletePdfBlob, savePdfBlob } from "@/lib/pdfBlobStore";

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read file as data URL."));
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("File read failed."));
    reader.readAsDataURL(file);
  });
}

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const BLOCKED_EXTENSIONS = [".exe", ".bat", ".sh", ".cmd", ".msi", ".scr"];

const PROFILE_ICONS: Record<ExtractionProfileId, typeof Sparkles> = {
  auto: Sparkles,
  receipts: ReceiptText,
  audio: Mic,
  documents: Files,
  tables: BarChart3,
};

interface ToastItem {
  id: string;
  tone: "info" | "success" | "error";
  text: string;
}

interface ActiveJob {
  id: string;
  name: string;
  sizeLabel: string;
  pipelineLabel: string;
  progress: number;
  step: 0 | 1 | 2;
  statusLabel: string;
}

interface BatchStatus {
  active: boolean;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  currentFileName: string;
}

const FILTER_TABS: FilterCategory[] = [
  "All",
  "Images",
  "Audio",
  "Documents",
  "Failed",
];

function getStatusBadgeClass(status: DbRecord["status"]) {
  if (status === "Completed") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300";
  }
  return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300";
}

function getFileCategory(fileName: string, mimeType = ""): Exclude<FilterCategory, "All"> {
  const lower = fileName.toLowerCase();
  if (
    mimeType.startsWith("image/") ||
    /\.(jpg|jpeg|png|webp|heic|tiff|bmp|gif)$/.test(lower)
  ) {
    return "Images";
  }
  if (
    mimeType.startsWith("audio/") ||
    /\.(wav|mp3|m4a|aac|mpeg|flac|ogg|oga|opus|webm)$/.test(lower)
  ) {
    return "Audio";
  }
  if (BLOCKED_EXTENSIONS.some((ext) => lower.endsWith(ext))) return "Failed";
  return "Documents";
}

export function UploadingWorkspace() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const isAuthenticated = status === "authenticated" && Boolean(session?.user);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const { saveImageFile, removePreview } = useUploadedFiles();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const presetsRef = useRef<HTMLDivElement>(null);
  const idCounterRef = useRef(1);
  const batchQueueRef = useRef<Array<{ file: File; sourceLabel?: string }>>([]);
  const isBatchRunningRef = useRef(false);
  const oversizedSourceFileRef = useRef<File | null>(null);

  const [selectedProfile, setSelectedProfile] =
    useState<ExtractionProfileId>("auto");
  const [isDragging, setIsDragging] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [notice, setNotice] = useState<ToastItem | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [jobs, setJobs] = useState<ActiveJob[]>([]);
  const [batchStatus, setBatchStatus] = useState<BatchStatus>({
    active: false,
    total: 0,
    completed: 0,
    succeeded: 0,
    failed: 0,
    currentFileName: "",
  });
  const [records, setRecords] = useState<DbRecord[]>([]);
  const [kpis, setKpis] = useState<WorkspaceKpis>({
    totalProcessed: 0,
    avgProcessingTime: null,
    overallAccuracy: null,
  });
  const [isLoadingRecords, setIsLoadingRecords] = useState(true);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterCategory>("All");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [datasetOpen, setDatasetOpen] = useState(false);

  const [compressionOpen, setCompressionOpen] = useState(false);
  const [oversizedFile, setOversizedFile] = useState<OversizedFileInfo | null>(
    null
  );

  const [jsonRecord, setJsonRecord] = useState<DbRecord | null>(null);

  const activeProfileConfig = useMemo(
    () =>
      EXTRACTION_PROFILE_CONFIGS.find((p) => p.id === selectedProfile) ??
      EXTRACTION_PROFILE_CONFIGS[0],
    [selectedProfile]
  );

  const nextId = useCallback((prefix: string) => {
    idCounterRef.current += 1;
    return `${prefix}-${Date.now()}-${idCounterRef.current}`;
  }, []);

  const pushToast = useCallback(
    (tone: ToastItem["tone"], text: string) => {
      const id = nextId("toast");
      const item: ToastItem = { id, tone, text };
      setNotice(item);
      setToasts((prev) => [item, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [nextId]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load real persisted records and KPIs strictly from GET /api/records
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;

    async function fetchInitial() {
      try {
        const res = await fetch("/api/records", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to fetch saved records.");
        const data = (await res.json()) as {
          records: DbRecord[];
          kpis: WorkspaceKpis;
        };
        if (!active) return;
        setRecords(Array.isArray(data.records) ? data.records : []);
        if (data.kpis) setKpis(data.kpis);
      } catch {
        if (active) {
          pushToast("error", "Could not load saved records from database.");
        }
      } finally {
        if (active) setIsLoadingRecords(false);
      }
    }

    void fetchInitial();
    return () => {
      active = false;
    };
  }, [isAuthenticated, pushToast]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        presetsRef.current &&
        !presetsRef.current.contains(event.target as Node)
      ) {
        setPresetsOpen(false);
      }
    }
    if (presetsOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [presetsOpen]);

  const persistRecord = useCallback(
    async (payload: Record<string, unknown>): Promise<DbRecord | null> => {
      const enrichedPayload = {
        ...payload,
        userEmail:
          typeof payload.userEmail === "string"
            ? payload.userEmail
            : (session?.user?.email ?? null),
      };
      const res = await fetch("/api/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(enrichedPayload),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Failed to save record.");
      }
      const data = (await res.json()) as {
        record: DbRecord;
        kpis: WorkspaceKpis;
      };
      setRecords((prev) => [data.record, ...prev]);
      if (data.kpis) setKpis(data.kpis);
      setCurrentPage(1);
      return data.record;
    },
    [session?.user?.email]
  );

  const updateJob = useCallback((jobId: string, patch: Partial<ActiveJob>) => {
    setJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, ...patch } : j))
    );
  }, []);

  const removeJob = useCallback((jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const recordBlockedFile = useCallback(
    async (fileName: string, fileSize: number, reason?: string) => {
      const securityReason =
        reason || "Unsupported/executable MIME type blocked";
      const sizeLabel = `${Math.max(0.1, formatBytesToMB(fileSize))} MB`;
      try {
        await persistRecord({
          fileName,
          mimeType: "application/x-msdownload",
          fileSize,
          sizeLabel,
          category: "Failed",
          contentType: "Executable / Blocked",
          pipelineType: "Ingest Guardrail (src/ingest.py)",
          detectedType: "blocked",
          isDocumentOrReceipt: false,
          summary: `Upload rejected by ingest guardrails: ${securityReason}.`,
          detectedIssues: [securityReason],
          accuracy: null,
          processingTime: 0,
          status: "Failed",
          availability: securityReason,
          extractedJson: {
            file: fileName,
            status: "REJECTED",
            guardrail: "src/ingest.py",
            reason: securityReason,
            timestamp: new Date().toISOString(),
          },
        });
        pushToast(
          "error",
          `Blocked "${fileName}": ${securityReason}. Saved under Failed tab.`
        );
      } catch (err) {
        pushToast(
          "error",
          err instanceof Error ? err.message : "Failed to log blocked file."
        );
      }
    },
    [persistRecord, pushToast]
  );

  const analyzeAndPersistPdf = useCallback(
    async (
      file: File,
      options?: {
        sourceLabel?: string;
        shouldRedirect?: boolean;
        compressionInfo?: OversizedFileInfo;
      }
    ): Promise<boolean> => {
      const shouldRedirect = options?.shouldRedirect !== false;
      const sourceLabel = options?.sourceLabel;
      const compressionInfo = options?.compressionInfo;
      const jobId = nextId("job");
      const sizeLabel = compressionInfo
        ? `${compressionInfo.compressedSizeMB} MB`
        : `${Math.max(0.1, formatBytesToMB(file.size))} MB`;
      const effectiveFileSize = compressionInfo
        ? Math.round(compressionInfo.compressedSizeMB * 1024 * 1024)
        : file.size;
      const compressedNote = compressionInfo
        ? `Compressed from ${compressionInfo.sizeMB} MB → ${compressionInfo.compressedSizeMB} MB (-${compressionInfo.reductionPercent}%)`
        : undefined;

      setJobs((prev) => [
        {
          id: jobId,
          name: file.name,
          sizeLabel,
          pipelineLabel: "Gemini PDF + Week 2 Verifier",
          progress: 25,
          step: 0,
          statusLabel: compressionInfo
            ? "Uploading compressed PDF to Gemini..."
            : "Uploading PDF to Gemini...",
        },
        ...prev,
      ]);

      try {
        const formData = new FormData();
        formData.append("file", file);

        // Render page 1 of the actual PDF in parallel so /compare displays it automatically even after reload
        const pagePreviewPromise = renderPdfPageToImage(file, 1, {
          maxEdge: 1280,
          quality: 0.82,
          mimeType: "image/jpeg",
        }).catch(() => null);

        updateJob(jobId, {
          progress: 55,
          step: 1,
          statusLabel: "Extracting lines & running Week 2 verification...",
        });

        const [pdfRes, pagePreview] = await Promise.all([
          fetch("/api/analyze-pdf", {
            method: "POST",
            body: formData,
          }),
          pagePreviewPromise,
        ]);

        const pdfBody = (await pdfRes.json().catch(() => ({}))) as {
          error?: string;
          processingTime?: number;
          model?: string;
          analysis?: {
            raw_text: string;
            raw_lines: Array<{ page: number; line_number: number; text: string }>;
            structured_fields: Array<{
              label: string;
              value: string | null;
              line_number: number;
              page: number;
              confidence: number;
              source_text?: string;
              missing_reason?: string | null;
            }>;
            line_items: Array<{
              item: string;
              qty: number;
              unit_price?: number | null;
              amount: number;
              raw_amount?: string | null;
              confidence: number;
              line_number: number;
              page: number;
              merged_from_pages?: number[];
              source_text?: string;
            }>;
            page_metadata?: Array<{
              page: number;
              type: string;
              orientation?: "portrait" | "landscape";
              notes?: string;
            }>;
            normalized_summary?: Record<string, unknown>;
            doc_type?: string | null;
            file_status?: string;
            file_error?: string | null;
            merchant: string | null;
            date: string | null;
            billNo: string | null;
            currency: string | null;
            subtotal: number | null;
            tax: number | null;
            total: number | null;
            summary: string;
            accuracy: number;
            page_count: number;
            validation_status: "PASSED" | "FAILED";
            issues: Array<{
              type: string;
              field: string;
              expected: string | null;
              found: string | null;
              message: string;
              page: number;
              line_number: number;
              source_text: string;
              resolution_status?: string;
            }>;
          };
        };

        // Persist structured file-guardrail failures returned by /api/analyze-pdf (e.g. encrypted/corrupted/fake .pdf)
        if (!pdfBody.analysis) {
          throw new Error(
            pdfBody.error || `PDF analysis failed (HTTP ${pdfRes.status}).`
          );
        }

        const a = pdfBody.analysis;
        const isFileGuardrailFailure =
          !pdfRes.ok || (a.file_status !== undefined && a.file_status !== "ok");
        const noContent =
          a.raw_lines.length === 0 &&
          a.structured_fields.length === 0 &&
          a.line_items.length === 0;

        updateJob(jobId, {
          progress: 88,
          step: 2,
          statusLabel: isFileGuardrailFailure
            ? "Logging PDF guardrail error to MongoDB..."
            : "Saving verified PDF extraction to MongoDB...",
        });

        const originalImageUrl = pagePreview?.dataUrl ?? null;
        let enhancedImageUrl: string | null = null;
        let enhancedBy: "opencv_scan" | "canvas" | null = null;

        const looksScannedOrBlurry =
          !isFileGuardrailFailure &&
          (a.raw_lines.length === 0 ||
            a.issues.some(
              (i) => i.type === "unreadable_line" || i.type === "low_confidence"
            ) ||
            /\b(blur|blurry|scanned|scan|image-only|image-based|low.?dpi|tilted|skewed|shadow)\b/i.test(
              `${file.name} ${a.doc_type ?? ""} ${a.summary ?? ""}`
            ));

        if (originalImageUrl && looksScannedOrBlurry) {
          try {
            const enhanced = await enhancePdfPageImage(originalImageUrl);
            enhancedImageUrl = enhanced.enhancedDataUrl;
            enhancedBy = enhanced.method;
          } catch {
            // Non-blocking: /compare can still restore client-side from originalImageUrl
          }
        }

        const compressionMetadata = compressionInfo
          ? {
              original_file: compressionInfo.name,
              original_size_mb: compressionInfo.sizeMB,
              compressed_size_mb: compressionInfo.compressedSizeMB,
              reduction_percent: compressionInfo.reductionPercent,
            }
          : {};

        const saved = await persistRecord({
          fileName: file.name,
          mimeType: file.type || "application/pdf",
          fileSize: effectiveFileSize,
          sizeLabel,
          category: isFileGuardrailFailure ? "Failed" : "Documents",
          contentType: "Document / PDF",
          pipelineType: isFileGuardrailFailure
            ? "PDF File Guardrail"
            : "Gemini PDF + Week 2 Verifier",
          detectedType:
            a.line_items.length > 0 || a.total !== null
              ? "invoice"
              : "document",
          isDocumentOrReceipt: !noContent && !isFileGuardrailFailure,
          merchant: a.merchant,
          date: a.date,
          billNo: a.billNo,
          currency: a.currency,
          lineItems: a.line_items.map((it) => ({
            item: it.item,
            qty: it.qty,
            price: it.amount,
            confidence: it.confidence,
          })),
          subtotal: a.subtotal,
          tax: a.tax,
          total: a.total,
          detectedIssues: a.issues.map(
            (i) => `P${i.page}:L${i.line_number} [${i.type}] ${i.message}`
          ),
          summary: a.summary,
          compressedNote,
          qualityNotes: isFileGuardrailFailure
            ? `File validation failed: ${a.file_status ?? "error"}.`
            : `Week 2 Validation: ${a.validation_status} (${a.issues.length} issue${a.issues.length === 1 ? "" : "s"} found).`,
          accuracy: isFileGuardrailFailure ? 0 : a.accuracy,
          processingTime: pdfBody.processingTime ?? 0,
          status: isFileGuardrailFailure || noContent ? "Failed" : "Completed",
          originalImageUrl,
          enhancedImageUrl,
          enhancedBy,
          availability: isFileGuardrailFailure
            ? `FAILED (${a.file_status ?? "file_error"})`
            : a.validation_status === "PASSED"
              ? `PASSED (${a.accuracy}% conf)`
              : `FAILED (${a.issues.length} issue${a.issues.length === 1 ? "" : "s"})`,
          extractedJson: {
            source: sourceLabel ?? "Local Upload",
            model: pdfBody.model ?? "gemini-3.5-flash-lite",
            status: isFileGuardrailFailure
              ? "error"
              : noContent
                ? "unreadable"
                : "verified",
            errorMessage: isFileGuardrailFailure
              ? (a.file_error ?? pdfBody.error ?? a.summary)
              : undefined,
            file_status: a.file_status ?? "ok",
            file_error: a.file_error ?? null,
            doc_type: a.doc_type ?? null,
            page_count: a.page_count,
            page_metadata: a.page_metadata ?? [],
            normalized_summary: a.normalized_summary ?? undefined,
            ...compressionMetadata,
            raw_text: a.raw_text,
            raw_lines: a.raw_lines,
            structured_fields: a.structured_fields,
            line_items: a.line_items,
            validation_status: a.validation_status,
            issues: a.issues,
            merchant: a.merchant,
            date: a.date,
            billNo: a.billNo,
            currency: a.currency,
            subtotal: a.subtotal,
            tax: a.tax,
            total: a.total,
            summary: a.summary,
            accuracy: a.accuracy,
          },
        });

        removeJob(jobId);
        if (saved) {
          // Persist the exact original PDF bytes to MongoDB (/api/records/[id]/file) and IndexedDB fallback
          if (!isFileGuardrailFailure) {
            const pdfForm = new FormData();
            pdfForm.append("file", file);
            await Promise.allSettled([
              fetch(`/api/records/${encodeURIComponent(saved.id)}/file`, {
                method: "PUT",
                body: pdfForm,
              }),
              savePdfBlob(saved.id, file),
            ]);
          }
          if (isFileGuardrailFailure) {
            pushToast(
              "error",
              `"${saved.fileName}" failed validation: ${a.file_error ?? a.summary}`
            );
          } else {
            pushToast(
              "success",
              shouldRedirect
                ? `Verified "${saved.fileName}" (${a.validation_status}) — opening comparison view.`
                : `Verified "${saved.fileName}" (${a.validation_status}).`
            );
          }
          if (shouldRedirect) {
            router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
          }
          return !isFileGuardrailFailure;
        }
        return false;
      } catch (err) {
        removeJob(jobId);
        pushToast(
          "error",
          err instanceof Error
            ? err.message
            : "PDF analysis failed. Please try again."
        );
        return false;
      }
    },
    [nextId, persistRecord, pushToast, removeJob, router, updateJob]
  );

  const handleSelectedFile = useCallback(
    async (
      file: File,
      sourceLabel?: string,
      options?: { autoRedirect?: boolean }
    ): Promise<boolean> => {
      const shouldRedirect = options?.autoRedirect !== false;
      const lower = file.name.toLowerCase();
      const isBlocked =
        BLOCKED_EXTENSIONS.some((ext) => lower.endsWith(ext)) ||
        file.type === "application/x-msdownload";

      if (isBlocked) {
        await recordBlockedFile(
          file.name,
          file.size,
          "Unsupported/executable MIME type blocked"
        );
        return false;
      }

      if (file.size > MAX_FILE_BYTES) {
        if (shouldRedirect) {
          oversizedSourceFileRef.current = file;
          setOversizedFile(buildOversizedInfo(file));
          setCompressionOpen(true);
        } else {
          pushToast(
            "error",
            `Skipped "${file.name}" (${formatBytesToMB(file.size)} MB) — exceeds 25 MB batch limit.`
          );
        }
        return false;
      }

      const category = getFileCategory(file.name, file.type);
      const sizeLabel = `${Math.max(0.1, formatBytesToMB(file.size))} MB`;
      const jobId = nextId("job");

      // REAL IMAGE FLOW: Client Resize/Compress -> Parallel /api/analyze (OCR + Nano Banana) -> DB -> /compare?id=<id>
      if (category === "Images") {
        saveImageFile(file);
        setJobs((prev) => [
          {
            id: jobId,
            name: file.name,
            sizeLabel,
            pipelineLabel: "Gemini 3.5 Flash-Lite + Nano Banana",
            progress: 14,
            step: 0,
            statusLabel: "Compressing & resizing image (max 1600px)...",
          },
          ...prev,
        ]);

        try {
          const compressed = await compressImageForUpload(file, 1600, 0.85);
          const compressedKB = Math.max(1, Math.round(compressed.byteSize / 1024));
          updateJob(jobId, {
            progress: 48,
            step: 1,
            statusLabel: `Extracting OCR & restoring (${compressedKB} KB)...`,
          });

          const analyzeRes = await fetch("/api/analyze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              imageDataUrl: compressed.dataUrl,
              mimeType: compressed.mimeType,
              fileName: file.name,
            }),
          });

          const analyzeBody = (await analyzeRes.json().catch(() => ({}))) as {
            error?: string;
            processingTime?: number;
            model?: string;
            enhancedImageUrl?: string | null;
            enhancedBy?: "nano_banana" | "canvas" | null;
            enhanceModel?: string | null;
            enhanceFallbackReason?: string | null;
            analysis?: {
              isDocumentOrReceipt: boolean;
              detectedType: DbRecord["detectedType"];
              merchant: string | null;
              date: string | null;
              time?: string | null;
              billNo: string | null;
              currency: string | null;
              lineItems: DbRecord["lineItems"];
              subtotal: number | null;
              tax: number | null;
              total: number | null;
              mathCheckPassed?: boolean | null;
              detectedIssues: string[];
              qualityNotes: string;
              summary: string;
              accuracy: number;
            };
          };

          if (!analyzeRes.ok || !analyzeBody.analysis) {
            throw new Error(
              analyzeBody.error ||
                `Gemini Vision failed (${analyzeRes.status}).`
            );
          }

          const a = analyzeBody.analysis;
          const enhancedBy = analyzeBody.enhancedBy ?? "canvas";
          updateJob(jobId, {
            progress: 86,
            step: 2,
            statusLabel: "Saving extraction to database...",
          });

          const saved = await persistRecord({
            fileName: file.name,
            mimeType: compressed.mimeType,
            fileSize: file.size,
            sizeLabel,
            category: "Images",
            pipelineType:
              enhancedBy === "nano_banana"
                ? "Gemini Vision + Nano Banana"
                : "Gemini Vision + Canvas Enhance",
            detectedType: a.detectedType,
            isDocumentOrReceipt: a.isDocumentOrReceipt,
            merchant: a.merchant,
            date: a.date,
            billNo: a.billNo,
            currency: a.currency,
            lineItems: a.lineItems,
            subtotal: a.subtotal,
            tax: a.tax,
            total: a.total,
            detectedIssues: a.detectedIssues,
            summary: a.summary,
            qualityNotes: a.qualityNotes,
            accuracy: a.accuracy,
            processingTime: analyzeBody.processingTime ?? 1.8,
            status: "Completed",
            availability: a.isDocumentOrReceipt
              ? `${a.accuracy}% conf`
              : a.detectedType === "photo_or_person"
                ? "Non-Receipt Photo"
                : "General Image",
            originalImageUrl: compressed.dataUrl,
            enhancedImageUrl: analyzeBody.enhancedImageUrl ?? null,
            enhancedBy,
            extractedJson: {
              source: sourceLabel ?? "Local Upload",
              model: analyzeBody.model ?? "gemini-3.5-flash-lite",
              enhancedBy,
              enhanceModel: analyzeBody.enhanceModel ?? null,
              enhanceFallbackReason: analyzeBody.enhanceFallbackReason ?? null,
              compressedSizeKB: compressedKB,
              ...a,
            },
          });

          removeJob(jobId);
          if (saved) {
            pushToast(
              "success",
              shouldRedirect
                ? `Analyzed "${saved.fileName}" in ${saved.processingTime}s — opening comparison view.`
                : `Analyzed "${saved.fileName}" in ${saved.processingTime}s.`
            );
            if (shouldRedirect) {
              router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
            }
            return true;
          }
          return false;
        } catch (err) {
          removeJob(jobId);
          pushToast(
            "error",
            err instanceof Error
              ? err.message
              : "Image analysis failed. Please try again."
          );
          return false;
        }
      }

      // REAL AUDIO FLOW: Decode real waveform -> POST /api/analyze-audio -> DB -> /compare?id=<id>
      if (category === "Audio") {
        const ext = file.name.split(".").pop()?.toUpperCase() || "AUDIO";
        setJobs((prev) => [
          {
            id: jobId,
            name: file.name,
            sizeLabel,
            pipelineLabel: "Gemini 3.5 Flash-Lite Audio",
            progress: 18,
            step: 0,
            statusLabel: "Reading audio & decoding waveform...",
          },
          ...prev,
        ]);

        try {
          const [audioDataUrl, rawBuffer] = await Promise.all([
            readFileAsDataUrl(file),
            file.arrayBuffer(),
          ]);

          let durationSeconds: number | null = null;
          let waveformPeaks: number[] = [];
          try {
            const decoded = await decodeAudioWaveform(rawBuffer, 72);
            durationSeconds = decoded.durationSeconds;
            waveformPeaks = decoded.peaks;
          } catch {
            // Browser couldn't decode codec for waveform preview; transcription still proceeds
          }

          updateJob(jobId, {
            progress: 52,
            step: 1,
            statusLabel: "Transcribing speech & extracting entities...",
          });

          const audioForm = new FormData();
          audioForm.append("file", file);

          const analyzeRes = await fetch("/api/analyze-audio", {
            method: "POST",
            body: audioForm,
          });

          const analyzeBody = (await analyzeRes.json().catch(() => ({}))) as {
            error?: string;
            processingTime?: number;
            model?: string;
            detectedFormat?: string | null;
            mimeTypeUsed?: string | null;
            formatDiscrepancies?: string[];
            analysis?: {
              transcript: string;
              segments: DbRecord["segments"];
              entities: DbRecord["entities"];
              language: string | null;
              speakersCount: number;
              summary: string;
              detectedIssues: string[];
              accuracy: number;
            };
          };

          if (!analyzeRes.ok || !analyzeBody.analysis) {
            throw new Error(
              analyzeBody.error ||
                `Audio transcription failed (${analyzeRes.status}).`
            );
          }

          const a = analyzeBody.analysis;
          const resolvedMime =
            analyzeBody.mimeTypeUsed || file.type || "application/octet-stream";
          const audioIssues = [...(a.detectedIssues ?? [])];
          // MongoDB inline data URL cap (~10 MB base64 ≈ ~7.5 MB raw audio)
          const inlinePlaybackNote =
            audioDataUrl.length > 10 * 1024 * 1024
              ? "Audio exceeds 7.5 MB inline playback limit — transcript saved, inline waveform replay unavailable."
              : null;
          if (inlinePlaybackNote && !audioIssues.includes(inlinePlaybackNote)) {
            audioIssues.push(inlinePlaybackNote);
          }

          updateJob(jobId, {
            progress: 86,
            step: 2,
            statusLabel: "Saving transcript & audio to database...",
          });

          const saved = await persistRecord({
            fileName: file.name,
            mimeType: resolvedMime,
            fileSize: file.size,
            sizeLabel,
            category: "Audio",
            contentType: `Audio / ${(analyzeBody.detectedFormat || ext).toUpperCase()}`,
            pipelineType: "Gemini 3.5 Flash-Lite Audio",
            detectedType: "audio",
            isDocumentOrReceipt: false,
            summary: a.summary,
            detectedIssues: audioIssues,
            accuracy: a.accuracy,
            processingTime: analyzeBody.processingTime ?? 1.8,
            status: "Completed",
            availability: `${a.accuracy}% conf`,
            audioUrl: audioDataUrl,
            durationSeconds,
            waveformPeaks,
            transcript: a.transcript,
            segments: a.segments,
            entities: a.entities,
            language: a.language,
            speakersCount: a.speakersCount,
            extractedJson: {
              source: sourceLabel ?? "Local Upload",
              model: analyzeBody.model ?? "gemini-3.5-flash-lite",
              detectedFormat: analyzeBody.detectedFormat ?? null,
              formatDiscrepancies: analyzeBody.formatDiscrepancies ?? [],
              durationSeconds,
              ...a,
            },
          });

          removeJob(jobId);
          if (saved) {
            pushToast(
              "success",
              shouldRedirect
                ? `Transcribed "${saved.fileName}" in ${saved.processingTime}s — opening comparison view.`
                : `Transcribed "${saved.fileName}" in ${saved.processingTime}s.`
            );
            if (shouldRedirect) {
              router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
            }
            return true;
          }
          return false;
        } catch (err) {
          removeJob(jobId);
          pushToast(
            "error",
            err instanceof Error
              ? err.message
              : "Audio transcription failed. Please try again."
          );
          return false;
        }
      }

      // PDF files: auto-analyze via Gemini PDF API + Week 2 Verifier & save immediately to MongoDB
      const isPdf =
        lower.endsWith(".pdf") || file.type === "application/pdf";

      if (isPdf) {
        return analyzeAndPersistPdf(file, {
          sourceLabel,
          shouldRedirect,
        });
      }

      // CSV / other non-image, non-audio, non-PDF files: persist metadata (plus real parsed rows for CSV) & open /compare?id=...
      const isCsv = lower.endsWith(".csv") || lower.endsWith(".tsv");
      const ext = file.name.split(".").pop()?.toUpperCase() || "FILE";
      const detectedType = isCsv ? "csv" : "document";
      const pipelineType = isCsv
        ? "Schema Validator & Table Parser"
        : "Document Parser + OCR";

      setJobs((prev) => [
        {
          id: jobId,
          name: file.name,
          sizeLabel,
          pipelineLabel: pipelineType,
          progress: 45,
          step: 1,
          statusLabel: isCsv
            ? "Parsing CSV rows & headers..."
            : "Saving file metadata to database...",
        },
        ...prev,
      ]);

      try {
        let csvDetails: Record<string, unknown> = {};
        let csvSummary = `${file.name} (${sizeLabel}) queued from ${sourceLabel ?? "Local Upload"} via ${pipelineType}. Connect the Python backend to run full ${category.toLowerCase()} processing.`;
        let csvAvailability = "Metadata Saved";
        let csvIssues = ["Python audio/PDF pipeline pending"];

        if (isCsv) {
          const text = await file.text();
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.trimEnd())
            .filter((l) => l.trim().length > 0);
          const delimiter = lower.endsWith(".tsv") ? "\t" : ",";
          const splitRow = (line: string) =>
            line.split(delimiter).map((cell) => cell.trim());
          const headers = lines.length > 0 ? splitRow(lines[0]) : [];
          const dataRows = lines.slice(1).map((line) => {
            const cells = splitRow(line);
            const obj: Record<string, string> = {};
            headers.forEach((h, i) => {
              obj[h || `col_${i + 1}`] = cells[i] ?? "";
            });
            return obj;
          });
          const missingCells = dataRows.reduce(
            (acc, row) =>
              acc +
              Object.values(row).filter((v) => v.trim() === "").length,
            0
          );
          csvDetails = {
            raw_text: lines.join("\n"),
            raw_lines: lines.map((line, i) => ({
              line_number: i + 1,
              page: 1,
              text: line,
            })),
            headers,
            row_count: dataRows.length,
            column_count: headers.length,
            missing_cells: missingCells,
            rows: dataRows,
          };
          csvSummary = `Parsed ${dataRows.length} rows × ${headers.length} columns from ${file.name}${missingCells > 0 ? ` (${missingCells} blank cell${missingCells === 1 ? "" : "s"} detected)` : ""}.`;
          csvAvailability = `${dataRows.length} rows parsed`;
          csvIssues =
            missingCells > 0
              ? [`${missingCells} blank/missing cell${missingCells === 1 ? "" : "s"} detected`]
              : [];
        }

        const saved = await persistRecord({
          fileName: file.name,
          mimeType: file.type || (isCsv ? "text/csv" : "application/octet-stream"),
          fileSize: file.size,
          sizeLabel,
          category,
          contentType: `${isCsv ? "Table" : "Document"} / ${ext}`,
          pipelineType,
          detectedType,
          isDocumentOrReceipt: true,
          summary: csvSummary,
          qualityNotes: isCsv
            ? "CSV parsed client-side and stored persistently in MongoDB."
            : "Metadata stored persistently in MongoDB.",
          detectedIssues: csvIssues,
          accuracy: isCsv ? 100 : null,
          processingTime: 0.4,
          status: "Completed",
          availability: csvAvailability,
          extractedJson: {
            file: file.name,
            source: sourceLabel ?? "Local Upload",
            pipeline: pipelineType,
            size: sizeLabel,
            mime_type: file.type || (isCsv ? "text/csv" : `application/${ext.toLowerCase()}`),
            status: isCsv ? "CSV_PARSED" : "SAVED_PENDING_PYTHON_API",
            ...csvDetails,
          },
        });

        removeJob(jobId);
        if (saved) {
          pushToast("success", `Saved "${saved.fileName}" to database.`);
          if (shouldRedirect) {
            router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
          }
          return true;
        }
        return false;
      } catch (err) {
        removeJob(jobId);
        pushToast(
          "error",
          err instanceof Error ? err.message : "Could not save file record."
        );
        return false;
      }
    },
    [
      analyzeAndPersistPdf,
      nextId,
      persistRecord,
      pushToast,
      recordBlockedFile,
      removeJob,
      router,
      saveImageFile,
      updateJob,
    ]
  );

  // Process multiple selected/dropped files sequentially to avoid overwhelming API/browser
  const enqueueFiles = useCallback(
    async (files: File[], sourceLabel?: string) => {
      if (files.length === 0) return;

      // Single-file upload when idle keeps identical auto-redirect behavior
      if (!isBatchRunningRef.current && files.length === 1) {
        await handleSelectedFile(files[0], sourceLabel, {
          autoRedirect: true,
        });
        return;
      }

      const incoming = files.map((file) => ({ file, sourceLabel }));
      batchQueueRef.current.push(...incoming);

      if (isBatchRunningRef.current) {
        setBatchStatus((prev) => ({
          ...prev,
          total: prev.total + incoming.length,
        }));
        pushToast(
          "info",
          `Queued ${incoming.length} more file${incoming.length === 1 ? "" : "s"} for sequential processing.`
        );
        return;
      }

      isBatchRunningRef.current = true;
      let total = batchQueueRef.current.length;
      let completed = 0;
      let succeeded = 0;
      let failed = 0;

      setBatchStatus({
        active: true,
        total,
        completed: 0,
        succeeded: 0,
        failed: 0,
        currentFileName: batchQueueRef.current[0]?.file.name ?? "",
      });

      while (batchQueueRef.current.length > 0) {
        const nextItem = batchQueueRef.current.shift()!;
        total = completed + 1 + batchQueueRef.current.length;

        setBatchStatus({
          active: true,
          total,
          completed,
          succeeded,
          failed,
          currentFileName: nextItem.file.name,
        });

        const ok = await handleSelectedFile(nextItem.file, nextItem.sourceLabel, {
          autoRedirect: false,
        });

        completed += 1;
        if (ok) succeeded += 1;
        else failed += 1;
        total = completed + batchQueueRef.current.length;

        setBatchStatus({
          active: batchQueueRef.current.length > 0,
          total,
          completed,
          succeeded,
          failed,
          currentFileName: batchQueueRef.current[0]?.file.name ?? "",
        });
      }

      isBatchRunningRef.current = false;
      setBatchStatus({
        active: false,
        total: 0,
        completed: 0,
        succeeded: 0,
        failed: 0,
        currentFileName: "",
      });

      pushToast(
        failed > 0 ? "info" : "success",
        `Batch complete: ${completed} processed (${succeeded} succeeded${failed > 0 ? `, ${failed} failed` : ""}).`
      );
    },
    [handleSelectedFile, pushToast]
  );

  // Global window paste listener (Ctrl+V anywhere outside text inputs)
  useEffect(() => {
    if (!isAuthenticated) return;
    const handleGlobalPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const items = Array.from(event.clipboardData?.items ?? []);
      const imageItem = items.find((item) => item.type.startsWith("image/"));

      if (imageItem) {
        const blob = imageItem.getAsFile();
        if (blob) {
          event.preventDefault();
          const ext = blob.type.split("/")[1] || "png";
          const stamp = new Date()
            .toISOString()
            .replace(/[:.]/g, "-")
            .slice(0, 19);
          const file = new File([blob], `clipboard_image_${stamp}.${ext}`, {
            type: blob.type,
          });
          void handleSelectedFile(file, "Clipboard (Ctrl+V)");
          return;
        }
      }

      const text = event.clipboardData?.getData("text/plain")?.trim();
      if (text) {
        event.preventDefault();
        const blob = new Blob([text], { type: "text/plain" });
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        const file = new File([blob], `clipboard_note_${stamp}.txt`, {
          type: "text/plain",
        });
        void handleSelectedFile(file, "Clipboard (Ctrl+V)");
      }
    };

    window.addEventListener("paste", handleGlobalPaste);
    return () => window.removeEventListener("paste", handleGlobalPaste);
  }, [handleSelectedFile, isAuthenticated]);

  const handleClipboardButtonClick = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      pushToast(
        "error",
        "Clipboard API unavailable in this context. Try pressing Ctrl+V directly."
      );
      return;
    }

    try {
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((t) => t.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split("/")[1] || "png";
            const stamp = new Date()
              .toISOString()
              .replace(/[:.]/g, "-")
              .slice(0, 19);
            const file = new File([blob], `clipboard_image_${stamp}.${ext}`, {
              type: imageType,
            });
            await handleSelectedFile(file, "Clipboard");
            return;
          }
          if (item.types.includes("text/plain")) {
            const blob = await item.getType("text/plain");
            const stamp = new Date()
              .toISOString()
              .replace(/[:.]/g, "-")
              .slice(0, 19);
            const file = new File([blob], `clipboard_text_${stamp}.txt`, {
              type: "text/plain",
            });
            await handleSelectedFile(file, "Clipboard");
            return;
          }
        }
      }

      if (navigator.clipboard.readText) {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          const blob = new Blob([text], { type: "text/plain" });
          const stamp = new Date()
            .toISOString()
            .replace(/[:.]/g, "-")
            .slice(0, 19);
          const file = new File([blob], `clipboard_text_${stamp}.txt`, {
            type: "text/plain",
          });
          await handleSelectedFile(file, "Clipboard");
          return;
        }
      }

      pushToast(
        "info",
        "Your clipboard is empty. Copy an image or text first, then press Ctrl+V."
      );
    } catch {
      pushToast(
        "info",
        "Clipboard read permission denied. Press Ctrl+V directly anywhere on this page."
      );
    }
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length > 0) {
      void enqueueFiles(files);
    }
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      void enqueueFiles(files);
    }
  };

  const handleDriveImport = async (sample: DriveSampleFile) => {
    try {
      const saved = await persistRecord({
        fileName: sample.name,
        mimeType:
          sample.category === "Audio"
            ? "audio/wav"
            : sample.detectedType === "csv"
              ? "text/csv"
              : "application/pdf",
        fileSize: 0,
        sizeLabel: sample.sizeLabel,
        category: sample.category,
        contentType: sample.contentType,
        pipelineType: sample.pipelineType,
        detectedType: sample.detectedType,
        isDocumentOrReceipt: sample.category !== "Audio",
        summary: sample.summary,
        accuracy: null,
        processingTime: sample.durationSeconds,
        status: "Completed",
        availability: sample.availability,
        extractedJson: sample.extractedJson,
      });
      pushToast("success", `Imported "${saved?.fileName}" from Google Drive.`);
      if (saved) {
        router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
      }
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to import Drive sample."
      );
    }
  };

  const handleSamplePreset = async (
    kind: "audio" | "pdf" | "csv" | "blocked"
  ) => {
    if (kind === "blocked") {
      await recordBlockedFile(
        "untrusted_installer.exe",
        3.2 * 1024 * 1024,
        "Unsupported/executable MIME type blocked"
      );
      return;
    }

    const asset =
      kind === "audio"
        ? {
            url: "/datasets/audio/s2_bwam8s.wav",
            fileName: "s2_bwam8s.wav",
            mimeType: "audio/wav",
          }
        : kind === "pdf"
          ? {
              url: "/datasets/pdfs/03_multipage_vendor_invoice.pdf",
              fileName: "03_multipage_vendor_invoice.pdf",
              mimeType: "application/pdf",
            }
          : {
              url: "/datasets/csv/03_q4_sales_invoices.csv",
              fileName: "03_q4_sales_invoices.csv",
              mimeType: "text/csv",
            };

    try {
      pushToast("info", `Loading real sample "${asset.fileName}"...`);
      const res = await fetch(asset.url);
      if (!res.ok) {
        throw new Error(
          `Could not load sample file (${asset.url}): HTTP ${res.status}`
        );
      }
      const blob = await res.blob();
      const file = new File([blob], asset.fileName, {
        type: asset.mimeType || blob.type || "application/octet-stream",
      });
      await enqueueFiles([file], "Test Dataset");
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to load real sample file."
      );
    }
  };

  const handleUploadCompressed = async (info: OversizedFileInfo) => {
    setCompressionOpen(false);
    const sourceFile = oversizedSourceFileRef.current;
    oversizedSourceFileRef.current = null;

    const isPdf =
      sourceFile !== null &&
      (info.compressedName.toLowerCase().endsWith(".pdf") ||
        sourceFile.type === "application/pdf");

    // Auto-analyze real compressed PDFs via /api/analyze-pdf while preserving compression metadata
    if (isPdf && sourceFile) {
      const compressedPdfFile = new File([sourceFile], info.compressedName, {
        type: "application/pdf",
      });
      await analyzeAndPersistPdf(compressedPdfFile, {
        sourceLabel: "Compressed Upload (>25MB)",
        shouldRedirect: true,
        compressionInfo: info,
      });
      return;
    }

    // Demo preset fallback (no real PDF bytes attached) — never fabricate extracted content
    try {
      const saved = await persistRecord({
        fileName: info.compressedName,
        mimeType: "application/pdf",
        fileSize: Math.round(info.compressedSizeMB * 1024 * 1024),
        sizeLabel: `${info.compressedSizeMB} MB`,
        category: "Documents",
        contentType: `Document / ${info.fileType}`,
        pipelineType: "Document Parser + OCR",
        detectedType: "document",
        isDocumentOrReceipt: false,
        summary: `Compressed metadata recorded (${info.sizeMB} MB → ${info.compressedSizeMB} MB, -${info.reductionPercent}%). No PDF file bytes were attached for extraction.`,
        compressedNote: `Compressed from ${info.sizeMB} MB → ${info.compressedSizeMB} MB (-${info.reductionPercent}%)`,
        accuracy: null,
        processingTime: 0,
        status: "Completed",
        availability: "Compressed Only",
        extractedJson: {
          status: "compressed_metadata_only",
          file: info.compressedName,
          original_file: info.name,
          original_size_mb: info.sizeMB,
          compressed_size_mb: info.compressedSizeMB,
          reduction_percent: info.reductionPercent,
          extractedItems: [],
          confidence: 0,
          rawText: "",
          errorMessage:
            "No PDF file bytes were attached (demo >25MB preview). Upload an actual PDF to run live /api/analyze-pdf extraction.",
        },
      });
      if (saved) {
        pushToast(
          "success",
          `Compressed "${saved.fileName}" saved to database.`
        );
        router.push(`/compare?id=${encodeURIComponent(saved.id)}`);
      }
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Failed to save compressed file."
      );
    }
  };

  const handleDeleteRecord = async (record: DbRecord) => {
    try {
      const res = await fetch(`/api/records/${encodeURIComponent(record.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete record.");
      const data = (await res.json()) as { kpis?: WorkspaceKpis };
      removePreview(record.fileName);
      void deletePdfBlob(record.id);
      setRecords((prev) => prev.filter((item) => item.id !== record.id));
      setSelectedIds((prev) => prev.filter((id) => id !== record.id));
      if (data.kpis) setKpis(data.kpis);
      pushToast("info", `Deleted "${record.fileName}" from database.`);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : "Could not delete record."
      );
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter((rec) => {
      const matchesFilter =
        activeFilter === "All" || rec.category === activeFilter;
      const matchesSearch = rec.fileName
        .toLowerCase()
        .includes(searchQuery.trim().toLowerCase());
      return matchesFilter && matchesSearch;
    });
  }, [records, activeFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pageRecords = filteredRecords.slice(startIdx, startIdx + pageSize);

  const allVisibleSelected =
    pageRecords.length > 0 &&
    pageRecords.every((r) => selectedIds.includes(r.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !pageRecords.some((r) => r.id === id))
      );
    } else {
      const ids = new Set(selectedIds);
      pageRecords.forEach((r) => ids.add(r.id));
      setSelectedIds(Array.from(ids));
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleExportCsv = () => {
    const header = [
      "Name",
      "Content Type",
      "Detected Type",
      "Merchant",
      "Total",
      "Status",
      "Size",
    ];
    const rows = filteredRecords.map((r) => [
      r.fileName,
      r.contentType,
      r.detectedType,
      r.merchant ?? "",
      r.total !== null ? String(r.total) : "",
      r.status,
      r.sizeLabel,
    ]);
    const csv = [header, ...rows]
      .map((line) =>
        line.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")
      )
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nexora_records_export.csv";
    link.click();
    URL.revokeObjectURL(url);
    pushToast("success", `Exported ${filteredRecords.length} rows to CSV.`);
  };

  const handleGateGoogleSignIn = async () => {
    setIsSigningIn(true);
    try {
      await signIn("google", { callbackUrl: "/uploading" });
    } catch {
      setIsSigningIn(false);
    }
  };

  if (status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-3 px-4 py-24 text-sm text-slate-600 dark:text-slate-300">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600 dark:text-blue-400" />
        <span>Checking your session...</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-4 py-16 sm:py-20">
        <div className="nebula-auth-card w-full rounded-2xl border border-slate-200/90 px-7 py-9 text-center sm:px-10 sm:py-10 dark:border-slate-700/80">
          <div className="flex flex-col items-center">
            <NebulaLogo variant="navbar" className="px-3.5 py-2" />
            <div className="mt-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
              <Lock className="h-5 w-5" />
            </div>
            <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Sign in required to upload
            </h1>
            <p className="mt-2 max-w-sm text-xs leading-relaxed text-slate-600 sm:text-[13.5px] dark:text-slate-300">
              Please sign in with your Google account to access the NEXORA
              uploading workspace, run AI extraction, and save records to
              MongoDB Atlas.
            </p>
          </div>

          <div className="mt-7">
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGateGoogleSignIn()}
              className="flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl border border-slate-300/90 bg-white px-5 py-3.5 text-sm font-semibold text-slate-900 shadow-xs transition-all hover:border-blue-400 hover:bg-slate-50 hover:shadow-md disabled:cursor-wait disabled:opacity-80 dark:border-slate-600 dark:bg-slate-800 dark:text-white dark:hover:border-blue-400/70 dark:hover:bg-slate-700/80"
            >
              {isSigningIn ? (
                <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
              ) : (
                <GoogleIcon className="h-5 w-5 shrink-0" />
              )}
              <span>
                {isSigningIn
                  ? "Opening Google Sign-In..."
                  : "Sign in with Google"}
              </span>
            </button>
          </div>

          <div className="mt-5">
            <Link
              href="/"
              className="text-xs font-medium text-slate-500 transition-colors hover:text-blue-600 hover:underline dark:text-slate-400 dark:hover:text-blue-400"
            >
              &larr; Back to Overview
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Floating Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-20 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-start justify-between gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-lg backdrop-blur-md transition-all ${
                toast.tone === "error"
                  ? "border-rose-200 bg-rose-50/95 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/90 dark:text-rose-200"
                  : toast.tone === "success"
                    ? "border-emerald-200 bg-emerald-50/95 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/90 dark:text-emerald-200"
                    : "border-blue-200 bg-white/95 text-slate-800 dark:border-blue-500/40 dark:bg-slate-900/95 dark:text-slate-100"
              }`}
            >
              <span className="flex items-start gap-2 leading-relaxed">
                {toast.tone === "error" ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                ) : toast.tone === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                )}
                {toast.text}
              </span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Page Header */}
      <div>
        <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
          <CloudUpload className="h-7 w-7 text-blue-600 dark:text-blue-400" />
          Uploading &amp; Data Workspace
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
          Upload any receipt, document, or image for real-time Gemini Vision
          analysis with persistent local database storage.
        </p>
      </div>

      {/* Inline Notice Banner */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium sm:text-sm ${
            notice.tone === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
              : notice.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                : "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200"
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.tone === "error" ? (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            ) : notice.tone === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <Info className="h-4 w-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss banner"
            className="rounded-md p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Strip — strictly computed from persistent database */}
      <section
        aria-label="Workspace Key Metrics"
        className="focus-group grid grid-cols-1 gap-4 sm:grid-cols-3"
      >
        <div className="nebula-card-grid flex items-center gap-4 rounded-2xl border border-slate-200/90 px-5 py-4 dark:border-slate-700/80">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400">
            <FileText className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
              Total Files Processed
            </p>
            <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {isLoadingRecords ? "…" : kpis.totalProcessed}
            </p>
          </div>
        </div>

        <div className="nebula-card-grid flex items-center gap-4 rounded-2xl border border-slate-200/90 px-5 py-4 dark:border-slate-700/80">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-400">
            <Clock className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
              Avg. Processing Time
            </p>
            <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {kpis.avgProcessingTime !== null
                ? `${kpis.avgProcessingTime}s`
                : "—"}
            </p>
          </div>
        </div>

        <div className="nebula-card-grid flex items-center gap-4 rounded-2xl border border-slate-200/90 px-5 py-4 dark:border-slate-700/80">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
            <Target className="h-6 w-6" />
          </div>
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
              Overall Extraction Accuracy
            </p>
            <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {kpis.overallAccuracy !== null
                ? `${kpis.overallAccuracy}%`
                : "—"}
            </p>
          </div>
        </div>
      </section>

      {/* Decluttered Universal Drag & Drop Upload Hub */}
      <section className="nebula-card-grid rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="p-5 sm:p-6">
          {/* Extraction Profile Pills */}
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              Extraction Profile:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {EXTRACTION_PROFILE_CONFIGS.map((profile, idx) => {
                const Icon = PROFILE_ICONS[profile.id];
                const isSelected = selectedProfile === profile.id;
                const alignRight = idx >= EXTRACTION_PROFILE_CONFIGS.length - 1;
                return (
                  <div key={profile.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => setSelectedProfile(profile.id)}
                      aria-pressed={isSelected}
                      aria-describedby={`profile-tooltip-${profile.id}`}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-blue-400/70 focus-visible:outline-none ${
                        isSelected
                          ? "border-blue-500 bg-blue-100 text-blue-900 shadow-xs dark:border-blue-400 dark:bg-blue-600/30 dark:text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-slate-950 dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:bg-slate-700/80 dark:hover:text-white"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {profile.label}
                    </button>
                    <div
                      id={`profile-tooltip-${profile.id}`}
                      role="tooltip"
                      className={`pointer-events-none invisible absolute bottom-full z-50 mb-2 w-max max-w-[260px] rounded-lg border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-[11px] leading-snug font-normal text-slate-100 opacity-0 shadow-xl transition-opacity duration-150 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 ${
                        alignRight ? "right-0" : "left-0"
                      }`}
                    >
                      {profile.routeSummary}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
            {activeProfileConfig.routeSummary}
          </p>

          {/* Dropzone */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={activeProfileConfig.accept}
            onChange={handleFileInputChange}
            className="hidden"
            aria-label="Choose one or more files to upload"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-all sm:py-10 ${
              isDragging
                ? "border-blue-500 bg-blue-50/90 dark:border-blue-400 dark:bg-blue-950/35"
                : "border-blue-300/80 bg-blue-50/45 hover:border-blue-400 hover:bg-blue-50/70 dark:border-blue-500/35 dark:bg-blue-950/20 dark:hover:border-blue-400/60"
            }`}
          >
            {/* Action Buttons */}
            <div
              className="focus-group-subtle mb-6 flex flex-wrap items-center justify-center gap-2"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500/50"
              >
                <Camera className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Scan with Camera
              </button>

              <button
                type="button"
                onClick={() => setAudioOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:border-purple-300 hover:bg-purple-50 hover:text-purple-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-purple-500/50"
              >
                <Mic className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                Record Live Audio
              </button>

              <button
                type="button"
                onClick={() => setDriveOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-emerald-500/50"
              >
                <HardDrive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Google Drive
              </button>

              <button
                type="button"
                onClick={() => void handleClipboardButtonClick()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-amber-500/50"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Paste from Clipboard (Ctrl+V)
              </button>
            </div>

            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-100/80 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
              <CloudUpload className="h-7 w-7" />
            </div>

            <p className="mt-3 text-base font-bold text-slate-900 sm:text-lg dark:text-white">
              Drag &amp; drop any file here, or click to browse
            </p>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
              {activeProfileConfig.helperCaption}
            </p>
            <p className="mt-3 text-[11px] font-medium text-slate-400 dark:text-slate-500">
              Max 25MB &middot; Auto-deleted after 24h
            </p>
          </div>

          {/* Toggleable Sample Files Popover + Browse Test Dataset Button */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <div className="relative" ref={presetsRef}>
              <button
                type="button"
                onClick={() => setPresetsOpen((prev) => !prev)}
                aria-expanded={presetsOpen}
                aria-haspopup="menu"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Try sample files
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                    presetsOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {presetsOpen && (
                <div
                  role="menu"
                  className="absolute left-1/2 z-30 mt-2 w-[min(92vw,340px)] -translate-x-1/2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
                >
                  <p className="px-2 pb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                    Real Test Samples &amp; Guardrails
                  </p>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPresetsOpen(false);
                        void handleSamplePreset("audio");
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-left text-xs font-medium text-purple-700 transition-colors hover:bg-purple-100 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-200 dark:hover:bg-purple-500/20"
                    >
                      <span className="flex items-center gap-2">
                        <FileAudio className="h-3.5 w-3.5 shrink-0" />
                        Sample Audio (.wav)
                      </span>
                      <span className="text-[10.5px] opacity-80">94 KB</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPresetsOpen(false);
                        void handleSamplePreset("pdf");
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs font-medium text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                    >
                      <span className="flex items-center gap-2">
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        Multi-Page Invoice (.pdf)
                      </span>
                      <span className="text-[10.5px] opacity-80">14 KB</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPresetsOpen(false);
                        void handleSamplePreset("csv");
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-left text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
                    >
                      <span className="flex items-center gap-2">
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                        Financial Table (.csv)
                      </span>
                      <span className="text-[10.5px] opacity-80">1 KB</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPresetsOpen(false);
                        void handleSamplePreset("blocked");
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
                    >
                      <span className="flex items-center gap-2">
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        Blocked Test (.exe)
                      </span>
                      <span className="text-[10.5px] opacity-80">Guardrail</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        oversizedSourceFileRef.current = null;
                        setOversizedFile(DEFAULT_OVERSIZED_DEMO);
                        setCompressionOpen(true);
                        setPresetsOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-left text-xs font-medium text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200 dark:hover:bg-indigo-500/20"
                    >
                      <span className="flex items-center gap-2">
                        <Archive className="h-3.5 w-3.5 shrink-0" />
                        Test &gt;25MB File (.pdf)
                      </span>
                      <span className="text-[10.5px] opacity-80">38.4 MB</span>
                    </button>

                    <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPresetsOpen(false);
                        setDatasetOpen(true);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-left text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-200 dark:hover:bg-cyan-500/25"
                    >
                      <span className="flex items-center gap-2">
                        <Database className="h-3.5 w-3.5 shrink-0" />
                        Browse All 40 Samples...
                      </span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDatasetOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 shadow-xs transition-colors hover:border-blue-400 hover:bg-blue-100 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-200 dark:hover:border-cyan-400 dark:hover:bg-cyan-500/25 dark:hover:text-white"
            >
              <Database className="h-3.5 w-3.5" />
              Browse Test Dataset (40 Samples)
            </button>
          </div>
        </div>
      </section>

      {/* Active Batch Processing Queue — hidden when idle */}
      {(jobs.length > 0 || batchStatus.active) && (
        <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
            <h2 className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-800 sm:text-sm dark:text-slate-100">
              <Zap className="h-4 w-4 text-amber-500" />
              {batchStatus.active
                ? `Processing ${Math.min(batchStatus.completed + 1, batchStatus.total)} of ${batchStatus.total}: ${batchStatus.currentFileName}...`
                : `Active Processing (${jobs.length})`}
            </h2>
            {batchStatus.active && (
              <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                {batchStatus.completed} / {batchStatus.total} done
                {batchStatus.failed > 0 ? ` · ${batchStatus.failed} failed` : ""}
              </span>
            )}
          </div>

          {batchStatus.active && batchStatus.total > 1 && (
            <div className="border-b border-slate-200/70 bg-blue-50/40 px-5 py-2.5 dark:border-slate-800 dark:bg-blue-950/20">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{
                    width: `${Math.round((batchStatus.completed / batchStatus.total) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col gap-3 p-5 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 lg:w-64">
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {job.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {job.sizeLabel}
                  </p>
                </div>

                <div className="flex-1">
                  <div className="mb-1.5 flex items-center gap-2 text-xs">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {job.pipelineLabel}
                    </span>
                    <span className="text-blue-600 dark:text-blue-400">
                      {job.statusLabel}
                    </span>
                  </div>

                  <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all duration-300"
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] font-medium">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        job.step > 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-blue-600 dark:text-blue-400"
                      }`}
                    >
                      {job.step > 0 ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                      Ingest &amp; Validate
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    <span
                      className={`inline-flex items-center gap-1 ${
                        job.step > 1
                          ? "text-emerald-700 dark:text-emerald-400"
                          : job.step === 1
                            ? "text-blue-600 dark:text-blue-400"
                            : "text-slate-400 dark:text-slate-500"
                      }`}
                    >
                      {job.step > 1 ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : job.step === 1 ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <Circle className="h-3 w-3" />
                      )}
                      Gemini Vision Analysis
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    <span
                      className={`inline-flex items-center gap-1 ${
                        job.step >= 2
                          ? "text-blue-600 dark:text-blue-400"
                          : "text-slate-400 dark:text-slate-500"
                      }`}
                    >
                      {job.step >= 2 ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <Circle className="h-3 w-3" />
                      )}
                      Save &amp; Open Summary
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Stored Database Datasets & Processed Files Table */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="border-b border-slate-200/80 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase dark:text-slate-200">
            Stored Database Datasets &amp; Processed Files
          </h2>
        </div>

        {/* Filter & Export Toolbar */}
        <div className="flex flex-col gap-3 border-b border-slate-200/80 px-5 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Filter by filename..."
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-blue-500 sm:w-52 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="focus-group-subtle flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {FILTER_TABS.map((tab) => {
                const isActive = activeFilter === tab;
                const count =
                  tab === "All"
                    ? records.length
                    : records.filter((r) => r.category === tab).length;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setActiveFilter(tab);
                      setCurrentPage(1);
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      isActive
                        ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    {tab}
                    {count > 0 && (
                      <span className="ml-1 text-[10px] opacity-65">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="focus-group-subtle flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredRecords.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Download Combined CSV
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-slate-200/80 bg-slate-50/50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all visible rows"
                    className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
                  />
                </th>
                <th className="px-3 py-3">Name</th>
                <th className="px-3 py-3">Content Type</th>
                <th className="px-3 py-3">Detected</th>
                <th className="px-3 py-3">Result</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {isLoadingRecords ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Loading saved records...
                  </td>
                </tr>
              ) : pageRecords.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    {records.length === 0
                      ? "No files processed yet. Drop any receipt image or document above to analyze it with Gemini Vision and save it permanently."
                      : "No files match the current search or filter."}
                  </td>
                </tr>
              ) : (
                pageRecords.map((record) => {
                  const isChecked = selectedIds.includes(record.id);
                  return (
                    <tr
                      key={record.id}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleRow(record.id)}
                          aria-label={`Select ${record.fileName}`}
                          className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
                        />
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-900 dark:text-slate-100">
                        <div>{record.fileName}</div>
                        <div className="text-[10.5px] font-normal text-slate-500 dark:text-slate-400">
                          {record.sizeLabel}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                        {record.contentType}
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 capitalize dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {record.detectedType.replaceAll("_", " ")}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-200">
                        <div>
                          {record.merchant
                            ? record.merchant
                            : record.availability}
                        </div>
                        {record.total !== null ? (
                          <div className="text-[10.5px] font-semibold text-blue-600 dark:text-blue-400">
                            Total: {record.currency || "$"}
                            {record.total.toFixed(2)}
                          </div>
                        ) : (
                          record.compressedNote && (
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              ({record.compressedNote})
                            </div>
                          )
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClass(
                            record.status
                          )}`}
                        >
                          {record.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="focus-group-subtle flex items-center justify-end gap-1.5">
                          <Link
                            href={`/compare?id=${encodeURIComponent(record.id)}`}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            Compare
                          </Link>
                          <button
                            type="button"
                            onClick={() => setJsonRecord(record)}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            JSON
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteRecord(record)}
                            aria-label={`Delete ${record.fileName}`}
                            className="rounded-md p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-200/80 px-5 py-3 text-xs text-slate-600 sm:flex-row dark:border-slate-800 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Showing {filteredRecords.length === 0 ? 0 : startIdx + 1}&ndash;
              {Math.min(startIdx + pageSize, filteredRecords.length)} of{" "}
              {filteredRecords.length} records
            </span>
            <span className="text-slate-300 dark:text-slate-700">&bull;</span>
            <label className="inline-flex items-center gap-1.5">
              <span>Show</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-800 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={25}>25</option>
              </select>
              <span>per page</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span>
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Modals */}
      {cameraOpen && (
        <CameraModal
          onClose={() => setCameraOpen(false)}
          onUsePhoto={(file) => void handleSelectedFile(file, "Camera")}
        />
      )}

      {audioOpen && (
        <AudioRecorderModal
          onClose={() => setAudioOpen(false)}
          onProcessRecording={(file) =>
            void handleSelectedFile(file, "Live Microphone")
          }
        />
      )}

      {driveOpen && (
        <GoogleDriveModal
          onClose={() => setDriveOpen(false)}
          onSelectFile={(sample) => void handleDriveImport(sample)}
        />
      )}

      <DatasetPickerModal
        open={datasetOpen}
        onClose={() => setDatasetOpen(false)}
        onSelectFile={(file, sourceLabel) =>
          void enqueueFiles([file], sourceLabel)
        }
      />

      <CompressionModal
        key={compressionOpen ? oversizedFile?.name ?? "open" : "closed"}
        open={compressionOpen}
        fileInfo={oversizedFile}
        onClose={() => {
          oversizedSourceFileRef.current = null;
          setCompressionOpen(false);
        }}
        onReplaceFile={() => {
          oversizedSourceFileRef.current = null;
          setCompressionOpen(false);
          fileInputRef.current?.click();
        }}
        onUploadCompressed={(info) => void handleUploadCompressed(info)}
      />

      <RecordDetailModal
        record={jsonRecord}
        onClose={() => setJsonRecord(null)}
      />
    </div>
  );
}

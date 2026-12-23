"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  AudioLines,
  Camera,
  CheckCircle2,
  ClipboardList,
  ClipboardPaste,
  Download,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Files,
  Image as ImageIcon,
  LayoutGrid,
  Mic,
  Music,
  ScanLine,
  Smartphone,
  Video,
} from "lucide-react";
import type { DbRecord, WorkspaceKpis } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";
import {
  MODALITY_BLUEPRINTS,
  type ModalityBlueprint,
} from "@/lib/modalityBlueprints";
import { ModalityDetailModal } from "@/components/ModalityDetailModal";

const STATUS_PILLS = [
  "Dual-Track AI Pipelines",
  "22+ Formats Verified",
  "Automated Ingest Guardrails Active",
];

const MODALITY_CARDS = [
  {
    id: "image-inputs",
    title: "IMAGE INPUTS",
    badge: "Auto-converted & Enhanced",
    description:
      "High-precision visual extraction with OpenCV.js perspective cropping, deskew, and Gemini Vision OCR.",
    icon: ImageIcon,
    cardClass:
      "border-emerald-200 bg-emerald-50/45 dark:border-emerald-500/30 dark:bg-emerald-950/20",
    badgeClass:
      "border-emerald-200 bg-emerald-100/80 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    iconClass: "text-emerald-600 dark:text-emerald-400",
    tileIconClass: "text-emerald-600 dark:text-emerald-400",
    items: [
      { label: "JPG / JPEG", sub: "Photos & scans", icon: ImageIcon },
      { label: "PNG", sub: "Lossless graphics", icon: ImageIcon },
      { label: "WEBP", sub: "Web optimized", icon: ImageIcon },
      { label: "HEIC", sub: "With conversion", icon: ImageIcon },
      { label: "Scanned Receipts", sub: "Receipt OCR", icon: ScanLine },
      { label: "Camera Captures", sub: "Mobile photos", icon: Camera },
    ],
  },
  {
    id: "audio-inputs",
    title: "AUDIO INPUTS",
    badge: "Denoised & Transcribed",
    description:
      "Real Web Audio API waveform decoding, verbatim speech-to-text transcription, and entity extraction.",
    icon: Mic,
    cardClass:
      "border-purple-200 bg-purple-50/45 dark:border-purple-500/30 dark:bg-purple-950/20",
    badgeClass:
      "border-purple-200 bg-purple-100/80 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
    iconClass: "text-purple-600 dark:text-purple-400",
    tileIconClass: "text-purple-600 dark:text-purple-400",
    items: [
      { label: "WAV", sub: "Lossless audio", icon: AudioLines },
      { label: "MP3", sub: "Standard audio", icon: Music },
      { label: "M4A", sub: "AAC audio", icon: Music },
      { label: "FLAC", sub: "High-fidelity", icon: FileAudio },
      { label: "OGG", sub: "Vorbis compressed", icon: FileAudio },
    ],
  },
  {
    id: "documents",
    title: "DOCUMENTS",
    badge: "Searchable & Structured",
    description:
      "Multi-page parsing, layout analysis, and structured table extraction across business documents.",
    icon: FileText,
    cardClass:
      "border-blue-200 bg-blue-50/45 dark:border-blue-500/30 dark:bg-blue-950/20",
    badgeClass:
      "border-blue-200 bg-blue-100/80 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
    iconClass: "text-blue-600 dark:text-blue-400",
    tileIconClass: "text-blue-600 dark:text-blue-400",
    items: [
      { label: "PDF Invoices", sub: "Single-page billing", icon: FileText },
      { label: "Multi-page Receipts", sub: "Batch PDF reports", icon: Files },
      { label: "Scanned Documents", sub: "OCR extraction", icon: ScanLine },
      { label: "DOCX Invoices", sub: "Word document parsing", icon: FileText },
    ],
  },
  {
    id: "live-capture",
    title: "LIVE IMAGES & CAPTURE",
    badge: "Real-Time Ingestion",
    description:
      "Instant browser camera snapshots, microphone recording, and real-time mobile upload workflows.",
    icon: Camera,
    cardClass:
      "border-amber-200 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-950/20",
    badgeClass:
      "border-amber-200 bg-amber-100/80 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    iconClass: "text-amber-600 dark:text-amber-400",
    tileIconClass: "text-amber-600 dark:text-amber-400",
    items: [
      { label: "Live Camera", sub: "Instant capture", icon: Camera },
      { label: "Mobile Sync", sub: "Real-time upload", icon: Smartphone },
      { label: "Video Frames", sub: "Extract from stream", icon: Video },
    ],
  },
  {
    id: "manual-forms",
    title: "MANUAL INPUT & FORMS",
    badge: "Direct Entry & Validation",
    description:
      "Interactive manual editing, direct clipboard pasting (Ctrl+V), and structured CSV ingestion.",
    icon: ClipboardList,
    cardClass:
      "border-rose-200 bg-rose-50/45 dark:border-rose-500/30 dark:bg-rose-950/20",
    badgeClass:
      "border-rose-200 bg-rose-100/80 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    iconClass: "text-rose-600 dark:text-rose-400",
    tileIconClass: "text-rose-600 dark:text-rose-400",
    items: [
      { label: "Manual Form", sub: "Key-value entry", icon: ClipboardList },
      { label: "Paste Clipboard", sub: "Image & text paste", icon: ClipboardPaste },
      { label: "Direct CSV Upload", sub: "Structured tables", icon: FileSpreadsheet },
    ],
  },
];

function getEntityPreview(record: DbRecord): string {
  if (record.merchant) return record.merchant;
  if (record.entities) {
    const parts = [
      record.entities.merchant,
      record.entities.personName,
      record.entities.orderId,
      record.entities.total,
    ].filter(Boolean);
    if (parts.length > 0) return parts.join(" · ");
  }
  return record.summary || "—";
}

function getStatusBadgeClass(status: DbRecord["status"]) {
  if (status === "Completed") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300";
  }
  return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300";
}

function countRecordsForModality(
  modality: ModalityBlueprint,
  records: DbRecord[]
): number {
  const validRecords = records.filter((r) => r.status !== "Failed");
  if (modality.matchExtensions.length > 0) {
    const exts = modality.matchExtensions.map((e) => e.toLowerCase());
    return validRecords.filter((r) => {
      const lowerName = r.fileName.toLowerCase();
      return exts.some((ext) => lowerName.endsWith(ext));
    }).length;
  }
  return validRecords.filter((r) => r.category === modality.matchCategory)
    .length;
}

export function FeatureSummaryView() {
  const [records, setRecords] = useState<DbRecord[]>([]);
  const [modalities, setModalities] =
    useState<ModalityBlueprint[]>(MODALITY_BLUEPRINTS);
  const [selectedModality, setSelectedModality] =
    useState<ModalityBlueprint | null>(null);
  const [kpis, setKpis] = useState<WorkspaceKpis>({
    totalProcessed: 0,
    avgProcessingTime: null,
    overallAccuracy: null,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const [recordsRes, modalitiesRes] = await Promise.all([
          fetch("/api/records", { cache: "no-store" }),
          fetch("/api/modalities", { cache: "no-store" }),
        ]);

        if (recordsRes.ok) {
          const data = (await recordsRes.json()) as {
            records: DbRecord[];
            kpis: WorkspaceKpis;
          };
          if (active) {
            setRecords(Array.isArray(data.records) ? data.records : []);
            if (data.kpis) setKpis(data.kpis);
          }
        }

        if (modalitiesRes.ok) {
          const modData = (await modalitiesRes.json()) as {
            modalities?: ModalityBlueprint[];
          };
          if (
            active &&
            Array.isArray(modData.modalities) &&
            modData.modalities.length > 0
          ) {
            setModalities(modData.modalities);
          }
        }
      } catch {
        // Keep empty/seed state cleanly
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const modalityByName = useMemo(() => {
    const map = new Map<string, ModalityBlueprint>();
    for (const mod of modalities) {
      map.set(mod.name.toLowerCase(), mod);
    }
    return map;
  }, [modalities]);

  const counts = useMemo(() => {
    const images = records.filter((r) => r.category === "Images").length;
    const audio = records.filter((r) => r.category === "Audio").length;
    const docs = records.filter((r) => r.category === "Documents").length;
    return { images, audio, docs };
  }, [records]);

  const handleDownloadCsv = () => {
    const header = [
      "Name",
      "Category",
      "Detected Type",
      "Entities / Merchant",
      "Confidence (%)",
      "Processing Time (s)",
      "Status",
      "Created At",
    ];
    const rows = records.map((r) => [
      r.fileName,
      r.category,
      r.detectedType,
      getEntityPreview(r),
      r.accuracy !== null ? String(r.accuracy) : "",
      r.processingTime > 0 ? String(r.processingTime) : "",
      r.status,
      r.createdAt,
    ]);
    const csv = [header, ...rows]
      .map((line) =>
        line.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")
      )
      .join("\n");
    triggerFileDownload(
      csv,
      "scanandspeak_feature_summary_export.csv",
      "text/csv;charset=utf-8;"
    );
  };

  const renderModalityGroupCard = (
    group: (typeof MODALITY_CARDS)[number],
    compact = false
  ) => {
    const GroupIcon = group.icon;
    return (
      <div
        key={group.id}
        className={`rounded-2xl border p-5 shadow-xs sm:p-6 ${group.cardClass}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GroupIcon className={`h-5 w-5 ${group.iconClass}`} />
            <h3 className="text-sm font-extrabold tracking-wide text-slate-900 dark:text-white">
              {group.title}
            </h3>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${group.badgeClass}`}
          >
            {group.badge}
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-[13px] dark:text-slate-300">
          {group.description}
        </p>

        <div
          className={`focus-group-subtle mt-4 grid gap-3 ${
            compact
              ? "grid-cols-1 sm:grid-cols-3"
              : "grid-cols-2 sm:grid-cols-3"
          }`}
        >
          {group.items.map((item) => {
            const ItemIcon = item.icon;
            const blueprint = modalityByName.get(item.label.toLowerCase());
            const liveCount = blueprint
              ? countRecordsForModality(blueprint, records)
              : 0;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  if (blueprint) setSelectedModality(blueprint);
                }}
                aria-label={`Inspect ${item.label} pipeline workflow`}
                className={`group relative flex cursor-pointer flex-col items-center rounded-xl border border-slate-200/80 bg-white px-3 text-center shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-sm focus:ring-2 focus:ring-blue-500/40 focus:outline-none dark:border-slate-700/80 dark:bg-slate-900/90 dark:hover:border-slate-500 ${
                  compact ? "py-3.5" : "py-4"
                }`}
              >
                {liveCount > 0 && (
                  <span
                    className={`absolute top-2 right-2 inline-flex min-w-5 items-center justify-center rounded-full border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${group.badgeClass}`}
                  >
                    {liveCount}
                  </span>
                )}
                <div
                  className={`flex items-center justify-center rounded-lg bg-slate-50 transition-transform duration-200 group-hover:scale-105 dark:bg-slate-800 ${
                    compact ? "mb-1.5 h-8 w-8" : "mb-2 h-9 w-9"
                  }`}
                >
                  <ItemIcon
                    className={`${compact ? "h-4 w-4" : "h-5 w-5"} ${group.tileIconClass}`}
                  />
                </div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  {item.label}
                </p>
                <p className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                  {item.sub}
                </p>
                <span className="mt-1.5 text-[9.5px] font-semibold tracking-wide text-slate-400 opacity-0 transition-opacity duration-200 group-hover:opacity-100 dark:text-slate-500">
                  Inspect pipeline &rarr;
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      {/* Header matching Light-Grid PDF Page 8 */}
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
        <div className="flex items-start gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-700 shadow-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
            <LayoutGrid className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
              Feature &amp; Summary &mdash; Supported Input Modalities &amp; AI
              Capabilities
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
              Explore the 22+ verified file formats, input methods, and
              extraction capabilities supported across ScanAndSpeak&apos;s
              dual-track AI pipelines.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 lg:max-w-xs lg:justify-end">
          {STATUS_PILLS.map((label) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/90 px-3 py-1 text-[11px] font-semibold text-emerald-700 shadow-2xs dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {label}
            </span>
          ))}
        </div>
      </div>

      {/* Full-Width Grid of Dedicated Feature & Modality Cards */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
            Full-Width Grid of Dedicated Feature &amp; Modality Cards
          </h2>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Click any format card to inspect its AI pipeline, metrics &amp;
            workflow
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {renderModalityGroupCard(MODALITY_CARDS[0])}
          {renderModalityGroupCard(MODALITY_CARDS[1])}
          {renderModalityGroupCard(MODALITY_CARDS[2])}
          <div className="flex flex-col gap-5">
            {renderModalityGroupCard(MODALITY_CARDS[3], true)}
            {renderModalityGroupCard(MODALITY_CARDS[4], true)}
          </div>
        </div>
      </section>

      {/* Recent Processed Summary Table — live local DB */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Recent Processed Summary
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {loading
                ? "Loading live metrics..."
                : `${kpis.totalProcessed} total (${counts.images} Image · ${counts.audio} Audio · ${counts.docs} Doc) • Avg time ${kpis.avgProcessingTime !== null ? `${kpis.avgProcessingTime}s` : "—"} • Avg accuracy ${kpis.overallAccuracy !== null ? `${kpis.overallAccuracy}%` : "—"}`}
            </p>
          </div>

          <div className="focus-group-subtle flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={records.length === 0}
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Download Combined CSV
            </button>
            <Link
              href="/uploading"
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Upload New
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead className="border-b border-slate-200/80 bg-slate-50/50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-3 py-3">Type</th>
                <th className="px-3 py-3">Detected Entities / Merchant</th>
                <th className="px-3 py-3">Confidence</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Loading summary metrics from database...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No records processed yet. Upload a receipt image or audio
                    file on{" "}
                    <Link
                      href="/uploading"
                      className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Uploading
                    </Link>{" "}
                    to populate live analytics.
                  </td>
                </tr>
              ) : (
                records.slice(0, 12).map((record) => (
                  <tr
                    key={record.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-3 font-semibold text-slate-900 dark:text-slate-100">
                      {record.fileName}
                    </td>
                    <td className="px-3 py-3">
                      <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 capitalize dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {record.detectedType.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-3 text-slate-600 dark:text-slate-300">
                      {getEntityPreview(record)}
                    </td>
                    <td className="px-3 py-3 font-semibold text-emerald-600 dark:text-emerald-400">
                      {record.accuracy !== null ? `${record.accuracy}%` : "—"}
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
                    <td className="px-5 py-3 text-right">
                      <Link
                        href={`/compare?id=${encodeURIComponent(record.id)}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-600 transition-colors hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400"
                      >
                        View Compare
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Light Footer Strip */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-2xl border border-slate-200/90 bg-white/90 px-5 py-3.5 text-center text-xs text-slate-600 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900/80 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          All inputs undergo automated validation and MIME routing
        </span>
        <span className="hidden text-slate-300 sm:inline dark:text-slate-700">
          &bull;
        </span>
        <span>Processing latency optimized with parallel Gemini API calls</span>
        <span className="hidden text-slate-300 sm:inline dark:text-slate-700">
          &bull;
        </span>
        <span>Structured JSON &amp; CSV output schemas</span>
      </div>

      <ModalityDetailModal
        modality={selectedModality}
        liveCount={
          selectedModality
            ? countRecordsForModality(selectedModality, records)
            : 0
        }
        onClose={() => setSelectedModality(null)}
      />
    </div>
  );
}

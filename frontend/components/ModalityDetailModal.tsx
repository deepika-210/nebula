"use client";

import { useEffect } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Camera,
  CheckCircle2,
  ClipboardList,
  ClipboardPaste,
  Clock,
  Cpu,
  Database,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Files,
  Image as ImageIcon,
  Layers,
  Mic,
  Music,
  ScanLine,
  Smartphone,
  Sparkles,
  TrendingUp,
  Video,
  X,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  ModalityAccent,
  ModalityBlueprint,
} from "@/lib/modalityBlueprints";

interface ModalityDetailModalProps {
  modality: ModalityBlueprint | null;
  liveCount: number;
  onClose: () => void;
}

const ACCENT_STYLES: Record<
  ModalityAccent,
  {
    badge: string;
    iconBox: string;
    headerTint: string;
    button: string;
    barAfter: string;
    barTrack: string;
    stepNum: string;
    donutColors: string[];
    outputChip: string;
  }
> = {
  emerald: {
    badge:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    iconBox:
      "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    headerTint:
      "from-emerald-50/80 via-white to-white dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900",
    button: "bg-emerald-600 text-white hover:bg-emerald-700",
    barAfter: "#059669",
    barTrack: "bg-emerald-500",
    stepNum:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    donutColors: ["#059669", "#10b981", "#34d399", "#0f766e"],
    outputChip:
      "border-emerald-200/80 bg-emerald-50/60 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200",
  },
  purple: {
    badge:
      "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
    iconBox:
      "border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
    headerTint:
      "from-purple-50/80 via-white to-white dark:from-purple-950/30 dark:via-slate-900 dark:to-slate-900",
    button: "bg-purple-600 text-white hover:bg-purple-700",
    barAfter: "#7c3aed",
    barTrack: "bg-purple-500",
    stepNum:
      "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
    donutColors: ["#7c3aed", "#8b5cf6", "#a78bfa", "#5b21b6"],
    outputChip:
      "border-purple-200/80 bg-purple-50/60 text-purple-800 dark:border-purple-500/25 dark:bg-purple-500/10 dark:text-purple-200",
  },
  blue: {
    badge:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
    iconBox:
      "border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
    headerTint:
      "from-blue-50/80 via-white to-white dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900",
    button: "bg-blue-600 text-white hover:bg-blue-700",
    barAfter: "#2563eb",
    barTrack: "bg-blue-500",
    stepNum:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
    donutColors: ["#2563eb", "#3b82f6", "#60a5fa", "#1d4ed8"],
    outputChip:
      "border-blue-200/80 bg-blue-50/60 text-blue-800 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-200",
  },
  amber: {
    badge:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    iconBox:
      "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    headerTint:
      "from-amber-50/85 via-white to-white dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900",
    button: "bg-amber-600 text-white hover:bg-amber-700",
    barAfter: "#d97706",
    barTrack: "bg-amber-500",
    stepNum:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    donutColors: ["#d97706", "#f59e0b", "#fbbf24", "#b45309"],
    outputChip:
      "border-amber-200/80 bg-amber-50/60 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200",
  },
  rose: {
    badge:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    iconBox:
      "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    headerTint:
      "from-rose-50/80 via-white to-white dark:from-rose-950/30 dark:via-slate-900 dark:to-slate-900",
    button: "bg-rose-600 text-white hover:bg-rose-700",
    barAfter: "#e11d48",
    barTrack: "bg-rose-500",
    stepNum:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    donutColors: ["#e11d48", "#f43f5e", "#fb7185", "#be123c"],
    outputChip:
      "border-rose-200/80 bg-rose-50/60 text-rose-800 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-200",
  },
};

function ModalityIcon({
  modality,
  className,
}: {
  modality: ModalityBlueprint;
  className: string;
}) {
  switch (modality.id) {
    case "scanned-receipts":
    case "scanned-documents":
      return <ScanLine className={className} />;
    case "camera-captures":
    case "live-camera":
      return <Camera className={className} />;
    case "wav":
      return <AudioLines className={className} />;
    case "mp3":
    case "m4a":
      return <Music className={className} />;
    case "flac":
    case "ogg":
      return <FileAudio className={className} />;
    case "multi-page-receipts":
      return <Files className={className} />;
    case "pdf-invoices":
    case "docx-invoices":
      return <FileText className={className} />;
    case "mobile-sync":
      return <Smartphone className={className} />;
    case "video-frames":
      return <Video className={className} />;
    case "manual-form":
      return <ClipboardList className={className} />;
    case "paste-clipboard":
      return <ClipboardPaste className={className} />;
    case "direct-csv-upload":
      return <FileSpreadsheet className={className} />;
    default:
      if (modality.category === "Audio Inputs") {
        return <Mic className={className} />;
      }
      if (modality.category === "Documents") {
        return <FileText className={className} />;
      }
      return <ImageIcon className={className} />;
  }
}

function getSeverityMeta(severity: number) {
  if (severity >= 75) {
    return {
      label: "High",
      pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
      bar: "bg-rose-500",
    };
  }
  if (severity >= 50) {
    return {
      label: "Medium",
      pill: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
      bar: "bg-amber-500",
    };
  }
  return {
    label: "Low",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    bar: "bg-emerald-500",
  };
}

export function ModalityDetailModal({
  modality,
  liveCount,
  onClose,
}: ModalityDetailModalProps) {
  useEffect(() => {
    if (!modality) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [modality, onClose]);

  if (!modality) return null;

  const accent = ACCENT_STYLES[modality.accentColor];
  const accuracyGain =
    modality.metrics.afterAccuracy - modality.metrics.beforeAccuracy;
  const totalLatencyMs = modality.pipelineSteps.reduce(
    (sum, s) => sum + s.latencyMs,
    0
  );

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modality-modal-title"
      onClick={onClose}
    >
      <div
        className="modal-panel-in relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        <div
          className={`shrink-0 border-b border-slate-200/80 bg-gradient-to-br px-5 py-4 sm:px-7 sm:py-5 dark:border-slate-800 ${accent.headerTint}`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border shadow-xs ${accent.iconBox}`}
              >
                <ModalityIcon modality={modality} className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="modality-modal-title"
                    className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white"
                  >
                    {modality.name}
                  </h2>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${accent.badge}`}
                  >
                    {modality.category}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    <Database className="h-3 w-3 text-slate-500" />
                    {liveCount} stored in DB
                  </span>
                </div>
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-[13px] dark:text-slate-300">
                  {modality.summary}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close pipeline diagnostic modal"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {modality.supportedExtensions.map((ext) => (
                <span
                  key={ext}
                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {ext}
                </span>
              ))}
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
                <Clock className="h-3 w-3" />~
                {modality.metrics.estimatedLatencySec}s avg
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
                <Layers className="h-3 w-3" />
                {modality.metrics.schemaOutputFormat}
              </span>
            </div>

            <Link
              href={modality.tryUrl}
              onClick={onClose}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-xs transition-colors ${accent.button}`}
            >
              Try This Input
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
          {/* Challenges & Techniques Row */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Challenges / Difficulties Detected */}
            <div className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-800/35">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                  Challenges &amp; Difficulties Detected
                </h3>
              </div>
              <div className="mt-3.5 space-y-3">
                {modality.difficulties.map((item) => {
                  const sev = getSeverityMeta(item.severity);
                  return (
                    <div key={item.label}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.label}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${sev.pill}`}
                          >
                            {sev.label}
                          </span>
                          <span className="w-8 text-right font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {item.severity}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${sev.bar}`}
                          style={{ width: `${Math.min(100, item.severity)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Techniques & Skills Applied */}
            <div className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-800/35">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                  Techniques &amp; Skills Applied
                </h3>
              </div>
              <div className="mt-3.5 space-y-2.5">
                {modality.techniques.map((tech) => (
                  <div
                    key={tech.name}
                    className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${accent.badge}`}
                      >
                        {tech.name}
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                      {tech.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Recharts Diagnostics */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Bar Chart: Before vs After */}
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                    Before vs. After Quality (%)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Raw input vs. ScanAndSpeak cleaned output
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <TrendingUp className="h-3 w-3" />
                  {modality.metrics.beforeAccuracy}% &rarr;{" "}
                  {modality.metrics.afterAccuracy}% (+{accuracyGain}%)
                </span>
              </div>

              <div className="mt-3 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart
                    data={modality.metrics.stepBreakdown}
                    margin={{ top: 10, right: 8, left: -20, bottom: 0 }}
                    barGap={6}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#e2e8f0"
                    />
                    <XAxis
                      dataKey="metric"
                      tick={{ fontSize: 11, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: "#64748b" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(148,163,184,0.12)" }}
                      contentStyle={{
                        borderRadius: "12px",
                        border: "1px solid #e2e8f0",
                        fontSize: "12px",
                        boxShadow: "0 8px 20px -4px rgba(15,23,42,0.12)",
                      }}
                      formatter={(value) => [`${value}%`, ""]}
                    />
                    <Legend
                      iconType="circle"
                      wrapperStyle={{ fontSize: "11px", paddingTop: "6px" }}
                    />
                    <Bar
                      dataKey="before"
                      name="Raw Input"
                      fill="#94a3b8"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={32}
                    />
                    <Bar
                      dataKey="after"
                      name="Cleaned Output"
                      fill={accent.barAfter}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Donut Chart: Pipeline Effort & Confidence Contribution */}
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                    Pipeline Contribution Breakdown
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Share of accuracy gain &amp; processing effort
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Sparkles className="h-3 w-3" />
                  100% traced
                </span>
              </div>

              <div className="mt-2 flex h-56 flex-col items-center justify-center sm:flex-row">
                <div className="h-44 w-full sm:h-full sm:w-3/5">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <PieChart>
                      <Pie
                        data={modality.metrics.stageContribution}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={76}
                        paddingAngle={3}
                        stroke="none"
                      >
                        {modality.metrics.stageContribution.map(
                          (entry, index) => (
                            <Cell
                              key={entry.name}
                              fill={
                                accent.donutColors[
                                  index % accent.donutColors.length
                                ]
                              }
                            />
                          )
                        )}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          borderRadius: "12px",
                          border: "1px solid #e2e8f0",
                          fontSize: "12px",
                          boxShadow: "0 8px 20px -4px rgba(15,23,42,0.12)",
                        }}
                        formatter={(value) => [`${value}%`, "Contribution"]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-1 grid w-full grid-cols-2 gap-x-3 gap-y-2 sm:mt-0 sm:w-2/5 sm:grid-cols-1">
                  {modality.metrics.stageContribution.map((slice, index) => (
                    <div
                      key={slice.name}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor:
                              accent.donutColors[
                                index % accent.donutColors.length
                              ],
                          }}
                        />
                        <span className="truncate">{slice.name}</span>
                      </span>
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                        {slice.value}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Step-by-Step Pipeline Timeline */}
          <div className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-800/35">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-white">
                  Step-by-Step Pipeline Workflow
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  Total ~{totalLatencyMs} ms
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                  <Database className="h-3 w-3" />
                  {liveCount} {liveCount === 1 ? "file" : "files"} in records.json
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-5">
              {modality.pipelineSteps.map((step, index) => (
                <div
                  key={step.step}
                  className="relative flex flex-col rounded-xl border border-slate-200/80 bg-white p-3 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`inline-flex h-6 items-center justify-center rounded-md border px-1.5 font-mono text-[10.5px] font-bold ${accent.stepNum}`}
                    >
                      {step.step}
                    </span>
                    <span className="font-mono text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      {step.latencyMs}ms
                    </span>
                  </div>
                  <p className="mt-2 text-[11.5px] font-bold leading-snug text-slate-900 dark:text-white">
                    {step.title}
                  </p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {step.action}
                  </p>
                  {index < modality.pipelineSteps.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="hidden sm:pointer-events-none sm:absolute sm:-right-2 sm:top-1/2 sm:z-10 sm:flex sm:h-4 sm:w-4 sm:-translate-y-1/2 sm:items-center sm:justify-center sm:rounded-full sm:border sm:border-slate-200 sm:bg-white sm:text-slate-400 dark:sm:border-slate-700 dark:sm:bg-slate-800"
                    >
                      <ArrowRight className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Major Extracted Outputs */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                Major Outputs:
              </span>
              {modality.majorOutputs.map((output) => (
                <span
                  key={output}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${accent.outputChip}`}
                >
                  {output}
                </span>
              ))}
            </div>

            <div className="focus-group-subtle flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Close
              </button>
              <Link
                href={modality.tryUrl}
                onClick={onClose}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${accent.button}`}
              >
                Open Workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Check,
  CheckCircle2,
  Clock,
  FileStack,
  Gauge,
  MessageSquareQuote,
  ScanText,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Star,
} from "lucide-react";
import {
  computeCategoryCounts,
  computeKpis,
  type CategoryCounts,
  type DbRecord,
  type WorkspaceKpis,
} from "@/lib/recordTypes";

interface ReviewItem {
  id: string;
  author?: string;
  overall: number;
  accuracy: number;
  usability: number;
  comment: string;
  submittedAt: string;
}

interface ReviewAverages {
  count: number;
  overall: number | null;
  accuracy: number | null;
  usability: number | null;
}

const FEEDBACK_STORAGE_KEY = "nexora-feedback";

const RAW_WAVEFORM_BARS = [
  14, 28, 18, 40, 26, 48, 30, 52, 24, 44, 34, 56, 22, 38, 46, 26, 50, 32, 20,
  42, 30, 48, 16, 36,
];
const CLEAN_WAVEFORM_BARS = [
  8, 18, 12, 34, 22, 42, 26, 46, 18, 38, 28, 44, 16, 32, 40, 20, 42, 24, 14,
  36, 22, 38, 10, 26,
];

interface VerificationSummary {
  validated: number;
  failed: number;
  conflictsDetected: number;
  highConfFailure: {
    fileName: string;
    confidence: number;
    reason: string;
  } | null;
}

function getRecordValidationStatus(record: DbRecord): "PASSED" | "FAILED" {
  const extracted =
    record.extractedJson && typeof record.extractedJson === "object"
      ? record.extractedJson
      : {};

  const validationObj =
    extracted.validation && typeof extracted.validation === "object"
      ? (extracted.validation as { status?: unknown })
      : null;

  const rawStatus =
    typeof validationObj?.status === "string"
      ? validationObj.status
      : typeof extracted.validation_status === "string"
        ? extracted.validation_status
        : null;

  if (rawStatus) {
    const upper = rawStatus.toUpperCase();
    if (upper === "FAILED" || upper === "FAIL") return "FAILED";
    if (upper === "PASSED" || upper === "PASS") return "PASSED";
  }

  if (record.status === "Failed") return "FAILED";
  if (record.availability?.toUpperCase().startsWith("FAILED")) return "FAILED";
  return "PASSED";
}

function getRecordConflictCount(record: DbRecord): number {
  const extracted =
    record.extractedJson && typeof record.extractedJson === "object"
      ? record.extractedJson
      : {};

  if (Array.isArray(extracted.conflicts)) {
    return extracted.conflicts.length;
  }

  if (Array.isArray(extracted.issues)) {
    const conflictIssues = extracted.issues.filter((issue) => {
      if (!issue || typeof issue !== "object") return false;
      const type = String((issue as { type?: unknown }).type ?? "").toLowerCase();
      return type.includes("conflict");
    });
    if (conflictIssues.length > 0) return conflictIssues.length;
  }

  if (Array.isArray(record.detectedIssues)) {
    return record.detectedIssues.filter((msg) =>
      String(msg).toLowerCase().includes("conflict")
    ).length;
  }

  return 0;
}

function computeVerificationSummary(records: DbRecord[]): VerificationSummary {
  let validated = 0;
  let failed = 0;
  let conflictsDetected = 0;
  let highConfFailure: VerificationSummary["highConfFailure"] = null;

  for (const record of records) {
    const validationStatus = getRecordValidationStatus(record);
    if (validationStatus === "FAILED") {
      failed += 1;
    } else {
      validated += 1;
    }

    conflictsDetected += getRecordConflictCount(record);

    if (validationStatus === "FAILED" && typeof record.accuracy === "number") {
      const conf = Math.round(record.accuracy);
      if (conf >= 80 && (!highConfFailure || conf > highConfFailure.confidence)) {
        const extracted =
          record.extractedJson && typeof record.extractedJson === "object"
            ? record.extractedJson
            : {};
        const validationObj =
          extracted.validation && typeof extracted.validation === "object"
            ? (extracted.validation as { failed_rules?: unknown })
            : null;
        const firstRule =
          Array.isArray(validationObj?.failed_rules) &&
          validationObj.failed_rules.length > 0
            ? String(validationObj.failed_rules[0])
            : record.detectedIssues?.[0] || "Failed independent verification rule";
        highConfFailure = {
          fileName: record.fileName,
          confidence: conf,
          reason: firstRule,
        };
      }
    }
  }

  return { validated, failed, conflictsDetected, highConfFailure };
}

function computeAverages(items: ReviewItem[]): ReviewAverages {
  if (items.length === 0) {
    return { count: 0, overall: null, accuracy: null, usability: null };
  }
  const avg = (nums: number[]) =>
    Number((nums.reduce((sum, n) => sum + n, 0) / nums.length).toFixed(1));
  return {
    count: items.length,
    overall: avg(items.map((r) => Number(r.overall) || 0)),
    accuracy: avg(items.map((r) => Number(r.accuracy) || 0)),
    usability: avg(items.map((r) => Number(r.usability) || 0)),
  };
}

function StarRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs font-medium text-slate-700 sm:text-[13px] dark:text-slate-200">
        {label}
      </span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onChange(star)}
            aria-label={`Rate ${label} ${star} out of 5`}
            className="cursor-pointer p-0.5 transition-transform hover:scale-110"
          >
            <Star
              className={`h-4 w-4 ${
                star <= value
                  ? "fill-amber-400 text-amber-400"
                  : "text-slate-300 dark:text-slate-600"
              }`}
            />
          </button>
        ))}
        <span className="ml-1 w-7 text-right font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
          {value}.0
        </span>
      </div>
    </div>
  );
}

function formatReviewDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export function OverviewWorkspace({ children }: { children?: ReactNode }) {
  const [records, setRecords] = useState<DbRecord[]>([]);
  const [kpis, setKpis] = useState<WorkspaceKpis>({
    totalProcessed: 0,
    avgProcessingTime: null,
    overallAccuracy: null,
  });
  const [counts, setCounts] = useState<CategoryCounts>({
    images: 0,
    audio: 0,
    docs: 0,
    failed: 0,
  });
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [statsError, setStatsError] = useState(false);

  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [author, setAuthor] = useState("");
  const [overallRating, setOverallRating] = useState(5);
  const [accuracyRating, setAccuracyRating] = useState(5);
  const [usabilityRating, setUsabilityRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState(false);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const [recordsRes, reviewsRes] = await Promise.all([
          fetch("/api/records", { cache: "no-store" }),
          fetch("/api/reviews", { cache: "no-store" }),
        ]);

        if (recordsRes.ok) {
          const data = (await recordsRes.json()) as {
            records?: DbRecord[];
            kpis?: WorkspaceKpis;
            counts?: CategoryCounts;
          };
          if (active) {
            const list = Array.isArray(data.records) ? data.records : [];
            setRecords(list);
            setKpis(data.kpis ?? computeKpis(list));
            setCounts(
              list.length > 0 || !data.counts
                ? computeCategoryCounts(list)
                : data.counts
            );
            setStatsError(false);
          }
        } else {
          if (active) setStatsError(true);
          console.error("Overview /api/records returned status:", recordsRes.status);
        }

        if (reviewsRes.ok) {
          const revData = (await reviewsRes.json()) as {
            reviews?: ReviewItem[];
          };
          if (active && Array.isArray(revData.reviews)) {
            setReviews(revData.reviews);
          }
        }
      } catch (err) {
        if (active) setStatsError(true);
        console.error("Overview live stats fetch failed:", err);
      } finally {
        if (active) setStatsLoaded(true);
      }
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };
    const handleFocus = () => {
      void load();
    };

    void load();
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const splitCounts = counts;
  const verification = useMemo(
    () => computeVerificationSummary(records),
    [records]
  );
  const averages = useMemo(() => computeAverages(reviews), [reviews]);

  const handleSubmitReview = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);

    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          author: author.trim() || undefined,
          overall: overallRating,
          accuracy: accuracyRating,
          usability: usabilityRating,
          comment: comment.trim(),
        }),
      });

      if (!res.ok) throw new Error("Failed to save review");
      const data = (await res.json()) as { reviews: ReviewItem[] };
      const nextReviews = Array.isArray(data.reviews) ? data.reviews : reviews;
      setReviews(nextReviews);

      try {
        window.localStorage.setItem(
          FEEDBACK_STORAGE_KEY,
          JSON.stringify(nextReviews)
        );
      } catch {
        // Ignore storage quota issues
      }

      setAuthor("");
      setComment("");
      setSubmittedNotice(true);
      window.setTimeout(() => setSubmittedNotice(false), 3200);
    } catch {
      // Keep form content intact so user can retry
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {/* Compact Live Stats Strip */}
      <section aria-label="Live Platform Metrics" className="mt-8 w-full">
        <div className="focus-blur-group grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-400/60 hover:shadow-md sm:px-5 sm:py-4 dark:border-slate-700/80 dark:hover:border-cyan-400/50">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              <Activity className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
              <span className="truncate">Files Processed</span>
            </div>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {statsLoaded ? kpis.totalProcessed : "…"}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {splitCounts.images} Image &middot; {splitCounts.audio} Audio
              {splitCounts.docs > 0 ? ` · ${splitCounts.docs} Doc` : ""}
              {splitCounts.failed > 0 ? ` · ${splitCounts.failed} Failed` : ""}
            </p>
          </div>

          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-400/60 hover:shadow-md sm:px-5 sm:py-4 dark:border-slate-700/80 dark:hover:border-emerald-400/50">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              <Gauge className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="truncate">Avg. Confidence</span>
            </div>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-emerald-600 dark:text-emerald-400">
              {!statsLoaded
                ? "…"
                : kpis.overallAccuracy !== null
                  ? `${kpis.overallAccuracy}%`
                  : "—"}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {statsError ? "Unable to reach database" : "Live extraction accuracy"}
            </p>
          </div>

          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-purple-400/60 hover:shadow-md sm:px-5 sm:py-4 dark:border-slate-700/80 dark:hover:border-purple-400/50">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              <Clock className="h-3.5 w-3.5 shrink-0 text-purple-600 dark:text-purple-400" />
              <span className="truncate">Avg. Process Time</span>
            </div>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {!statsLoaded
                ? "…"
                : kpis.avgProcessingTime !== null
                  ? `${kpis.avgProcessingTime}s`
                  : "—"}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Parallel Gemini pipeline
            </p>
          </div>

          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/60 hover:shadow-md sm:px-5 sm:py-4 dark:border-slate-700/80 dark:hover:border-amber-400/50">
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              <FileStack className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate">Supported Formats</span>
            </div>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              21+
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Images, audio, PDFs &amp; CSVs
            </p>
          </div>
        </div>
      </section>

      {/* Week 2 Verification Overview */}
      <section
        aria-label="Week 2 Verification Overview"
        className="mt-8 w-full sm:mt-10"
      >
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 p-4 sm:p-6 dark:border-slate-700/80">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 sm:mb-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg dark:text-white">
                  Week 2 Verification Overview
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300">
                  <ShieldCheck className="h-3 w-3" />
                  Independent Rules Engine
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 sm:text-[13px] dark:text-slate-400">
                Live validation status and cross-field conflict detection from
                processed MongoDB records.
              </p>
            </div>
            <Link
              href="/uploading"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 transition-colors hover:text-blue-700 dark:text-blue-400"
            >
              Inspect records
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="focus-blur-group grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-3.5 dark:border-emerald-500/25 dark:bg-emerald-500/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wide text-emerald-700 uppercase dark:text-emerald-300">
                  Validated
                </span>
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-emerald-700 dark:text-emerald-300">
                {statsLoaded ? verification.validated : "…"}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-800/80 dark:text-emerald-200/75">
                Passed schema &amp; math checks
              </p>
            </div>

            <div className="rounded-xl border border-rose-200/80 bg-rose-50/60 px-4 py-3.5 dark:border-rose-500/25 dark:bg-rose-500/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wide text-rose-700 uppercase dark:text-rose-300">
                  Failed Validation
                </span>
                <ShieldX className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-rose-700 dark:text-rose-300">
                {statsLoaded ? verification.failed : "…"}
              </p>
              <p className="mt-0.5 text-[11px] text-rose-800/80 dark:text-rose-200/75">
                Rule mismatch or guardrail block
              </p>
            </div>

            <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 px-4 py-3.5 dark:border-amber-500/25 dark:bg-amber-500/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-300">
                  Conflicts Detected
                </span>
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-amber-700 dark:text-amber-300">
                {statsLoaded ? verification.conflictsDetected : "…"}
              </p>
              <p className="mt-0.5 text-[11px] text-amber-800/80 dark:text-amber-200/75">
                Contradicting totals or values
              </p>
            </div>
          </div>

          {/* Confidence != Validity Visual Callout */}
          <div className="mt-4 rounded-xl border border-slate-200/90 bg-slate-50/80 p-3.5 sm:p-4 dark:border-slate-700/80 dark:bg-slate-900/70">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <p className="text-xs font-bold text-slate-900 sm:text-[13px] dark:text-white">
                    High Confidence &ne; Validated
                  </p>
                  <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {verification.highConfFailure
                      ? "Live DB example"
                      : "Example"}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                  {verification.highConfFailure ? (
                    <>
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        {verification.highConfFailure.fileName}
                      </span>{" "}
                      scored high OCR confidence yet failed independent
                      verification: {verification.highConfFailure.reason}
                    </>
                  ) : (
                    <>
                      A model can read a value clearly at{" "}
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                        96%
                      </span>{" "}
                      confidence and still fail verification (e.g., line items
                      don&apos;t sum to the printed total or a date/currency
                      conflicts across pages).
                    </>
                  )}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-mono text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <Gauge className="h-3.5 w-3.5" />
                  {verification.highConfFailure
                    ? `${verification.highConfFailure.confidence}% Confidence`
                    : "96% Confidence"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
                  <ShieldX className="h-3.5 w-3.5" />
                  Validation Failed
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {children}

      {/* Compact "Before vs. After" Showcase Strip */}
      <section aria-label="Before vs After Showcase" className="mt-10 w-full sm:mt-12">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white">
              Before vs. After Showcase
            </h2>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
              A quick preview of how NEXORA restores noisy captures into
              structured output.
            </p>
          </div>
          <Link
            href="/uploading"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 transition-colors hover:text-blue-700 dark:text-blue-400"
          >
            Test with your own file
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="focus-blur-group grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
          {/* Receipt OCR Teaser */}
          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 p-4 sm:p-5 dark:border-slate-700/80">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <ScanText className="h-4 w-4" />
                </span>
                Receipt OCR Restoration
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                OpenCV.js + Gemini Vision
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Before */}
              <div className="rounded-xl border border-slate-200 bg-slate-100/90 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                <span className="text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                  Before &middot; Raw Photo
                </span>
                <div className="mt-2.5 flex flex-col gap-1.5 rounded-lg bg-slate-300/70 p-3 font-mono text-[10px] text-slate-600/80 shadow-inner -rotate-2 blur-[0.45px] dark:bg-slate-700/70 dark:text-slate-300/80">
                  <div className="flex justify-between">
                    <span>METRO MART</span>
                    <span>12/04</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Latte x2</span>
                    <span>9.50</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Croissant</span>
                    <span>4.25</span>
                  </div>
                  <div className="border-t border-slate-400/50 pt-1 flex justify-between font-semibold">
                    <span>TOT</span>
                    <span>13.75</span>
                  </div>
                </div>
              </div>

              {/* After */}
              <div className="rounded-xl border border-emerald-200 bg-white p-3 shadow-2xs dark:border-emerald-500/30 dark:bg-slate-900">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  After &middot; Clean &amp; JSON
                </span>
                <div className="mt-2.5 space-y-1 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 font-mono text-[10px] text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200">
                  <div className="flex justify-between">
                    <span className="text-slate-500">merchant</span>
                    <span className="font-semibold">&quot;Metro Mart&quot;</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">items</span>
                    <span className="font-semibold">2 lines parsed</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">total</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      13.75
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200/80 pt-1 dark:border-slate-700">
                    <span className="text-slate-500">check</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      verified
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Audio STT Teaser */}
          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 p-4 sm:p-5 dark:border-slate-700/80">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300">
                  <AudioLines className="h-4 w-4" />
                </span>
                Audio Speech-to-Text
              </span>
              <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-300">
                Web Audio + Gemini STT
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Before */}
              <div className="rounded-xl border border-slate-200 bg-slate-100/90 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                <span className="text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                  Before &middot; Noisy Signal
                </span>
                <div className="mt-3 flex h-14 items-center gap-[3px] px-1">
                  {RAW_WAVEFORM_BARS.map((h, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-full bg-slate-400/80 dark:bg-slate-500"
                      style={{ height: `${h}px` }}
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                  Background hum &amp; echo spikes
                </p>
              </div>

              {/* After */}
              <div className="rounded-xl border border-purple-200 bg-white p-3 shadow-2xs dark:border-purple-500/30 dark:bg-slate-900">
                <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider text-purple-700 uppercase dark:text-purple-400">
                  <Sparkles className="h-3 w-3" />
                  After &middot; Verbatim &amp; Entities
                </span>
                <div className="mt-3 flex h-8 items-center gap-[3px] px-1">
                  {CLEAN_WAVEFORM_BARS.map((h, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-full bg-purple-500/85 dark:bg-purple-400"
                      style={{ height: `${Math.round(h * 0.6)}px` }}
                    />
                  ))}
                </div>
                <p className="mt-2 truncate rounded-md border border-slate-100 bg-slate-50 px-2 py-1 text-[10px] text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200">
                  &quot;Confirmed order total $42.80...&quot;
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Ratings & Reviews (#reviews) */}
      <section
        id="reviews"
        aria-label="Ratings and Reviews"
        className="mt-10 w-full scroll-mt-24 sm:mt-12"
      >
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white">
              <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
              Ratings &amp; Reviews
            </h2>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
              Live community evaluation saved directly to your local database
              and synced with Iro.
            </p>
          </div>
        </div>

        {/* Live Average Rating Strip */}
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { label: "Overall Experience", value: averages.overall },
            { label: "Extraction Accuracy", value: averages.accuracy },
            { label: "UI / Usability", value: averages.usability },
          ].map((item) => (
            <div
              key={item.label}
              className="nebula-card-grid flex items-center justify-between rounded-2xl border border-slate-200/90 px-4 py-3.5 dark:border-slate-700/80"
            >
              <div>
                <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  {item.label}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {averages.count}{" "}
                  {averages.count === 1 ? "review" : "reviews"}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                <span className="font-mono text-xl font-extrabold text-slate-900 dark:text-white">
                  {item.value !== null ? item.value.toFixed(1) : "—"}
                </span>
                <span className="text-xs text-slate-400">/ 5</span>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
          {/* Interactive Review Form */}
          <form
            onSubmit={(e) => void handleSubmitReview(e)}
            className="nebula-card-grid flex flex-col justify-between rounded-2xl border border-slate-200/90 p-4 sm:p-6 dark:border-slate-700/80"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Leave a Review
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Rate your experience testing NEXORA&apos;s dual-track
                pipeline.
              </p>

              <div className="mt-4 space-y-3">
                <StarRow
                  label="Overall Experience"
                  value={overallRating}
                  onChange={setOverallRating}
                />
                <StarRow
                  label="Extraction Accuracy"
                  value={accuracyRating}
                  onChange={setAccuracyRating}
                />
                <StarRow
                  label="UI / Usability"
                  value={usabilityRating}
                  onChange={setUsabilityRating}
                />
              </div>

              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Your name (optional)"
                maxLength={60}
                className="mt-4 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />

              <textarea
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Share what worked well or suggest an improvement..."
                maxLength={600}
                className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="mt-4">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                {submittedNotice ? (
                  <>
                    <Check className="h-4 w-4" />
                    Review Saved!
                  </>
                ) : submitting ? (
                  "Saving Review..."
                ) : (
                  "Submit Review"
                )}
              </button>
            </div>
          </form>

          {/* Recent Reviews Cards */}
          <div className="nebula-card-grid flex flex-col rounded-2xl border border-slate-200/90 p-4 sm:p-6 dark:border-slate-700/80">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <MessageSquareQuote className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Recent Reviews
              </h3>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {reviews.length} total
              </span>
            </div>

            {reviews.length === 0 ? (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-10 text-center dark:border-slate-700 dark:bg-slate-800/30">
                <Star className="h-7 w-7 text-slate-300 dark:text-slate-600" />
                <p className="mt-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  No reviews yet
                </p>
                <p className="mt-1 max-w-xs text-[11.5px] text-slate-500 dark:text-slate-400">
                  Submit the first evaluation on the left—it saves straight to
                  the local JSON database and updates Iro immediately.
                </p>
              </div>
            ) : (
              <div className="mt-4 max-h-80 space-y-3 overflow-y-auto pr-1">
                {reviews.slice(0, 8).map((rev) => (
                  <article
                    key={rev.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-700/80 dark:bg-slate-900/90"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {rev.author || "Anonymous Reviewer"}
                        </span>
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                          <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                          {rev.overall}.0
                        </span>
                      </div>
                      <span className="text-[10.5px] text-slate-400">
                        {formatReviewDate(rev.submittedAt)}
                      </span>
                    </div>

                    {rev.comment && (
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {rev.comment}
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      <span>Accuracy: {rev.accuracy}/5</span>
                      <span>UI/Usability: {rev.usability}/5</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

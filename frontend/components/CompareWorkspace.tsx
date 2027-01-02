"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  CheckCircle2,
  Clock,
  FileQuestion,
  FileText,
  Image as ImageIcon,
  Loader2,
  Target,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { CompareImageTab } from "./CompareImageTab";
import { CompareAudioTab } from "./CompareAudioTab";
import { ComparePdfTab } from "./ComparePdfTab";

function getTrackBadge(record: DbRecord) {
  if (record.category === "Audio") {
    return {
      label: "Audio (Speech-to-Text)",
      icon: AudioLines,
      badgeClass:
        "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-300",
    };
  }
  if (record.category === "Documents") {
    return {
      label: "Document (PDF / CSV)",
      icon: FileText,
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
    };
  }
  return {
    label: record.isDocumentOrReceipt
      ? "Image (Gemini OCR)"
      : "Image (Classification)",
    icon: ImageIcon,
    badgeClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300",
  };
}

export function CompareWorkspace() {
  const searchParams = useSearchParams();
  const recordId = searchParams.get("id");

  const [record, setRecord] = useState<DbRecord | null>(null);
  const [loading, setLoading] = useState(Boolean(recordId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      // If ?id=... is provided, load exact persisted record
      if (recordId) {
        setLoading(true);
        setError(null);
        try {
          const res = await fetch(
            `/api/records/${encodeURIComponent(recordId)}`,
            { cache: "no-store" }
          );
          if (!res.ok) {
            throw new Error("Record not found in the local database.");
          }
          const data = (await res.json()) as { record: DbRecord };
          if (active) setRecord(data.record);
        } catch (err) {
          if (active) {
            setRecord(null);
            setError(
              err instanceof Error ? err.message : "Could not load record."
            );
          }
        } finally {
          if (active) setLoading(false);
        }
        return;
      }

      // Otherwise load the most recent saved record if one exists
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/records", { cache: "no-store" });
        if (!res.ok) throw new Error("Could not load records.");
        const data = (await res.json()) as { records: DbRecord[] };
        if (active) {
          setRecord(
            Array.isArray(data.records) && data.records.length > 0
              ? data.records[0]
              : null
          );
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Could not load records."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [recordId]);

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-3 px-4 py-24 text-sm text-slate-600 dark:text-slate-300">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600 dark:text-blue-400" />
        <span>Loading saved comparison record...</span>
      </div>
    );
  }

  if (error || !record) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 items-center justify-center px-4 py-20">
        <div className="nebula-card-grid w-full rounded-2xl border border-slate-200/90 p-10 text-center dark:border-slate-700/80">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <FileQuestion className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {error ? "Record Not Found" : "No Processed Files Yet"}
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-300">
            {error ||
              "Upload a receipt image, document, or audio clip on the Uploading Workspace to view its real Before vs. After comparison here."}
          </p>
          <div className="mt-6">
            <Link
              href="/uploading"
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Go to Uploading Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const trackBadge = getTrackBadge(record);
  const TrackIcon = trackBadge.icon;

  const isPdfFailedRecord =
    record.category === "Failed" &&
    (record.contentType.toLowerCase().includes("pdf") ||
      record.fileName.toLowerCase().endsWith(".pdf"));

  return (
    <div className="mx-auto w-full max-w-6xl scroll-mt-[88px] space-y-8 px-4 pt-8 pb-12 sm:px-6 sm:pt-10 lg:px-8">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Link
              href="/uploading"
              className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Workspace
            </Link>
            <span>/</span>
            <span>Before vs. After Comparison</span>
          </div>
          <h1 className="truncate text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Before vs. After:{" "}
            <span className="font-semibold text-blue-700 dark:text-blue-400">
              {record.fileName}
            </span>
          </h1>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border px-3 py-1.5 text-xs font-semibold sm:self-auto ${trackBadge.badgeClass}`}
        >
          <TrackIcon className="h-3.5 w-3.5" />
          {trackBadge.label}
        </span>
      </div>

      {/* Render strictly the matching view */}
      {record.category === "Images" && <CompareImageTab record={record} />}
      {record.category === "Audio" && <CompareAudioTab record={record} />}
      {(record.category === "Documents" || isPdfFailedRecord) && (
        <ComparePdfTab
          record={record}
          onRecordUpdated={(updated) => setRecord(updated)}
        />
      )}
      {record.category === "Failed" && !isPdfFailedRecord && (
        <section className="nebula-card-grid rounded-2xl border border-rose-200 bg-rose-50/70 p-6 dark:border-rose-500/30 dark:bg-rose-950/20">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <h2 className="text-sm font-bold text-rose-800 dark:text-rose-200">
                Upload Blocked by Guardrails
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                {record.summary}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Real Summary & Accuracy Footer Strip */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2.5 lg:max-w-2xl">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Executive Summary &amp; Verification
            </h2>
            <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
              {record.summary}
            </p>
            {(() => {
              const visibleIssues = record.detectedIssues.filter(
                (i) => !/python audio\/pdf pipeline pending/i.test(i)
              );
              return visibleIssues.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {visibleIssues.map((issue) => (
                    <span
                      key={issue}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      {issue}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  No anomalies or quality issues detected.
                </p>
              );
            })()}
          </div>

          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center lg:flex-col lg:items-end">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white/90 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/70">
                <Clock className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                <div>
                  <p className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                    Time
                  </p>
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {record.processingTime > 0
                      ? `${record.processingTime}s`
                      : "—"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white/90 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/70">
                <Target className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                    Accuracy
                  </p>
                  <p className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                    {record.accuracy !== null ? `${record.accuracy}%` : "—"}
                  </p>
                </div>
              </div>
            </div>

            <Link
              href="/uploading"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Workspace
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  Database,
  FileAudio,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Play,
  X,
} from "lucide-react";

export type DatasetCategoryKey = "audio" | "pdfs" | "csv" | "images";

export interface DatasetEntry {
  id: string;
  category: DatasetCategoryKey;
  filename: string;
  label: string;
  tag: string;
  mimeType: string;
  url: string;
  sizeBytes: number;
  sizeLabel: string;
  note: string;
}

export interface DatasetManifest {
  version: string;
  totalCount: number;
  categories: Record<DatasetCategoryKey, DatasetEntry[]>;
}

const TAB_CONFIG: Array<{
  key: DatasetCategoryKey;
  label: string;
  icon: typeof FileAudio;
  activeClass: string;
}> = [
  {
    key: "audio",
    label: "Audio",
    icon: FileAudio,
    activeClass:
      "border-purple-500 bg-purple-100 text-purple-900 dark:border-purple-400 dark:bg-purple-500/25 dark:text-purple-100",
  },
  {
    key: "pdfs",
    label: "PDFs",
    icon: FileText,
    activeClass:
      "border-amber-500 bg-amber-100 text-amber-900 dark:border-amber-400 dark:bg-amber-500/25 dark:text-amber-100",
  },
  {
    key: "csv",
    label: "CSVs",
    icon: FileSpreadsheet,
    activeClass:
      "border-emerald-500 bg-emerald-100 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/25 dark:text-emerald-100",
  },
  {
    key: "images",
    label: "Images",
    icon: ImageIcon,
    activeClass:
      "border-blue-500 bg-blue-100 text-blue-900 dark:border-blue-400 dark:bg-blue-500/25 dark:text-blue-100",
  },
];

function tagBadgeClass(tag: string): string {
  const t = tag.toLowerCase();
  if (t.includes("clean") || t.includes("custom print")) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  if (
    t.includes("mismatch") ||
    t.includes("conflict") ||
    t.includes("duplicate")
  ) {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300";
  }
  if (
    t.includes("blur") ||
    t.includes("noisy") ||
    t.includes("low light") ||
    t.includes("shadow") ||
    t.includes("watermarked") ||
    t.includes("missing")
  ) {
    return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300";
  }
  return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300";
}

interface DatasetPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelectFile: (file: File, sourceLabel: string) => void;
}

export function DatasetPickerModal({
  open,
  onClose,
  onSelectFile,
}: DatasetPickerModalProps) {
  const [manifest, setManifest] = useState<DatasetManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DatasetCategoryKey>("pdfs");
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const loadingManifest = open && !manifest && !manifestError;

  useEffect(() => {
    if (!open || manifest) return;
    let active = true;

    fetch("/datasets/manifest.json", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<DatasetManifest>;
      })
      .then((data) => {
        if (active) {
          setManifest(data);
          setManifestError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setManifestError(
            err instanceof Error
              ? err.message
              : "Could not load dataset manifest."
          );
        }
      });

    return () => {
      active = false;
    };
  }, [open, manifest]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !fetchingId) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, fetchingId, onClose]);

  if (!open) return null;

  const entries: DatasetEntry[] = manifest?.categories?.[activeTab] ?? [];

  const handlePick = async (entry: DatasetEntry) => {
    setFetchingId(entry.id);
    setFetchError(null);
    try {
      const res = await fetch(entry.url);
      if (!res.ok) {
        throw new Error(`Failed to fetch ${entry.filename} (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const file = new File([blob], entry.filename, {
        type: entry.mimeType || blob.type || "application/octet-stream",
      });
      onClose();
      onSelectFile(file, "Test Dataset");
    } catch (err) {
      setFetchError(
        err instanceof Error ? err.message : "Could not load selected sample."
      );
    } finally {
      setFetchingId(null);
    }
  };

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !fetchingId) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dataset-picker-title"
    >
      <div className="modal-panel-in flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="dataset-picker-title"
                className="text-base font-bold tracking-tight text-slate-900 sm:text-lg dark:text-white"
              >
                Browse Test Dataset
                {manifest ? ` (${manifest.totalCount} Samples)` : ""}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any file to fetch the real asset and run it through the
                live upload &amp; verification pipeline.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(fetchingId)}
            aria-label="Close test dataset picker"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-3 sm:px-6 dark:border-slate-800 dark:bg-slate-900/60">
          {TAB_CONFIG.map((tab) => {
            const Icon = tab.icon;
            const count = manifest?.categories?.[tab.key]?.length ?? 10;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key);
                  setFetchError(null);
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? tab.activeClass
                    : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:bg-slate-700 dark:hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {tab.label}
                <span className="ml-0.5 rounded-full bg-black/5 px-1.5 py-0.5 text-[10px] font-bold dark:bg-white/10">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {fetchError && (
            <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-200">
              {fetchError}
            </div>
          )}

          {loadingManifest ? (
            <div className="flex flex-col items-center justify-center py-14 text-slate-500 dark:text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600 dark:text-blue-400" />
              <p className="mt-2.5 text-xs font-medium">
                Loading dataset manifest...
              </p>
            </div>
          ) : manifestError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
              Failed to load `/datasets/manifest.json`: {manifestError}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {entries.map((entry) => {
                const isBusy = fetchingId === entry.id;
                const Icon =
                  TAB_CONFIG.find((t) => t.key === entry.category)?.icon ??
                  FileText;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={Boolean(fetchingId)}
                    onClick={() => void handlePick(entry)}
                    className="group flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-blue-400 hover:bg-blue-50/40 hover:shadow-sm disabled:cursor-wait disabled:opacity-60 dark:border-slate-700/80 dark:bg-slate-800/60 dark:hover:border-cyan-400/60 dark:hover:bg-slate-800"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin text-blue-600 dark:text-cyan-400" />
                        ) : (
                          <Icon className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-slate-900 sm:text-[13px] dark:text-white">
                            {entry.label}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tagBadgeClass(entry.tag)}`}
                          >
                            {entry.tag}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                          {entry.filename} &middot; {entry.sizeLabel}
                        </p>
                        <p className="mt-1 line-clamp-1 text-[11px] text-slate-600 dark:text-slate-300">
                          {entry.note}
                        </p>
                      </div>
                    </div>

                    <span className="mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition-colors group-hover:border-blue-400 group-hover:bg-blue-600 group-hover:text-white dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:group-hover:border-cyan-400 dark:group-hover:bg-cyan-500 dark:group-hover:text-slate-950">
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-2.5 text-[11px] text-slate-500 sm:px-6 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
          <span>
            Served from <code className="font-mono">/datasets/manifest.json</code>
          </span>
          <span>Press Esc to close</span>
        </div>
      </div>
    </div>
  );
}

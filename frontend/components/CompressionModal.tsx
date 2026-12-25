"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Upload,
  X,
} from "lucide-react";
import type { OversizedFileInfo } from "@/lib/workspaceData";

interface CompressionModalProps {
  open: boolean;
  fileInfo: OversizedFileInfo | null;
  onClose: () => void;
  onReplaceFile: () => void;
  onUploadCompressed: (fileInfo: OversizedFileInfo) => void;
}

export function CompressionModal({
  open,
  fileInfo,
  onClose,
  onReplaceFile,
  onUploadCompressed,
}: CompressionModalProps) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!open || !fileInfo) return;

    const startTimer = window.setTimeout(() => setProgress(18), 60);
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          window.clearInterval(interval);
          return 100;
        }
        return Math.min(100, prev + 14);
      });
    }, 160);

    return () => {
      window.clearTimeout(startTimer);
      window.clearInterval(interval);
      setProgress(0);
    };
  }, [open, fileInfo]);

  if (!open || !fileInfo) return null;

  const overByMB = Math.max(0.1, fileInfo.sizeMB - 25).toFixed(1);
  const isComplete = progress >= 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compression-modal-title"
    >
      <div className="nebula-auth-card w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 px-6 py-5 dark:border-slate-800">
          <div>
            <h2
              id="compression-modal-title"
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />
              File Exceeds 25 MB Limit
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Your selected file is larger than 25 MB. Use the integrated online
              compressor below to reduce its size and continue uploading
              directly inside ScanAndSpeak.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close compression modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Side-by-Side Comparison */}
        <div className="grid grid-cols-1 gap-4 px-6 py-6 sm:grid-cols-2">
          {/* 1. Original File (>25 MB) */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700/80 dark:bg-slate-800/40">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                1. Original File (&gt;25 MB)
              </p>
              <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                Original Selected File
              </p>

              <div className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200/90 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900/70">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {fileInfo.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    File Type: {fileInfo.fileType} &bull; {fileInfo.sizeMB} MB
                  </p>
                  <span className="mt-2 inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                    <AlertTriangle className="h-3 w-3" />+{overByMB} MB Over
                    Limit
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onReplaceFile}
              className="mt-5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Replace File
            </button>
          </div>

          {/* 2. Compressed File (<25 MB) */}
          <div className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-500/30 dark:bg-emerald-950/25">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">
                2. Compressed File (&lt;25 MB)
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Compressed via Online API
                </p>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  Connected
                </span>
              </div>

              <div className="mt-3 rounded-xl border border-emerald-200/90 bg-white/90 p-3.5 dark:border-emerald-500/25 dark:bg-slate-900/70">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {fileInfo.compressedName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                      Compressed Size:{" "}
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {fileInfo.compressedSizeMB} MB
                      </span>{" "}
                      (-{fileInfo.reductionPercent}%)
                    </p>
                    {isComplete && (
                      <span className="mt-2 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Ready to Upload (&lt;25 MB)
                      </span>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-3.5">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-100 dark:bg-emerald-950/60">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {isComplete
                      ? "100% Compression Complete"
                      : `Compressing... ${progress}%`}
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={!isComplete}
              onClick={() => onUploadCompressed(fileInfo)}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Upload className="h-4 w-4" />
              Upload Compressed File
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/70 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Integrated with Compression API &bull; Works for JPG, PNG, PDF, WAV,
            MP3
          </p>
        </div>
      </div>
    </div>
  );
}

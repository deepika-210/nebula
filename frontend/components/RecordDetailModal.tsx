"use client";

import { useState } from "react";
import { Check, Copy, X } from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";

interface RecordDetailModalProps {
  record: DbRecord | null;
  onClose: () => void;
}

export function RecordDetailModal({ record, onClose }: RecordDetailModalProps) {
  const [copied, setCopied] = useState(false);

  if (!record) return null;

  const jsonString = JSON.stringify(record.extractedJson, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="nebula-auth-card w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wider text-blue-600 uppercase dark:text-blue-400">
              Structured JSON Payload
            </p>
            <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">
              {record.fileName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close JSON modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {record.pipelineType} &bull; {record.availability}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy JSON
                </>
              )}
            </button>
          </div>
          <pre className="max-h-96 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
            {jsonString}
          </pre>
        </div>
      </div>
    </div>
  );
}

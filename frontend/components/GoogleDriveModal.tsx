"use client";

import {
  FileAudio,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Plus,
  X,
} from "lucide-react";
import {
  GOOGLE_DRIVE_SAMPLES,
  type DriveSampleFile,
} from "@/lib/workspaceData";

interface GoogleDriveModalProps {
  onClose: () => void;
  onSelectFile: (file: DriveSampleFile) => void;
}

function getFileIcon(sample: DriveSampleFile) {
  if (sample.category === "Images") {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400">
        <ImageIcon className="h-5 w-5" />
      </div>
    );
  }
  if (sample.category === "Audio") {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-400">
        <FileAudio className="h-5 w-5" />
      </div>
    );
  }
  if (sample.name.endsWith(".csv")) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
        <FileSpreadsheet className="h-5 w-5" />
      </div>
    );
  }
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
      <FileText className="h-5 w-5" />
    </div>
  );
}

export function GoogleDriveModal({
  onClose,
  onSelectFile,
}: GoogleDriveModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-modal-title"
    >
      <div className="nebula-auth-card w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="drive-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Google Drive Picker
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select any sample cloud file to import and process immediately
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Drive picker"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* File list */}
        <div className="focus-group divide-y divide-slate-200/70 p-3 dark:divide-slate-800">
          {GOOGLE_DRIVE_SAMPLES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                onSelectFile(sample);
                onClose();
              }}
              className="group flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-blue-50/70 dark:hover:bg-slate-800/70"
            >
              <div className="flex min-w-0 items-center gap-3">
                {getFileIcon(sample)}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                    {sample.name}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                    {sample.folder} &bull; {sample.sizeLabel} &bull; Modified{" "}
                    {sample.modified}
                  </p>
                </div>
              </div>

              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-blue-600 shadow-xs transition-colors group-hover:border-blue-300 group-hover:bg-blue-600 group-hover:text-white dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400">
                <Plus className="h-3.5 w-3.5" />
                Import
              </span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200/80 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Mock cloud picker &bull; Ready for live Google Drive API scope
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

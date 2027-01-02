"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  FileCode2,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import type {
  DynamicTemplate,
  TemplatesApiResponse,
} from "@/lib/defaultTemplates";

interface TemplatesModalProps {
  open: boolean;
  onClose: () => void;
  data: TemplatesApiResponse | null;
}

export function TemplatesModal({ open, onClose, data }: TemplatesModalProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const templates: DynamicTemplate[] = data?.templates ?? [];
  const activeCount = templates.filter(
    (t) => t.status?.toUpperCase() === "ACTIVE"
  ).length;
  const draftCount = templates.filter(
    (t) => t.status?.toUpperCase() === "DRAFT"
  ).length;
  const ollama = data?.ollama;

  const copyCommand = async (templateId: string) => {
    const cmd = `python approve.py ${templateId}`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(templateId);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === templateId ? null : prev));
      }, 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <div
      className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-xs sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="templates-modal-title"
    >
      <div className="modal-panel-in flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-300">
              <FileCode2 className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="templates-modal-title"
                className="text-base font-bold tracking-tight text-white sm:text-lg"
              >
                Dynamic Templates ({activeCount} Active, {draftCount} Draft)
              </h2>
              <p className="text-xs text-slate-400">
                Source:{" "}
                <code className="font-mono text-slate-300">
                  {data?.source ?? "templates/store.json"}
                </code>{" "}
                &middot; Deduplicated by layout signature
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                ollama?.active_engine === "ollama" || ollama?.running
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : ollama?.active_engine === "gemini"
                    ? "border-blue-500/40 bg-blue-500/15 text-blue-300"
                    : "border-amber-500/40 bg-amber-500/15 text-amber-300"
              }`}
            >
              <Cpu className="h-3 w-3" />
              {ollama?.active_engine === "ollama" || ollama?.running
                ? "Ollama: Ready"
                : ollama?.active_engine === "gemini"
                  ? "Gemini Fallback: Ready"
                  : "Ollama: Offline"}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close templates modal"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-200">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
            <p>
              Keep <strong>1 document layout hidden</strong> during development
              and validate each approved template on{" "}
              <strong>at least 5 unseen labelled documents</strong>.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {templates.map((tpl) => {
              const isActive = tpl.status?.toUpperCase() === "ACTIVE";
              const rules = Object.entries(tpl.field_rules ?? {});
              const isCopied = copiedId === tpl.template_id;
              return (
                <div
                  key={tpl.template_id}
                  className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/90 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-bold text-white sm:text-[13px]">
                        {tpl.template_id}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-slate-400">
                        From: {tpl.created_from} &middot; Sig:{" "}
                        <code className="font-mono text-slate-300">
                          {tpl.layout_signature}
                        </code>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          isActive
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {isActive && <CheckCircle2 className="h-3 w-3" />}
                        {tpl.status}
                      </span>
                      <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                        ↳ Reused &times;{tpl.reused_count}
                      </span>
                      {tpl.created_by && (
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            tpl.created_by === "ollama"
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : tpl.created_by === "gemini"
                                ? "border-blue-500/40 bg-blue-500/15 text-blue-300"
                                : "border-slate-700 bg-slate-800 text-slate-300"
                          }`}
                        >
                          by {tpl.created_by}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Verification summary */}
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      {rules.length} labels verified
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-medium text-cyan-300">
                      Types checked (string / number / date)
                    </span>
                  </div>

                  {/* Field mappings */}
                  <div className="mt-3 overflow-x-auto rounded-lg border border-slate-800">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-800/80 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        <tr>
                          <th className="px-2.5 py-1.5">Canonical</th>
                          <th className="px-2.5 py-1.5">Source Label</th>
                          <th className="px-2.5 py-1.5">Type</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {rules.map(([field, rule]) => (
                          <tr key={field}>
                            <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-100">
                              {field}
                            </td>
                            <td className="px-2.5 py-1.5 text-slate-300">
                              {rule.source_label}
                            </td>
                            <td className="px-2.5 py-1.5">
                              <span className="rounded bg-blue-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-300">
                                {rule.type}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* CLI Approve Command */}
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-black/50 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-slate-200">
                      <Terminal className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                      <span className="truncate">
                        python approve.py {tpl.template_id}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyCommand(tpl.template_id)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-[10.5px] font-semibold text-slate-200 transition-colors hover:border-cyan-400 hover:text-white"
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/60 px-5 py-3 text-xs text-slate-400 sm:px-6">
          <span>
            {ollama?.active_engine === "ollama" || ollama?.running
              ? "Local Ollama online — new layouts can draft automatically."
              : ollama?.active_engine === "gemini"
                ? `Ollama offline — Gemini fallback ready (${ollama.gemini_model ?? "gemini-3.8-flash"}).`
                : "Ollama offline — ACTIVE templates continue matching cleanly."}
          </span>
          <Link
            href="/templates"
            onClick={onClose}
            className="inline-flex items-center gap-1 font-semibold text-cyan-400 hover:text-cyan-300"
          >
            Open Full View
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}

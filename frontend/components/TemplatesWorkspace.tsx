"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  FileCode2,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";

interface TemplateRule {
  source_label: string;
  type: "string" | "number" | "date";
}

interface TemplateEntry {
  template_id: string;
  status: "DRAFT" | "ACTIVE";
  headings: string[];
  labels: string[];
  field_rules: Record<string, TemplateRule>;
  layout_signature: string;
  created_from: string;
  created_by?: string;
  reused_count: number;
  created_at: string;
  approved_at?: string;
}

interface TemplatesApiResponse {
  templates: TemplateEntry[];
  source: string;
  summary: {
    total: number;
    active: number;
    draft: number;
    totalReuses: number;
  };
  ollama: {
    running: boolean;
    active_engine?: "ollama" | "gemini" | "offline";
    gemini_configured?: boolean;
    gemini_model?: string;
    url: string;
    models: string[];
    message: string;
  };
}

export function TemplatesWorkspace() {
  const [data, setData] = useState<TemplatesApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadTemplates = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/templates", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as TemplatesApiResponse;
      setData(body);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load template store."
      );
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/templates", { cache: "no-store" })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<TemplatesApiResponse>;
      })
      .then((body) => {
        if (active) {
          setData(body);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load template store."
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const templates = data?.templates ?? [];
  const summary = data?.summary ?? {
    total: 0,
    active: 0,
    draft: 0,
    totalReuses: 0,
  };
  const ollama = data?.ollama;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/uploading"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-cyan-400 dark:hover:text-cyan-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Uploading
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            Dynamic Templates &amp; Ollama Status
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Standalone Week 3 Task 4 preview reading{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
              {data?.source ?? "templates/store.json"}
            </code>{" "}
            — match with <code className="font-mono text-xs">difflib</code>,
            deduplicate drafts, and approve via{" "}
            <code className="font-mono text-xs">approve.py</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTemplates()}
          disabled={refreshing}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-blue-400 hover:bg-blue-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-cyan-400/50 dark:hover:bg-slate-700"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          Refresh Store
        </button>
      </div>

      {/* Draft LLM Engine Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-xs sm:text-sm ${
          ollama?.active_engine === "ollama" || ollama?.running
            ? "border-emerald-200 bg-emerald-50/90 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
            : ollama?.active_engine === "gemini"
              ? "border-blue-200 bg-blue-50/90 text-blue-900 dark:border-blue-500/35 dark:bg-blue-500/10 dark:text-blue-200"
              : "border-amber-200 bg-amber-50/90 text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Cpu className="h-4 w-4 shrink-0" />
          <span className="font-semibold">
            Draft LLM Engine:{" "}
            {!data
              ? "Checking..."
              : ollama?.active_engine === "ollama" || ollama?.running
                ? "Ollama: Ready"
                : ollama?.active_engine === "gemini"
                  ? "Gemini Fallback: Ready"
                  : "Ollama: Offline"}
          </span>
          {ollama && (
            <span className="text-xs opacity-85">— {ollama.message}</span>
          )}
        </div>
        {ollama?.running && ollama.models.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {ollama.models.map((m) => (
              <span
                key={m}
                className="rounded-md border border-emerald-300 bg-white/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-slate-900/60 dark:text-emerald-200"
              >
                {m}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="focus-blur-group grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 dark:border-slate-700/80">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
            Total Templates
          </p>
          <p className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white">
            {data ? summary.total : "…"}
          </p>
        </div>
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 dark:border-slate-700/80">
          <p className="text-[11px] font-semibold tracking-wide text-emerald-600 uppercase dark:text-emerald-400">
            ACTIVE
          </p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {data ? summary.active : "…"}
          </p>
        </div>
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 dark:border-slate-700/80">
          <p className="text-[11px] font-semibold tracking-wide text-amber-600 uppercase dark:text-amber-400">
            DRAFT
          </p>
          <p className="mt-1 text-2xl font-extrabold text-amber-600 dark:text-amber-400">
            {data ? summary.draft : "…"}
          </p>
        </div>
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-4 py-3.5 dark:border-slate-700/80">
          <p className="text-[11px] font-semibold tracking-wide text-blue-600 uppercase dark:text-blue-400">
            Total Reuses
          </p>
          <p className="mt-1 text-2xl font-extrabold text-blue-600 dark:text-blue-400">
            {data ? summary.totalReuses : "…"}
          </p>
        </div>
      </div>

      {/* Validation Policy Reminder */}
      <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/75 px-4 py-3 text-xs text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        <p>
          <strong>Validation Reminder:</strong> Keep{" "}
          <strong>1 document layout hidden</strong> during development and
          validate each approved template on{" "}
          <strong>at least 5 unseen labelled documents</strong> before relying
          on it in production.
        </p>
      </div>

      {/* Content */}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Failed to load templates: {error}
        </div>
      )}

      {!data && !error ? (
        <div className="nebula-card-grid flex flex-col items-center justify-center rounded-2xl border border-slate-200/90 py-14 dark:border-slate-700/80">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600 dark:text-cyan-400" />
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Loading dynamic templates...
          </p>
        </div>
      ) : templates.length === 0 ? (
        <div className="nebula-card-grid rounded-2xl border border-slate-200/90 px-6 py-12 text-center dark:border-slate-700/80">
          <Layers className="mx-auto h-7 w-7 text-slate-400" />
          <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
            No templates found in store
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Run <code className="font-mono">python templates.py --list</code>{" "}
            locally or process documents against Ollama to generate drafts.
          </p>
        </div>
      ) : (
        <div className="focus-blur-group grid grid-cols-1 gap-5 lg:grid-cols-2">
          {templates.map((tpl) => {
            const isActive = tpl.status?.toUpperCase() === "ACTIVE";
            const rules = Object.entries(tpl.field_rules ?? {});
            return (
              <div
                key={tpl.template_id}
                className="nebula-card-grid flex flex-col rounded-2xl border border-slate-200/90 p-5 dark:border-slate-700/80"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileCode2 className="h-4 w-4 shrink-0 text-blue-600 dark:text-cyan-400" />
                      <h2 className="truncate font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {tpl.template_id}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Source: {tpl.created_from} &middot; Sig:{" "}
                      <code className="font-mono">{tpl.layout_signature}</code>
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        isActive
                          ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
                      }`}
                    >
                      {isActive && <CheckCircle2 className="h-3 w-3" />}
                      {tpl.status}
                    </span>
                    <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      Reused &times;{tpl.reused_count}
                    </span>
                    {tpl.created_by && (
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          tpl.created_by === "ollama"
                            ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                            : tpl.created_by === "gemini"
                              ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300"
                              : "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        by {tpl.created_by}
                      </span>
                    )}
                  </div>
                </div>

                {/* Headings */}
                {tpl.headings?.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                      Headings
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {tpl.headings.map((h) => (
                        <span
                          key={h}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
                        >
                          {h}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Field Rules Table */}
                <div className="mt-3.5 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10.5px] font-semibold tracking-wide text-slate-500 uppercase dark:bg-slate-800/70 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Canonical Field</th>
                        <th className="px-3 py-2">Source Label</th>
                        <th className="px-3 py-2">Type</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {rules.map(([field, rule]) => (
                        <tr key={field}>
                          <td className="px-3 py-1.5 font-mono font-semibold text-slate-800 dark:text-slate-100">
                            {field}
                          </td>
                          <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">
                            {rule.source_label}
                          </td>
                          <td className="px-3 py-1.5">
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                              {rule.type}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {!isActive && (
                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-100 dark:border-slate-700">
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                    <span className="truncate">
                      python approve.py {tpl.template_id}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

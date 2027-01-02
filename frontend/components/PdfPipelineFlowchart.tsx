"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Eye,
  FileCheck2,
  ShieldCheck,
  SkipForward,
  Sparkles,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { isScannedOrBlurryPdf } from "@/lib/pdfPageRenderer";
import {
  getIssueResolutionStatus,
  type PdfLineItem,
  type PdfNormalizedSummary,
  type PdfPageMeta,
  type PdfRawLine,
  type PdfStructuredField,
  type PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";

type StageState = "passed" | "flagged" | "failed" | "skipped";

interface PipelineStage {
  id: string;
  step: number;
  title: string;
  subtitle: string;
  state: StageState;
  badges: string[];
  checks: string[];
  icon: typeof ShieldCheck;
}

function getStageColors(state: StageState, isSelected: boolean) {
  switch (state) {
    case "failed":
      return {
        border: isSelected
          ? "border-rose-500 ring-2 ring-rose-500/30"
          : "border-rose-300 dark:border-rose-500/50",
        bg: "bg-rose-50/90 dark:bg-rose-950/35",
        badge:
          "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-200",
        dot: "bg-rose-500",
        label: "Failed",
      };
    case "flagged":
      return {
        border: isSelected
          ? "border-amber-500 ring-2 ring-amber-500/30"
          : "border-amber-300 dark:border-amber-500/45",
        bg: "bg-amber-50/85 dark:bg-amber-950/30",
        badge:
          "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200",
        dot: "bg-amber-500",
        label: "Flagged",
      };
    case "skipped":
      return {
        border: isSelected
          ? "border-slate-400 ring-2 ring-slate-400/30"
          : "border-slate-200 dark:border-slate-700/80",
        bg: "bg-slate-100/70 opacity-75 dark:bg-slate-900/50",
        badge:
          "border-slate-300 bg-slate-200/80 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400",
        dot: "bg-slate-400",
        label: "Skipped",
      };
    default:
      return {
        border: isSelected
          ? "border-emerald-500 ring-2 ring-emerald-500/30"
          : "border-emerald-200/90 dark:border-emerald-500/35",
        bg: "bg-emerald-50/70 dark:bg-emerald-950/25",
        badge:
          "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200",
        dot: "bg-emerald-500",
        label: "Passed",
      };
  }
}

function getConnectorColor(fromIndex: number, nextStage: PipelineStage): {
  color: string;
  skipped: boolean;
} {
  if (nextStage.state === "skipped") {
    return { color: "#475569", skipped: true };
  }
  switch (fromIndex) {
    case 0:
      return { color: "#f59e0b", skipped: false }; // Stage 1 -> 2: Amber / Orange
    case 1:
      return { color: "#10b981", skipped: false }; // Stage 2 -> 3: Emerald / Teal
    case 2:
      return { color: "#3b82f6", skipped: false }; // Stage 3 -> 4: Blue
    case 3:
    default:
      // Stage 4 -> 5: Emerald if Stage 5 passed (0 issues/warnings), else Red / Coral
      return {
        color: nextStage.state === "passed" ? "#10b981" : "#f43f5e",
        skipped: false,
      };
  }
}

function StageConnector({
  fromIndex,
  nextStage,
}: {
  fromIndex: number;
  nextStage: PipelineStage;
}) {
  const { color, skipped } = getConnectorColor(fromIndex, nextStage);
  const svgFilter = skipped ? "none" : `drop-shadow(0 0 6px ${color})`;

  const svgArrow = (className?: string) => (
    <svg
      width="44"
      height="64"
      viewBox="0 0 44 64"
      fill="none"
      overflow="visible"
      aria-hidden="true"
      className={className}
      style={{ filter: svgFilter }}
    >
      <path
        d="M 3 22 C 19 22, 20 42, 38 42"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M 31 35 L 39 42 L 31 49"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );

  return (
    <>
      <div className="hidden shrink-0 items-center justify-center lg:flex">
        {svgArrow()}
      </div>
      <div className="flex items-center justify-center py-0.5 lg:hidden">
        {svgArrow("rotate-90")}
      </div>
    </>
  );
}

export function PdfPipelineFlowchart({ record }: { record: DbRecord }) {
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);

  const stages = useMemo<PipelineStage[]>(() => {
    const extracted = (record.extractedJson ?? {}) as Record<string, unknown>;
    const rawLines = Array.isArray(extracted.raw_lines)
      ? (extracted.raw_lines as PdfRawLine[])
      : [];
    const fields = Array.isArray(extracted.structured_fields)
      ? (extracted.structured_fields as PdfStructuredField[])
      : [];
    const items = Array.isArray(extracted.line_items)
      ? (extracted.line_items as PdfLineItem[])
      : [];
    const pageMeta = Array.isArray(extracted.page_metadata)
      ? (extracted.page_metadata as PdfPageMeta[])
      : [];
    const issues = Array.isArray(extracted.issues)
      ? (extracted.issues as PdfVerificationIssue[])
      : [];
    const normalizedSummary = (extracted.normalized_summary ??
      null) as PdfNormalizedSummary | null;

    const fileStatus =
      typeof extracted.file_status === "string" ? extracted.file_status : "ok";
    const fileError =
      typeof extracted.file_error === "string" && extracted.file_error.trim()
        ? extracted.file_error.trim()
        : null;
    const pageCount =
      typeof extracted.page_count === "number" && extracted.page_count > 0
        ? extracted.page_count
        : Math.max(
            0,
            ...rawLines.map((l) => l.page),
            ...pageMeta.map((p) => p.page)
          );
    const hasCompression =
      Boolean(record.compressedNote) ||
      typeof extracted.original_size_mb === "number";

    const issueTypes = new Set(issues.map((i) => i.type));
    const hasFileFailure =
      fileStatus !== "ok" || issueTypes.has("file_error");

    const hasMathMismatch = issueTypes.has("math_mismatch");
    const hasMissingFields = issueTypes.has("missing_field");
    const hasDuplicates = issueTypes.has("duplicate_item");
    const hasCrossPageConflict = issueTypes.has("cross_page_conflict");
    const hasAmountWordsMismatch = issueTypes.has("amount_words_mismatch");
    const hasDateIssues =
      issueTypes.has("date_conflict") ||
      issueTypes.has("invalid_date") ||
      issueTypes.has("ambiguous_date");
    const hasUnreadable = issueTypes.has("unreadable_line");
    const hasLowConfidence = issueTypes.has("low_confidence");
    const isScannedPdf = isScannedOrBlurryPdf(record);

    const hasMergedPages =
      pageCount > 1 ||
      items.some(
        (it) =>
          Array.isArray(it.merged_from_pages) &&
          it.merged_from_pages.length > 1
      );
    const hasLandscape = pageMeta.some((p) => p.orientation === "landscape");
    const hasBlankOrSep = pageMeta.some(
      (p) => p.type === "blank" || p.type === "separator"
    );
    const hasNonDocPages = pageMeta.some(
      (p) => p.type === "terms_and_conditions" || p.type === "non_document"
    );
    const hasAmountInWords = Boolean(normalizedSummary?.amount_in_words);
    const hasCurrency = Boolean(normalizedSummary?.currency || record.currency);
    const hasDateFields = fields.some((f) =>
      /\b(date|due|expiry|valid|check[\s-]?in|check[\s-]?out)\b/i.test(f.label)
    );

    const autoCount = issues.filter(
      (i) => getIssueResolutionStatus(i) === "Auto-Corrected"
    ).length;
    const manualCount = issues.length - autoCount;

    // --- Stage 1: Ingestion & Pre-processing ---
    const stage1Badges: string[] = [];
    const stage1Checks: string[] = [];

    if (hasFileFailure) {
      if (fileStatus === "empty") {
        stage1Badges.push("0-byte file rejected");
      } else if (fileStatus === "invalid_magic_bytes") {
        stage1Badges.push("Magic-byte (%PDF-) mismatch");
      } else if (fileStatus === "encrypted") {
        stage1Badges.push("Encrypted PDF blocked");
      } else {
        stage1Badges.push("Corrupted PDF structure");
      }
      if (hasCompression) stage1Badges.push("Compression metadata logged");
      stage1Checks.push(
        fileError ||
          `File failed Stage 1 guardrail (${fileStatus.replaceAll("_", " ")}).`
      );
      stage1Checks.push(
        "Downstream extraction and verification stages skipped to prevent crashes."
      );
    } else {
      stage1Badges.push("Magic-byte (%PDF-) verified");
      stage1Badges.push("Encryption & EOF check passed");
      if (pageCount > 0) stage1Badges.push(`${pageCount} page(s) indexed`);
      if (hasCompression) stage1Badges.push("Compression metadata preserved");

      stage1Checks.push("Verified non-empty payload and %PDF- signature.");
      stage1Checks.push(
        "Confirmed no /Encrypt password lock and valid xref / %%EOF structure."
      );
      if (hasCompression) {
        stage1Checks.push(
          record.compressedNote ||
            "Retained original vs. compressed size reduction metadata."
        );
      }
    }

    // --- Stage 2: Layout & Vision Analysis ---
    const stage2Badges: string[] = [];
    const stage2Checks: string[] = [];
    if (!hasFileFailure) {
      stage2Badges.push("Visual-first multimodal OCR");
      if (isScannedPdf) {
        stage2Badges.push("Visual/OCR Restoration");
        stage2Badges.push("Canvas/OpenCV Enhancement");
      }
      if (hasMergedPages) stage2Badges.push("Multi-page merging");
      if (hasLandscape) stage2Badges.push("Landscape page handling");
      if (hasBlankOrSep) stage2Badges.push("Blank / separator tagging");
      if (hasNonDocPages) stage2Badges.push("T&C / non-doc tagging");
      if (hasUnreadable || hasLowConfidence || (record.accuracy ?? 100) < 85) {
        stage2Badges.push("Visual watermark / noise bypass");
      }

      stage2Checks.push(
        `Read ${rawLines.length} line(s) across ${Math.max(1, pageCount)} page(s) visually first to avoid 0/O, 1/l/I, and 5/S confusions.`
      );
      if (isScannedPdf) {
        stage2Checks.push(
          "Detected scanned/blurry PDF — applied non-destructive Visual/OCR Restoration (denoise, CLAHE contrast boost, unsharp sharpening, and deskew when paper edges are visible)."
        );
      }
      if (hasMergedPages) {
        stage2Checks.push(
          "Merged multi-page tables and wrapped rows without duplicating repeated headers."
        );
      }
      if (hasLandscape) {
        stage2Checks.push("Detected and extracted mixed landscape page layouts.");
      }
      if (hasBlankOrSep) {
        stage2Checks.push(
          "Tagged blank/separator pages in page_metadata without interrupting extraction."
        );
      }
      if (hasNonDocPages) {
        stage2Checks.push(
          "Isolated Terms & Conditions / non-document pages from transactional fields."
        );
      }
      if (hasUnreadable) {
        stage2Checks.push(
          "Pinpointed garbled, stamped-over, or illegible lines for manual inspection."
        );
      }
    }

    // --- Stage 3: Normalization & Parsing ---
    const stage3Badges: string[] = [];
    const stage3Checks: string[] = [];
    if (!hasFileFailure) {
      if (hasCurrency || items.length > 0 || normalizedSummary?.grand_total !== null) {
        stage3Badges.push("US/EU/currency normalization");
      }
      if (hasDateFields || hasDateIssues) {
        stage3Badges.push("Calendar date parsing");
      }
      if (hasAmountInWords) stage3Badges.push("Amount-in-words parser");
      stage3Badges.push(`${fields.length} field(s) bound`);
      if (items.length > 0) stage3Badges.push(`${items.length} item(s) parsed`);

      stage3Checks.push(
        "Normalized US (1,250.50), EU (1.250,50), Indian, currency symbols, and negative/CR formats."
      );
      if (hasDateFields || hasDateIssues) {
        stage3Checks.push(
          "Validated calendar bounds (leap years, days-in-month) across YYYY-MM-DD / DD/MM / MM/DD formats."
        );
      }
      if (hasAmountInWords) {
        stage3Checks.push(
          `Parsed written amount "${normalizedSummary?.amount_in_words}" (${normalizedSummary?.amount_in_words_numeric ?? "unparsed"}).`
        );
      }
      stage3Checks.push(
        `Preserved page, line_number, source_text, and confidence for ${fields.length} field(s) and ${items.length} line item(s).`
      );
    }

    // --- Stage 4: Rule Verification ---
    const stage4Badges: string[] = [];
    const stage4Checks: string[] = [];
    if (!hasFileFailure) {
      if (hasMathMismatch || items.length > 0 || normalizedSummary?.grand_total !== null) {
        stage4Badges.push("Sum(items) validation");
      }
      if (items.some((i) => i.unit_price !== null && i.unit_price !== undefined)) {
        stage4Badges.push("Qty × Unit Price check");
      }
      if (hasMissingFields) {
        stage4Badges.push("Strict null / anti-hallucination guard");
      }
      if (hasDuplicates) stage4Badges.push("Duplicate item detector");
      if (hasCrossPageConflict) stage4Badges.push("Cross-page conflict guard");
      if (hasAmountWordsMismatch || hasAmountInWords) {
        stage4Badges.push("Numeric vs. words check");
      }
      if (hasDateIssues || hasDateFields) stage4Badges.push("Date logic checks");
      if (hasLowConfidence) stage4Badges.push("Low-confidence flag (<75%)");

      if (stage4Badges.length === 0) {
        stage4Badges.push("Deterministic Week 2 rules");
      }

      if (issues.length === 0) {
        stage4Checks.push(
          "All executed math, date, duplicate, and anti-hallucination checks passed with 0 errors."
        );
      } else {
        const grouped = new Map<string, number>();
        for (const iss of issues) {
          grouped.set(iss.type, (grouped.get(iss.type) ?? 0) + 1);
        }
        grouped.forEach((count, type) => {
          stage4Checks.push(
            `Detected ${count} ${type.replaceAll("_", " ")} issue${count === 1 ? "" : "s"}.`
          );
        });
      }
    }

    // --- Stage 5: Auto-Correction & Flagging ---
    const stage5Badges: string[] = [];
    const stage5Checks: string[] = [];
    if (!hasFileFailure) {
      if (autoCount > 0) stage5Badges.push(`Math auto-correction (${autoCount})`);
      if (manualCount > 0) stage5Badges.push(`Manual review flags (${manualCount})`);
      if (issues.length === 0) stage5Badges.push("Verified / clean output");
      stage5Badges.push("Audit trail generated");
      stage5Badges.push("Corrected PDF ready");

      if (autoCount > 0) {
        stage5Checks.push(
          `Prepared ${autoCount} deterministic arithmetic correction${autoCount === 1 ? "" : "s"} for display and PDF export.`
        );
      }
      if (manualCount > 0) {
        stage5Checks.push(
          `Flagged ${manualCount} unresolved item${manualCount === 1 ? "" : "s"} as Needs Manual Review without inventing values.`
        );
      }
      if (issues.length === 0) {
        stage5Checks.push("Document marked PASSED and ready for clean export.");
      }
    }

    return [
      {
        id: "ingest",
        step: 1,
        title: "Ingestion & Pre-processing",
        subtitle: hasFileFailure ? "Guardrail triggered" : "File verified",
        state: hasFileFailure ? "failed" : "passed",
        badges: stage1Badges,
        checks: stage1Checks,
        icon: ShieldCheck,
      },
      {
        id: "vision",
        step: 2,
        title: "Layout & Vision Analysis",
        subtitle: hasFileFailure
          ? "Skipped"
          : hasUnreadable
            ? "Disturbances flagged"
            : `${Math.max(1, pageCount)}p scanned`,
        state: hasFileFailure
          ? "skipped"
          : hasUnreadable || hasLowConfidence
            ? "flagged"
            : "passed",
        badges: hasFileFailure ? ["Skipped"] : stage2Badges,
        checks: hasFileFailure
          ? ["Skipped because Stage 1 file validation failed."]
          : stage2Checks,
        icon: Eye,
      },
      {
        id: "normalize",
        step: 3,
        title: "Normalization & Parsing",
        subtitle: hasFileFailure
          ? "Skipped"
          : `${fields.length} fields · ${items.length} items`,
        state: hasFileFailure ? "skipped" : "passed",
        badges: hasFileFailure ? ["Skipped"] : stage3Badges,
        checks: hasFileFailure
          ? ["Skipped because Stage 1 file validation failed."]
          : stage3Checks,
        icon: Cpu,
      },
      {
        id: "verify",
        step: 4,
        title: "Rule Verification",
        subtitle: hasFileFailure
          ? "Skipped"
          : issues.length === 0
            ? "All checks passed"
            : `${issues.length} issue${issues.length === 1 ? "" : "s"} found`,
        state: hasFileFailure
          ? "skipped"
          : issues.length === 0
            ? "passed"
            : "flagged",
        badges: hasFileFailure ? ["Skipped"] : stage4Badges,
        checks: hasFileFailure
          ? ["Skipped because Stage 1 file validation failed."]
          : stage4Checks,
        icon: FileCheck2,
      },
      {
        id: "correct",
        step: 5,
        title: "Auto-Correction & Flagging",
        subtitle: hasFileFailure
          ? "Skipped"
          : issues.length === 0
            ? "Verified"
            : `${autoCount} fixed · ${manualCount} review`,
        state: hasFileFailure
          ? "skipped"
          : manualCount > 0
            ? "flagged"
            : "passed",
        badges: hasFileFailure ? ["Skipped"] : stage5Badges,
        checks: hasFileFailure
          ? ["Skipped because Stage 1 file validation failed."]
          : stage5Checks,
        icon: Sparkles,
      },
    ];
  }, [record]);

  const activeStage = stages.find((s) => s.id === expandedStageId) ?? null;

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold tracking-tight text-purple-600 md:text-2xl dark:text-purple-400">
        DOCUMENT PROCESSING PIPELINE &amp; VERIFICATION TECHNIQUES
      </h2>

      <div className="nebula-card-grid rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
        {/* 5-Stage Glowing S-Curved Arrow Flowchart */}
        <div className="pb-2">
          <div className="flex flex-col items-stretch gap-1 lg:flex-row lg:items-stretch lg:gap-0">
            {stages.map((stage, idx) => {
              const Icon = stage.icon;
              const isSelected = expandedStageId === stage.id;
              const colors = getStageColors(stage.state, isSelected);
              const StatusIcon =
                stage.state === "failed"
                  ? AlertCircle
                  : stage.state === "flagged"
                    ? AlertTriangle
                    : stage.state === "skipped"
                      ? SkipForward
                      : CheckCircle2;

              return (
                <div
                  key={stage.id}
                  className="flex flex-1 flex-col items-stretch lg:flex-row lg:items-center"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedStageId((prev) =>
                        prev === stage.id ? null : stage.id
                      )
                    }
                    aria-expanded={isSelected}
                    className={`flex h-full w-full cursor-pointer flex-col justify-between rounded-xl border p-4 text-left transition-all hover:shadow-sm ${colors.border} ${colors.bg}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/90 text-slate-700 shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${colors.badge}`}
                        >
                          <StatusIcon className="h-2.5 w-2.5" />
                          {colors.label}
                        </span>
                      </div>

                      <p className="mt-3 text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                        Stage {stage.step}
                      </p>
                      <h3 className="mt-0.5 text-sm font-bold leading-snug text-slate-900 dark:text-white">
                        {stage.title}
                      </h3>
                      <p className="mt-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {stage.subtitle}
                      </p>

                      <div className="mt-3 flex flex-wrap gap-1">
                        {stage.badges.slice(0, 3).map((b) => (
                          <span
                            key={b}
                            className="rounded-md border border-slate-200/80 bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900/75 dark:text-slate-200"
                          >
                            {b}
                          </span>
                        ))}
                        {stage.badges.length > 3 && (
                          <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            +{stage.badges.length - 3}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2 text-[10.5px] font-semibold text-slate-500 dark:border-slate-700/70 dark:text-slate-400">
                      <span>{isSelected ? "Hide details" : "Inspect checks"}</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          isSelected ? "rotate-180" : ""
                        }`}
                      />
                    </div>
                  </button>

                  {idx < stages.length - 1 && (
                    <StageConnector
                      fromIndex={idx}
                      nextStage={stages[idx + 1]}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Expanded Stage Checks Panel */}
        {activeStage && (
          <div className="mt-4 rounded-xl border border-purple-200/80 bg-purple-50/50 p-4 dark:border-purple-500/30 dark:bg-purple-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                Stage {activeStage.step}: {activeStage.title}
              </p>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${
                  getStageColors(activeStage.state, false).badge
                }`}
              >
                {getStageColors(activeStage.state, false).label}
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {activeStage.badges.map((badge) => (
                <span
                  key={badge}
                  className="rounded-full border border-purple-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:border-purple-500/30 dark:bg-slate-900 dark:text-purple-300"
                >
                  {badge}
                </span>
              ))}
            </div>

            <ul className="mt-3 space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
              {activeStage.checks.map((check) => (
                <li key={check} className="flex items-start gap-2">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      getStageColors(activeStage.state, false).dot
                    }`}
                  />
                  <span>{check}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

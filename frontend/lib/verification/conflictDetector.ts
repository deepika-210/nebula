import { parseNormalizedNumber } from "@/lib/verification/normalizers";

export interface ConflictEvidenceItem {
  source_label: string;
  source_text: string;
  page: number;
  line_number?: number;
}

export interface DetectedConflict {
  field: string;
  type: "cross_pass" | "cross_source" | "cross_page" | "words_vs_number";
  value_a: string;
  value_b: string;
  explanation: string;
  evidence: {
    source_text: string;
    page: number;
    sources: [ConflictEvidenceItem, ConflictEvidenceItem];
  };
}

export interface ExtractionSnapshot {
  sourceLabel: string;
  page?: number;
  fields: Record<
    string,
    {
      value: string | number | null | undefined;
      page?: number;
      line_number?: number;
      source_text?: string;
    }
  >;
}

export interface RepeatedLabelEntry {
  label: string;
  value: string | null;
  page: number;
  line_number?: number;
  source_text?: string;
}

function normalizeComparable(field: string, raw: string | number): string {
  const str = String(raw).trim();
  if (/amount|total|subtotal|tax|fee|price|cost|paid|change|balance/i.test(field)) {
    const parsed = parseNormalizedNumber(str).value;
    if (parsed !== null) {
      return `num:${parsed.toFixed(2)}`;
    }
  }
  return str.toLowerCase().replace(/\s+/g, " ").replace(/[^a-z0-9.:/@-]/g, "");
}

function canonicalFieldGroup(label: string): string {
  const norm = label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^(grand total|total amount|total payable|total due|total fees?|total sales|net total|total)$/.test(norm)) {
    return "total";
  }
  if (/^(sub ?total|subtotal|taxable amount)$/.test(norm)) {
    return "subtotal";
  }
  if (/^(bill no|invoice no|invoice id|receipt no|order id|ref no|id|document id)$/.test(norm)) {
    return "id";
  }
  if (/^(merchant|vendor|store|issuer|venue|institution)$/.test(norm)) {
    return "venue";
  }
  return norm;
}

/**
 * Independent Week 2 cross-pass & cross-source conflict detector.
 * Compares two or more extraction snapshots (e.g., pass 1 vs pass 2, OCR vs STT,
 * or repeated summary fields across pages) while preserving both values,
 * generating a human-readable explanation, and attaching source_text + page evidence.
 */
export function detectConflicts(params: {
  snapshots?: ExtractionSnapshot[];
  repeatedEntries?: RepeatedLabelEntry[];
  amountInWords?: {
    text: string;
    numeric: number;
    printedTotal: number;
    page?: number;
    line_number?: number;
    source_text?: string;
  } | null;
}): DetectedConflict[] {
  const conflicts: DetectedConflict[] = [];
  const seenKeys = new Set<string>();

  const pushConflict = (c: DetectedConflict) => {
    const key = `${canonicalFieldGroup(c.field)}|${c.value_a}|${c.value_b}`;
    const revKey = `${canonicalFieldGroup(c.field)}|${c.value_b}|${c.value_a}`;
    if (seenKeys.has(key) || seenKeys.has(revKey)) return;
    seenKeys.add(key);
    conflicts.push(c);
  };

  // 1. Cross-pass / cross-source comparison across snapshots
  const snapshots = params.snapshots ?? [];
  for (let i = 0; i < snapshots.length; i += 1) {
    for (let j = i + 1; j < snapshots.length; j += 1) {
      const snapA = snapshots[i];
      const snapB = snapshots[j];
      const isCrossSource = snapA.sourceLabel !== snapB.sourceLabel;

      const groupedA = new Map<
        string,
        { label: string; value: string; page: number; line_number?: number; source_text: string }
      >();
      for (const [label, entry] of Object.entries(snapA.fields)) {
        if (entry.value === null || entry.value === undefined) continue;
        const valStr = String(entry.value).trim();
        if (!valStr) continue;
        groupedA.set(canonicalFieldGroup(label), {
          label,
          value: valStr,
          page: entry.page ?? snapA.page ?? 1,
          line_number: entry.line_number,
          source_text: entry.source_text?.trim() || `${label}: ${valStr}`,
        });
      }

      for (const [labelB, entryB] of Object.entries(snapB.fields)) {
        if (entryB.value === null || entryB.value === undefined) continue;
        const valB = String(entryB.value).trim();
        if (!valB) continue;

        const group = canonicalFieldGroup(labelB);
        const matchA = groupedA.get(group);
        if (!matchA) continue;

        const cmpA = normalizeComparable(group, matchA.value);
        const cmpB = normalizeComparable(group, valB);
        if (cmpA !== cmpB) {
          const pageB = entryB.page ?? snapB.page ?? 1;
          const srcTextB = entryB.source_text?.trim() || `${labelB}: ${valB}`;
          pushConflict({
            field: matchA.label,
            type: isCrossSource ? "cross_source" : "cross_pass",
            value_a: matchA.value,
            value_b: valB,
            explanation: `${snapA.sourceLabel} reported "${matchA.value}" for ${matchA.label}, whereas ${snapB.sourceLabel} reported "${valB}".`,
            evidence: {
              source_text: `${matchA.source_text}  <-->  ${srcTextB}`,
              page: matchA.page,
              sources: [
                {
                  source_label: snapA.sourceLabel,
                  source_text: matchA.source_text,
                  page: matchA.page,
                  line_number: matchA.line_number,
                },
                {
                  source_label: snapB.sourceLabel,
                  source_text: srcTextB,
                  page: pageB,
                  line_number: entryB.line_number,
                },
              ],
            },
          });
        }
      }
    }
  }

  // 2. Intra-document / cross-page conflicts on repeated critical labels
  const repeated = params.repeatedEntries ?? [];
  const criticalGroups = new Set(["total", "subtotal", "id", "venue"]);
  const seenByGroup = new Map<string, RepeatedLabelEntry>();

  for (const entry of repeated) {
    if (!entry.value || !entry.value.trim()) continue;
    const group = canonicalFieldGroup(entry.label);
    if (!criticalGroups.has(group)) continue;

    const prev = seenByGroup.get(group);
    if (!prev) {
      seenByGroup.set(group, entry);
      continue;
    }

    const cmpA = normalizeComparable(group, prev.value!);
    const cmpB = normalizeComparable(group, entry.value);
    if (cmpA !== cmpB) {
      const srcA = prev.source_text?.trim() || `${prev.label}: ${prev.value}`;
      const srcB = entry.source_text?.trim() || `${entry.label}: ${entry.value}`;
      pushConflict({
        field: entry.label,
        type: "cross_page",
        value_a: prev.value!.trim(),
        value_b: entry.value.trim(),
        explanation: `Conflicting values for "${entry.label}": Page ${prev.page} reports "${prev.value!.trim()}" while Page ${entry.page} reports "${entry.value.trim()}".`,
        evidence: {
          source_text: `${srcA}  <-->  ${srcB}`,
          page: entry.page,
          sources: [
            {
              source_label: `Page ${prev.page}`,
              source_text: srcA,
              page: prev.page,
              line_number: prev.line_number,
            },
            {
              source_label: `Page ${entry.page}`,
              source_text: srcB,
              page: entry.page,
              line_number: entry.line_number,
            },
          ],
        },
      });
    }
  }

  // 3. Numeric Total vs. Amount-in-Words disagreement
  const aiw = params.amountInWords;
  if (aiw && Math.abs(aiw.numeric - aiw.printedTotal) > 0.05) {
    const srcText = aiw.source_text?.trim() || aiw.text;
    pushConflict({
      field: "Total vs Amount in Words",
      type: "words_vs_number",
      value_a: String(aiw.printedTotal),
      value_b: `${aiw.text} (${aiw.numeric})`,
      explanation: `Printed numeric total (${aiw.printedTotal}) disagrees with amount written in words ("${aiw.text}" = ${aiw.numeric}).`,
      evidence: {
        source_text: srcText,
        page: aiw.page ?? 1,
        sources: [
          {
            source_label: "Printed Numeric Total",
            source_text: `Total: ${aiw.printedTotal}`,
            page: aiw.page ?? 1,
            line_number: aiw.line_number,
          },
          {
            source_label: "Amount in Words",
            source_text: srcText,
            page: aiw.page ?? 1,
            line_number: aiw.line_number,
          },
        ],
      },
    });
  }

  return conflicts;
}

import { parseAndValidateDate, parseNormalizedNumber } from "@/lib/verification/normalizers";

export interface ConfidenceSignals {
  /** Raw OCR/STT model confidence in [0, 1] (or [0, 100] automatically normalized). */
  modelConfidence: number;
  /** Fraction [0, 1] of extracted key fields passing deterministic regex/format checks. */
  formatRegexScore: number;
  /** Input clarity quality score in [0, 1] (penalizes blur, noise, echo, garbled lines). */
  inputQualityScore: number;
  /** Multi-pass / cross-source agreement score in [0, 1] (1.0 when 0 conflicts). */
  multiPassAgreement: number;
}

export interface ConfidenceBreakdown {
  /** Final weighted confidence in [0, 1]. Strictly separate from validation.status. */
  score: number;
  /** Integer percentage 0-100 rounded from score. */
  score_pct: number;
  formula: string;
  weights: {
    model_confidence: number;
    format_regex_match: number;
    input_quality: number;
    multi_pass_agreement: number;
  };
  signals: ConfidenceSignals;
}

const WEIGHTS = {
  model_confidence: 0.4,
  format_regex_match: 0.25,
  input_quality: 0.2,
  multi_pass_agreement: 0.15,
} as const;

export const CONFIDENCE_FORMULA =
  "0.40 * model_confidence + 0.25 * format_regex_match + 0.20 * input_quality + 0.15 * multi_pass_agreement";

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

/**
 * Evaluates regex/format validity across key-value fields (dates, amounts,
 * emails, phones, IDs, non-empty strings) without checking logical business rules.
 */
export function evaluateFormatRegexScore(
  fields: Record<string, string | number | null | undefined>
): number {
  const entries = Object.entries(fields).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ""
  );
  if (entries.length === 0) return 0;

  let passed = 0;
  for (const [key, val] of entries) {
    const str = String(val).trim();
    const k = key.toLowerCase();

    if (/date|due|expiry/.test(k)) {
      if (parseAndValidateDate(str).valid) passed += 1;
    } else if (/amount|total|subtotal|tax|fee|price|paid|change|balance/.test(k)) {
      if (parseNormalizedNumber(str).value !== null) passed += 1;
    } else if (/email/.test(k)) {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) passed += 1;
    } else if (/phone|mobile|tel/.test(k)) {
      if (/[0-9]{7,}/.test(str.replace(/[\s\-()+]/g, ""))) passed += 1;
    } else {
      // Standard non-empty text token (not solely replacement/garbage chars)
      if (!/\uFFFD|\?{3,}/.test(str) && str.length >= 1) passed += 1;
    }
  }

  return clamp01(passed / entries.length);
}

/**
 * Computes measurable input quality score in [0, 1] from noise/blur/unreadable signals.
 */
export function evaluateInputQualityScore(params: {
  unreadableCount?: number;
  lowConfidenceCount?: number;
  totalUnits?: number;
  issueTexts?: string[];
  isEmpty?: boolean;
}): number {
  if (params.isEmpty) return 0;
  const total = Math.max(1, params.totalUnits ?? 1);
  const unreadablePenalty = Math.min(
    0.6,
    ((params.unreadableCount ?? 0) / total) * 0.8
  );
  const lowConfPenalty = Math.min(
    0.35,
    ((params.lowConfidenceCount ?? 0) / total) * 0.5
  );

  let textNoisePenalty = 0;
  for (const msg of params.issueTexts ?? []) {
    if (/\b(blur|blurry|noisy|noise|echo|clipping|distort|watermark|stamp|shadow|garbled|corrupt|unreadable)\b/i.test(msg)) {
      textNoisePenalty += 0.08;
    }
  }
  textNoisePenalty = Math.min(0.4, textNoisePenalty);

  return clamp01(1 - unreadablePenalty - lowConfPenalty - textNoisePenalty);
}

/**
 * Computes multi-pass / cross-source agreement score in [0, 1] from conflict count.
 */
export function evaluateAgreementScore(conflictCount: number): number {
  if (conflictCount <= 0) return 1;
  return clamp01(1 - conflictCount * 0.25);
}

/**
 * Computes the documented Week 2 confidence score:
 *   confidence = 0.40 * model_confidence
 *              + 0.25 * format_regex_match
 *              + 0.20 * input_quality
 *              + 0.15 * multi_pass_agreement
 *
 * Strictly separate from validation status (`PASSED` / `FAILED`): a clear receipt
 * with high OCR confidence can still fail deterministic math or date validation.
 */
export function computeConfidence(params: {
  modelConfidenceRaw: number;
  fields: Record<string, string | number | null | undefined>;
  unreadableCount?: number;
  lowConfidenceCount?: number;
  totalUnits?: number;
  issueTexts?: string[];
  conflictCount?: number;
  isEmpty?: boolean;
}): ConfidenceBreakdown {
  const normalizedModel =
    params.modelConfidenceRaw > 1
      ? clamp01(params.modelConfidenceRaw / 100)
      : clamp01(params.modelConfidenceRaw);

  const formatRegexScore = evaluateFormatRegexScore(params.fields);
  const inputQualityScore = evaluateInputQualityScore({
    unreadableCount: params.unreadableCount,
    lowConfidenceCount: params.lowConfidenceCount,
    totalUnits: params.totalUnits,
    issueTexts: params.issueTexts,
    isEmpty: params.isEmpty,
  });
  const multiPassAgreement = evaluateAgreementScore(params.conflictCount ?? 0);

  const rawScore =
    WEIGHTS.model_confidence * normalizedModel +
    WEIGHTS.format_regex_match * formatRegexScore +
    WEIGHTS.input_quality * inputQualityScore +
    WEIGHTS.multi_pass_agreement * multiPassAgreement;

  const score = Number(clamp01(rawScore).toFixed(3));
  const scorePct = Math.round(score * 100);

  return {
    score,
    score_pct: scorePct,
    formula: CONFIDENCE_FORMULA,
    weights: { ...WEIGHTS },
    signals: {
      modelConfidence: Number(normalizedModel.toFixed(3)),
      formatRegexScore: Number(formatRegexScore.toFixed(3)),
      inputQualityScore: Number(inputQualityScore.toFixed(3)),
      multiPassAgreement: Number(multiPassAgreement.toFixed(3)),
    },
  };
}

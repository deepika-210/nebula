import { NextResponse } from "next/server";
import { callGeminiWithRetryAndFallback } from "@/lib/geminiClient";
import { updateRecordById } from "@/lib/db";
import type { AnalyzedLineItem } from "@/lib/recordTypes";
import {
  detectPdfBufferIssues,
  parseNormalizedNumber,
  type PdfFileStatus,
} from "@/lib/verification/normalizers";
import {
  verifyPdfExtraction,
  type PdfLineItem,
  type PdfPageClassification,
  type PdfPageMeta,
  type PdfRawLine,
  type PdfStructuredField,
  type PdfVerificationIssue,
} from "@/lib/verification/pdfVerifier";
import { validateDocument } from "@/lib/verification/validator";
import { detectConflicts } from "@/lib/verification/conflictDetector";
import { computeConfidence } from "@/lib/verification/confidence";

const PDF_MODEL = "gemini-3.5-flash-lite";

function stripDataUrlPrefix(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64Data: match[2] };
  }
  return { mimeType: "application/pdf", base64Data: dataUrl };
}

function parseJsonResponse(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(unfenced) as Record<string, unknown>;
  } catch {
    // Attempt extracting the outermost JSON object if extra prose slipped through
    const firstBrace = unfenced.indexOf("{");
    const lastBrace = unfenced.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(
        unfenced.slice(firstBrace, lastBrace + 1)
      ) as Record<string, unknown>;
    }
    throw new Error("Model returned malformed JSON that could not be parsed.");
  }
}

function toNullableString(val: unknown): string | null {
  if (typeof val === "string") {
    const t = val.trim();
    if (!t || /^(null|undefined)$/i.test(t)) return null;
    return t;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return String(val);
  }
  return null;
}

function toNullableNumber(val: unknown): number | null {
  return parseNormalizedNumber(val).value;
}

function normalizePageClass(val: unknown): PdfPageClassification {
  const s = typeof val === "string" ? val.toLowerCase().trim() : "";
  if (s === "blank" || s === "empty") return "blank";
  if (s === "separator" || s === "divider" || s === "cover") return "separator";
  if (
    s === "terms_and_conditions" ||
    s === "terms" ||
    s === "t&c" ||
    s === "legal"
  ) {
    return "terms_and_conditions";
  }
  if (s === "non_document" || s === "ad" || s === "irrelevant") {
    return "non_document";
  }
  return "document";
}

function buildPdfExtractionPrompt(fileName: string): string {
  return `You are a forensic multimodal PDF extraction & document auditing engine. Inspect EVERY page of the uploaded PDF (${fileName}) VISUALLY first (do not rely solely on embedded OCR text layers, which may be garbled or missing).

Return ONLY a single valid JSON object (no markdown fences, no commentary) matching this exact schema:

{
  "page_count": number,
  "doc_type": string | null,
  "page_metadata": [
    {
      "page": number,
      "type": "document" | "blank" | "separator" | "terms_and_conditions" | "non_document",
      "orientation": "portrait" | "landscape",
      "notes": string | null
    }
  ],
  "raw_lines": [
    { "page": number, "line_number": number, "text": string }
  ],
  "structured_fields": [
    {
      "label": string,
      "value": string | null,
      "line_number": number,
      "page": number,
      "confidence": number,
      "source_text": string,
      "missing_reason": string | null
    }
  ],
  "line_items": [
    {
      "item": string,
      "qty": number,
      "unit_price": number | null,
      "amount": number,
      "raw_amount": string | null,
      "confidence": number,
      "line_number": number,
      "page": number,
      "merged_from_pages": number[],
      "source_text": string
    }
  ],
  "unreadable_lines": [
    { "page": number, "line_number": number, "text": string, "reason": string }
  ],
  "amount_in_words": string | null,
  "merchant": string | null,
  "date": string | null,
  "billNo": string | null,
  "currency": string | null,
  "subtotal": number | null,
  "tax": number | null,
  "discount": number | null,
  "total": number | null,
  "summary": string,
  "accuracy": number
}

VISUAL & LAYOUT VARIANCE RULES:
1. SCANNED, ROTATED & DEGRADED PAGES: Mentally upright pages rotated 90°/180°/270°, tilted, skewed, low-DPI, shadowed, stamped, watermarked, or handwritten. Read through faint watermarks/stamps accurately when text underneath is visible.
2. HYBRID PDFs & GARBLED OCR LAYERS: When a PDF mixes native digital pages with pasted photo scans or broken OCR text, read pixels visually first so look-alike characters (0 vs O, 1 vs l vs I, 5 vs S, 8 vs B, 6 vs G) are NOT confused.
3. MULTI-PAGE & COMPLEX TABLES:
   - Merge line-item tables split across multiple pages into one continuous "line_items" array without duplicating repeated column headers or page-carry-forward subtotals.
   - If a wrapped row spans pages, merge its description and record "merged_from_pages": [startPage, endPage].
   - Handle borderless tables, merged cells, multi-column headers, wrapped multi-line descriptions, and mixed portrait/landscape pages.
4. PAGE CLASSIFICATION: Classify every page in "page_metadata": mark empty pages as "blank", divider/cover sheets as "separator", boilerplate legal/policy pages as "terms_and_conditions", unrelated pages as "non_document", and primary transactional/form pages as "document". Do NOT break extraction because of blank or T&C pages.
5. STRICT ANTI-HALLUCINATION RULE:
   - If ANY field label is blank, torn, cropped, stamped over, or unreadable (e.g., "Roll Number: ", "Signature: ____", obscured invoice number), include it in "structured_fields" with "value": null and explain why in "missing_reason".
   - NEVER guess, extrapolate, or invent missing values, prices, quantities, or dates.
6. EXACT LINE ATTRIBUTION & VERBATIM NUMBERS:
   - "raw_lines": Transcribe EVERY visible line in reading order per page, restarting line_number at 1 per page. Preserve exact wording, punctuation, blank labels, garbled tokens, dates, and numbers verbatim.
   - Copy printed numeric values EXACTLY as printed (including wrong totals/math errors) so our deterministic Week 2 verifier catches mismatches! Keep "raw_amount" verbatim (e.g. "1.250,50", "(500.00)", "500.00 CR", "₹1,25,000.00").
   - Extract "unit_price" separately whenever printed alongside "qty" and line total ("amount").
   - Capture "amount_in_words" verbatim if printed (e.g. "Ten Thousand Only").
   - Include honest integer "confidence" (0-100) for every field and line item. Use < 75 whenever faint, handwritten, stamped-over, or ambiguous.
7. "unreadable_lines": List every line containing garbled glyphs, overlapping stamps, blur, cut-off text, or illegible handwriting with a brief reason.
8. "accuracy": Honest integer 0-100 reflecting overall legibility.`;
}

async function buildStructuredFileFailureResponse(params: {
  fileName: string;
  fileStatus: PdfFileStatus;
  message: string;
  httpStatus: number;
  startedAt: number;
  recordId: string | null;
}) {
  const { fileName, fileStatus, message, httpStatus, startedAt, recordId } = params;
  const processingTime = Number(((Date.now() - startedAt) / 1000).toFixed(2));
  const issue: PdfVerificationIssue = {
    type: "file_error",
    field: fileName,
    expected: "Valid, readable, unencrypted PDF document",
    found: fileStatus.replaceAll("_", " "),
    message,
    page: 1,
    line_number: 1,
    source_text: fileName,
    resolution_status: "Needs Manual Review",
  };

  const analysis = {
    raw_text: "",
    raw_lines: [] as PdfRawLine[],
    structured_fields: [] as PdfStructuredField[],
    line_items: [] as PdfLineItem[],
    page_metadata: [] as PdfPageMeta[],
    normalized_summary: {
      currency: null,
      subtotal: null,
      tax: null,
      discount: null,
      grand_total: null,
      amount_paid: null,
      change_or_balance: null,
      amount_in_words: null,
      amount_in_words_numeric: null,
    },
    doc_type: null,
    merchant: null,
    date: null,
    billNo: null,
    currency: null,
    subtotal: null,
    tax: null,
    total: null,
    summary: message,
    accuracy: 0,
    page_count: 0,
    file_status: fileStatus,
    file_error: message,
    validation_status: "FAILED" as const,
    issues: [issue],
  };

  const extractedJson: Record<string, unknown> = {
    source: "PDF File Guardrail Check",
    status: "error",
    errorMessage: message,
    file_status: fileStatus,
    file_error: message,
    page_count: 0,
    page_metadata: [],
    normalized_summary: analysis.normalized_summary,
    raw_text: "",
    raw_lines: [],
    structured_fields: [],
    line_items: [],
    validation_status: "FAILED",
    issues: [issue],
    summary: message,
    accuracy: 0,
  };

  let updatedRecord = null;
  if (recordId) {
    updatedRecord = await updateRecordById(recordId, {
      pipelineType: "PDF File Guardrail",
      detectedType: "document",
      isDocumentOrReceipt: false,
      detectedIssues: [`[file_error] ${message}`],
      summary: message,
      qualityNotes: `File validation failed: ${fileStatus}.`,
      accuracy: 0,
      processingTime,
      status: "Failed",
      availability: `FAILED (${fileStatus})`,
      extractedJson,
    });
  }

  return NextResponse.json(
    {
      error: message,
      analysis,
      processingTime,
      model: null,
      record: updatedRecord,
    },
    { status: httpStatus }
  );
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured. Add it to frontend/.env.local and Vercel environment variables.",
      },
      { status: 500 }
    );
  }

  let pdfBuffer: Buffer;
  let base64Data = "";
  let fileName = "document.pdf";
  let recordId: string | null = null;

  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      const rid = formData.get("recordId");
      if (typeof rid === "string" && rid.trim()) recordId = rid.trim();

      if (!(file instanceof File)) {
        return buildStructuredFileFailureResponse({
          fileName: "unknown.pdf",
          fileStatus: "empty",
          message: "No PDF file was provided in the upload request.",
          httpStatus: 400,
          startedAt,
          recordId,
        });
      }
      fileName = file.name || "document.pdf";
      pdfBuffer = Buffer.from(await file.arrayBuffer());
      base64Data = pdfBuffer.toString("base64");
    } else {
      const body = (await request.json()) as {
        pdfDataUrl?: string;
        fileName?: string;
        recordId?: string;
      };
      if (!body.pdfDataUrl || typeof body.pdfDataUrl !== "string") {
        return buildStructuredFileFailureResponse({
          fileName: body.fileName || "unknown.pdf",
          fileStatus: "empty",
          message: "pdfDataUrl or multipart PDF file is required.",
          httpStatus: 400,
          startedAt,
          recordId: body.recordId?.trim() || null,
        });
      }
      fileName = body.fileName || "document.pdf";
      if (typeof body.recordId === "string" && body.recordId.trim()) {
        recordId = body.recordId.trim();
      }
      base64Data = stripDataUrlPrefix(body.pdfDataUrl).base64Data;
      pdfBuffer = Buffer.from(base64Data, "base64");
    }
  } catch (err) {
    return buildStructuredFileFailureResponse({
      fileName,
      fileStatus: "corrupted",
      message:
        err instanceof Error
          ? `Failed to read uploaded PDF payload: ${err.message}`
          : "Invalid PDF upload payload.",
      httpStatus: 400,
      startedAt,
      recordId,
    });
  }

  // --- 1. FILE-LEVEL SAFETY & EDGE-CASE GUARDS (Before calling Gemini) ---
  const fileCheck = detectPdfBufferIssues(pdfBuffer, fileName);
  if (!fileCheck.valid) {
    return buildStructuredFileFailureResponse({
      fileName,
      fileStatus: fileCheck.status,
      message:
        fileCheck.message ||
        `Uploaded file "${fileName}" failed PDF integrity validation (${fileCheck.status}).`,
      httpStatus:
        fileCheck.status === "empty" ||
        fileCheck.status === "invalid_magic_bytes"
          ? 400
          : 422,
      startedAt,
      recordId,
    });
  }

  try {
    const geminiCall = await callGeminiWithRetryAndFallback({
      apiKey,
      primaryModel: PDF_MODEL,
      body: {
        contents: [
          {
            role: "user",
            parts: [
              { text: buildPdfExtractionPrompt(fileName) },
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
        },
      },
    });

    const geminiResponse = geminiCall.response;
    const modelUsed = geminiCall.modelUsed;

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      console.error("Gemini PDF API error:", geminiResponse.status, errorText);
      let googleMessage = errorText;
      try {
        const parsedError = JSON.parse(errorText) as {
          error?: { message?: string; status?: string };
        };
        if (parsedError.error?.message) {
          googleMessage = parsedError.error.status
            ? `${parsedError.error.status}: ${parsedError.error.message}`
            : parsedError.error.message;
        }
      } catch {
        // Keep raw error text
      }

      // Map password-protected / corrupted PDF errors from Gemini to clean structured FAILED payloads
      if (/password|encrypt|protected/i.test(googleMessage)) {
        return buildStructuredFileFailureResponse({
          fileName,
          fileStatus: "encrypted",
          message: `Password-protected / encrypted PDF rejected by extraction engine: ${googleMessage}`,
          httpStatus: 422,
          startedAt,
          recordId,
        });
      }
      if (/corrupt|malformed|no pages|invalid.*pdf|unable to process/i.test(googleMessage)) {
        return buildStructuredFileFailureResponse({
          fileName,
          fileStatus: "corrupted",
          message: `Corrupted or unreadable PDF rejected by extraction engine: ${googleMessage}`,
          httpStatus: 422,
          startedAt,
          recordId,
        });
      }

      return NextResponse.json(
        { error: `Gemini PDF API (${geminiResponse.status}): ${googleMessage}` },
        {
          status:
            geminiResponse.status >= 400 && geminiResponse.status < 600
              ? geminiResponse.status
              : 502,
        }
      );
    }

    const geminiJson = (await geminiResponse.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawResponseText =
      geminiJson.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("") ?? "";

    if (!rawResponseText.trim()) {
      return buildStructuredFileFailureResponse({
        fileName,
        fileStatus: "corrupted",
        message:
          "No readable text found — Gemini returned an empty response for this PDF.",
        httpStatus: 422,
        startedAt,
        recordId,
      });
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = parseJsonResponse(rawResponseText);
    } catch (parseErr) {
      return buildStructuredFileFailureResponse({
        fileName,
        fileStatus: "corrupted",
        message:
          parseErr instanceof Error
            ? `Failed to parse extracted PDF structure: ${parseErr.message}`
            : "Extraction output was malformed JSON.",
        httpStatus: 422,
        startedAt,
        recordId,
      });
    }

    const rawLines: PdfRawLine[] = Array.isArray(parsed.raw_lines)
      ? parsed.raw_lines
          .map((entry, idx) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const text = typeof obj.text === "string" ? obj.text : "";
            return {
              page: Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1)),
              line_number: Math.max(
                1,
                Math.round(toNullableNumber(obj.line_number) ?? idx + 1)
              ),
              text,
            };
          })
          .filter((l) => l.text.length > 0)
      : [];

    const structuredFields: PdfStructuredField[] = Array.isArray(
      parsed.structured_fields
    )
      ? parsed.structured_fields
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const label = toNullableString(obj.label);
            if (!label) return null;
            return {
              label,
              value: toNullableString(obj.value),
              line_number: Math.max(
                1,
                Math.round(toNullableNumber(obj.line_number) ?? 1)
              ),
              page: Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1)),
              confidence: Math.max(
                0,
                Math.min(100, Math.round(toNullableNumber(obj.confidence) ?? 0))
              ),
              source_text:
                typeof obj.source_text === "string"
                  ? obj.source_text.trim()
                  : undefined,
              missing_reason: toNullableString(obj.missing_reason),
            };
          })
          .filter((f): f is NonNullable<typeof f> => f !== null)
      : [];

    const lineItems: PdfLineItem[] = Array.isArray(parsed.line_items)
      ? parsed.line_items
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const item = toNullableString(obj.item);
            if (!item) return null;
            const rawAmountStr =
              toNullableString(obj.raw_amount) ??
              (typeof obj.amount === "string" ? obj.amount.trim() : null);
            const normalizedAmt = parseNormalizedNumber(
              obj.amount ?? rawAmountStr
            ).value;
            const normalizedUnit =
              obj.unit_price !== undefined && obj.unit_price !== null
                ? parseNormalizedNumber(obj.unit_price).value
                : null;
            const mergedFrom = Array.isArray(obj.merged_from_pages)
              ? obj.merged_from_pages
                  .map((p) => Math.round(Number(p)))
                  .filter((p) => Number.isFinite(p) && p >= 1)
              : undefined;

            return {
              item,
              qty: toNullableNumber(obj.qty) ?? 1,
              unit_price: normalizedUnit,
              amount: normalizedAmt ?? 0,
              raw_amount: rawAmountStr,
              confidence: Math.max(
                0,
                Math.min(100, Math.round(toNullableNumber(obj.confidence) ?? 0))
              ),
              line_number: Math.max(
                1,
                Math.round(toNullableNumber(obj.line_number) ?? 1)
              ),
              page: Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1)),
              merged_from_pages:
                mergedFrom && mergedFrom.length > 0 ? mergedFrom : undefined,
              source_text:
                typeof obj.source_text === "string"
                  ? obj.source_text.trim()
                  : undefined,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

    const pageMetadata: PdfPageMeta[] = Array.isArray(parsed.page_metadata)
      ? parsed.page_metadata
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const page = Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1));
            const orientation: "portrait" | "landscape" =
              obj.orientation === "landscape" ? "landscape" : "portrait";
            return {
              page,
              type: normalizePageClass(obj.type),
              orientation,
              notes: toNullableString(obj.notes) ?? undefined,
            };
          })
          .sort((a, b) => a.page - b.page)
      : [];

    const unreadableLines = Array.isArray(parsed.unreadable_lines)
      ? parsed.unreadable_lines
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const text = typeof obj.text === "string" ? obj.text : "";
            if (!text.trim()) return null;
            return {
              page: Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1)),
              line_number: Math.max(
                1,
                Math.round(toNullableNumber(obj.line_number) ?? 1)
              ),
              text: text.trim(),
              reason: toNullableString(obj.reason) ?? undefined,
            };
          })
          .filter((u): u is NonNullable<typeof u> => u !== null)
      : [];

    const pageCount = Math.max(
      1,
      Math.round(
        toNullableNumber(parsed.page_count) ??
          Math.max(
            rawLines.length > 0 ? Math.max(...rawLines.map((l) => l.page)) : 1,
            pageMetadata.length > 0
              ? Math.max(...pageMetadata.map((p) => p.page))
              : 1
          )
      )
    );

    const noContent =
      rawLines.length === 0 &&
      structuredFields.length === 0 &&
      lineItems.length === 0;

    const analysis = verifyPdfExtraction({
      raw_lines: rawLines,
      structured_fields: structuredFields,
      line_items: lineItems,
      page_metadata: pageMetadata,
      amount_in_words: toNullableString(parsed.amount_in_words),
      doc_type: toNullableString(parsed.doc_type),
      merchant: toNullableString(parsed.merchant),
      date: toNullableString(parsed.date),
      billNo: toNullableString(parsed.billNo),
      currency: toNullableString(parsed.currency),
      subtotal: toNullableNumber(parsed.subtotal),
      tax: toNullableNumber(parsed.tax),
      discount: toNullableNumber(parsed.discount),
      total: toNullableNumber(parsed.total),
      summary:
        toNullableString(parsed.summary) ??
        (noContent
          ? "No readable text found — the PDF appears to be blank, corrupted, or image-only without legible text."
          : `Extracted ${structuredFields.length} field(s) and ${lineItems.length} item(s) across ${pageCount} page(s).`),
      accuracy: noContent
        ? 0
        : Math.max(
            0,
            Math.min(100, Math.round(toNullableNumber(parsed.accuracy) ?? 0))
          ),
      page_count: pageCount,
      file_status: "ok",
      file_error: null,
      unreadable_lines: unreadableLines,
    });

    const processingTime = Number(((Date.now() - startedAt) / 1000).toFixed(2));

    // --- Independent Week 2 Validation, Conflict Detection & Confidence ---
    const fieldsMap: Record<string, string | number | null> = {};
    const fieldLocations: Record<
      string,
      { page?: number; line_number?: number; source_text?: string }
    > = {};
    const missingReasons: Record<string, string> = {};

    for (const f of analysis.structured_fields) {
      if (!(f.label in fieldsMap)) {
        fieldsMap[f.label] = f.value;
        fieldLocations[f.label] = {
          page: f.page,
          line_number: f.line_number,
          source_text: f.source_text,
        };
        if (f.missing_reason) missingReasons[f.label] = f.missing_reason;
      }
    }

    const issueDateField = analysis.structured_fields.find((f) =>
      /^(issue\s*date|invoice\s*date|receipt\s*date|bill\s*date|date\s*issued|date)$/i.test(
        f.label.trim()
      )
    );
    const dueDateField = analysis.structured_fields.find((f) =>
      /^(due\s*date|payment\s*due|last\s*date|expiry\s*date|valid\s*until|deadline)$/i.test(
        f.label.trim()
      )
    );

    const validationResult = validateDocument({
      fields: fieldsMap,
      missingReasons,
      fieldLocations,
      lineItems: analysis.line_items.map((it) => ({
        item: it.item,
        qty: it.qty,
        unit_price: it.unit_price,
        amount: it.amount,
        page: it.page,
        line_number: it.line_number,
        source_text: it.source_text,
      })),
      subtotal: analysis.normalized_summary.subtotal,
      tax: analysis.normalized_summary.tax,
      discount: analysis.normalized_summary.discount,
      total: analysis.normalized_summary.grand_total,
      amountPaid: analysis.normalized_summary.amount_paid,
      change: analysis.normalized_summary.change_or_balance,
      issueDate: issueDateField?.value ?? null,
      dueDate: dueDateField?.value ?? null,
      isDocument: !noContent,
    });

    const conflicts = detectConflicts({
      repeatedEntries: analysis.structured_fields.map((f) => ({
        label: f.label,
        value: f.value,
        page: f.page,
        line_number: f.line_number,
        source_text: f.source_text,
      })),
      amountInWords:
        analysis.normalized_summary.amount_in_words &&
        analysis.normalized_summary.amount_in_words_numeric !== null &&
        analysis.normalized_summary.grand_total !== null
          ? {
              text: analysis.normalized_summary.amount_in_words,
              numeric: analysis.normalized_summary.amount_in_words_numeric,
              printedTotal: analysis.normalized_summary.grand_total,
              page: analysis.page_count,
              source_text: analysis.normalized_summary.amount_in_words,
            }
          : null,
    });

    const unreadableCount = analysis.issues.filter(
      (i) => i.type === "unreadable_line"
    ).length;
    const lowConfCount = analysis.issues.filter(
      (i) => i.type === "low_confidence"
    ).length;

    const confidence = computeConfidence({
      modelConfidenceRaw: analysis.accuracy,
      fields: validationResult.sanitized_fields,
      unreadableCount,
      lowConfidenceCount: lowConfCount,
      totalUnits: Math.max(1, analysis.raw_lines.length),
      issueTexts: analysis.issues.map((i) => i.message),
      conflictCount: conflicts.length,
      isEmpty: noContent,
    });

    // Combine independent rule engine status with full line-level PDF checks
    const combinedValidation = {
      status:
        analysis.validation_status === "FAILED" ||
        validationResult.status === "FAILED"
          ? ("FAILED" as const)
          : ("PASSED" as const),
      failed_rules: validationResult.failed_rules,
      missing_fields: validationResult.missing_fields,
    };

    const evidence = {
      page_count: analysis.page_count,
      by_field: fieldLocations,
      sources: [
        {
          label: "Gemini PDF Multimodal Extraction",
          model: modelUsed,
          page_count: analysis.page_count,
        },
      ],
    };

    const extractedJson: Record<string, unknown> = {
      source: "Live Gemini PDF Extraction",
      model: modelUsed,
      pdf_version: fileCheck.pdfVersion,
      file_status: analysis.file_status,
      file_error: analysis.file_error,
      status: noContent ? "unreadable" : "verified",
      doc_type: analysis.doc_type,
      page_count: analysis.page_count,
      page_metadata: analysis.page_metadata,
      normalized_summary: analysis.normalized_summary,
      raw_text: analysis.raw_text,
      raw_lines: analysis.raw_lines,
      structured_fields: analysis.structured_fields,
      line_items: analysis.line_items,
      validation_status: combinedValidation.status,
      fields: validationResult.sanitized_fields,
      confidence,
      validation: combinedValidation,
      conflicts,
      evidence,
      issues: analysis.issues,
      merchant: analysis.merchant,
      date: analysis.date,
      billNo: analysis.billNo,
      currency: analysis.currency,
      subtotal: analysis.subtotal,
      tax: analysis.tax,
      total: analysis.total,
      summary: analysis.summary,
      accuracy: analysis.accuracy,
    };

    const mappedLineItems: AnalyzedLineItem[] = analysis.line_items.map(
      (it) => ({
        item: it.item,
        qty: it.qty,
        price: it.amount,
        confidence: it.confidence,
      })
    );

    const detectedIssueStrings = analysis.issues.map(
      (i) => `P${i.page}:L${i.line_number} [${i.type}] ${i.message}`
    );

    let updatedRecord = null;
    if (recordId) {
      updatedRecord = await updateRecordById(recordId, {
        pipelineType: "Gemini PDF + Week 2 Verifier",
        detectedType:
          analysis.line_items.length > 0 || analysis.total !== null
            ? "invoice"
            : "document",
        isDocumentOrReceipt: !noContent,
        merchant: analysis.merchant,
        date: analysis.date,
        billNo: analysis.billNo,
        currency: analysis.currency,
        lineItems: mappedLineItems,
        subtotal: analysis.subtotal,
        tax: analysis.tax,
        total: analysis.total,
        detectedIssues: detectedIssueStrings,
        summary: analysis.summary,
        qualityNotes: `Week 2 Validation: ${analysis.validation_status} (${analysis.issues.length} issue${analysis.issues.length === 1 ? "" : "s"} found).`,
        accuracy: analysis.accuracy,
        processingTime,
        status: noContent ? "Failed" : "Completed",
        availability:
          analysis.validation_status === "PASSED"
            ? `PASSED (${analysis.accuracy}% conf)`
            : `FAILED (${analysis.issues.length} issue${analysis.issues.length === 1 ? "" : "s"})`,
        extractedJson,
      });
    }

    return NextResponse.json({
      analysis,
      fields: validationResult.sanitized_fields,
      confidence,
      validation: combinedValidation,
      conflicts,
      evidence,
      processingTime,
      model: modelUsed,
      record: updatedRecord,
    });
  } catch (error) {
    console.error("POST /api/analyze-pdf error:", error);
    const message =
      error instanceof Error
        ? `PDF analysis failed: ${error.message}`
        : "Failed to analyze PDF with Gemini.";
    return buildStructuredFileFailureResponse({
      fileName,
      fileStatus: "corrupted",
      message,
      httpStatus: 500,
      startedAt,
      recordId,
    });
  }
}

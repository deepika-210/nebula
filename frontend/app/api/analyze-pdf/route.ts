import { NextResponse } from "next/server";
import { callGeminiWithRetryAndFallback } from "@/lib/geminiClient";
import { updateRecordById } from "@/lib/db";
import type { AnalyzedLineItem } from "@/lib/recordTypes";
import {
  verifyPdfExtraction,
  type PdfLineItem,
  type PdfRawLine,
  type PdfStructuredField,
} from "@/lib/verification/pdfVerifier";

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
  return JSON.parse(unfenced) as Record<string, unknown>;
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
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function buildPdfExtractionPrompt(fileName: string): string {
  return `You are a precision PDF document extraction & forensic auditing engine. Read EVERY page and EVERY line of the uploaded PDF (${fileName}) literally, including blank labels, corrupted/garbled characters, dates, and numeric tables.

Return ONLY a single valid JSON object (no markdown fences, no commentary) matching this schema:

{
  "page_count": number,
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
      "source_text": string
    }
  ],
  "line_items": [
    {
      "item": string,
      "qty": number,
      "amount": number,
      "confidence": number,
      "line_number": number,
      "page": number,
      "source_text": string
    }
  ],
  "unreadable_lines": [
    { "page": number, "line_number": number, "text": string, "reason": string }
  ],
  "merchant": string | null,
  "date": string | null,
  "billNo": string | null,
  "currency": string | null,
  "subtotal": number | null,
  "tax": number | null,
  "total": number | null,
  "summary": string,
  "accuracy": number
}

STRICT ACTUAL-TEXT RULES:
1. "raw_lines": Transcribe EVERY visible line in reading order per page, starting line_number at 1 for each page. Preserve exact wording, punctuation, blank labels (like "Roll Number: "), and garbled/corrupted tokens verbatim.
2. "structured_fields": Capture EVERY key-value field, header, payment row, date, total, and metadata label actually printed in the PDF (e.g., Student Name, Roll Number, Receipt No, Issue Date, Due Date, Payment Mode, Total, Cash Paid, Change, etc.).
   - CRITICAL: If a field label is printed with NO value (e.g., "Roll Number: " or "Roll Number: ____"), include it with "value": null — NEVER guess or invent a value.
   - Include exact "page", "line_number" (matching "raw_lines"), verbatim "source_text", and honest integer "confidence" (0-100).
3. "line_items": Extract ONLY real itemized fee/product/service rows with printed amounts. Keep exact "page", "line_number", and "source_text". Return [] if no itemized table exists.
4. "unreadable_lines": List any line containing garbled characters, distorted scans, OCR noise, overlapping stamps, or illegible words with a brief reason.
5. Numeric totals ("subtotal", "tax", "total"): copy EXACTLY as printed (null if absent). Do NOT "fix" wrong totals or math errors — report the exact printed numbers so our verifier can catch mismatches!
6. "accuracy": honest integer 0-100 reflecting overall text legibility.`;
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
        return NextResponse.json(
          { error: "PDF file is required." },
          { status: 400 }
        );
      }
      fileName = file.name || "document.pdf";
      const buf = Buffer.from(await file.arrayBuffer());
      if (buf.length === 0) {
        return NextResponse.json(
          { error: "The uploaded PDF file is empty (0 bytes)." },
          { status: 400 }
        );
      }
      base64Data = buf.toString("base64");
    } else {
      const body = (await request.json()) as {
        pdfDataUrl?: string;
        fileName?: string;
        recordId?: string;
      };
      if (!body.pdfDataUrl || typeof body.pdfDataUrl !== "string") {
        return NextResponse.json(
          { error: "pdfDataUrl or multipart PDF file is required." },
          { status: 400 }
        );
      }
      fileName = body.fileName || "document.pdf";
      if (typeof body.recordId === "string" && body.recordId.trim()) {
        recordId = body.recordId.trim();
      }
      base64Data = stripDataUrlPrefix(body.pdfDataUrl).base64Data;
    }
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Failed to read uploaded PDF: ${err.message}`
            : "Invalid PDF upload payload.",
      },
      { status: 400 }
    );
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
      return NextResponse.json(
        {
          error:
            "No readable text found — Gemini returned an empty response for this PDF.",
        },
        { status: 502 }
      );
    }

    const parsed = parseJsonResponse(rawResponseText);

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
            return {
              item,
              qty: toNullableNumber(obj.qty) ?? 1,
              amount: toNullableNumber(obj.amount) ?? 0,
              confidence: Math.max(
                0,
                Math.min(100, Math.round(toNullableNumber(obj.confidence) ?? 0))
              ),
              line_number: Math.max(
                1,
                Math.round(toNullableNumber(obj.line_number) ?? 1)
              ),
              page: Math.max(1, Math.round(toNullableNumber(obj.page) ?? 1)),
              source_text:
                typeof obj.source_text === "string"
                  ? obj.source_text.trim()
                  : undefined,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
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
          (rawLines.length > 0
            ? Math.max(...rawLines.map((l) => l.page))
            : 1)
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
      merchant: toNullableString(parsed.merchant),
      date: toNullableString(parsed.date),
      billNo: toNullableString(parsed.billNo),
      currency: toNullableString(parsed.currency),
      subtotal: toNullableNumber(parsed.subtotal),
      tax: toNullableNumber(parsed.tax),
      total: toNullableNumber(parsed.total),
      summary:
        toNullableString(parsed.summary) ??
        (noContent
          ? "No readable text found — the PDF appears to be empty, corrupted, or image-only without legible text."
          : `Extracted ${structuredFields.length} field(s) and ${lineItems.length} item(s) across ${pageCount} page(s).`),
      accuracy: noContent
        ? 0
        : Math.max(
            0,
            Math.min(100, Math.round(toNullableNumber(parsed.accuracy) ?? 0))
          ),
      page_count: pageCount,
      unreadable_lines: unreadableLines,
    });

    const processingTime = Number(((Date.now() - startedAt) / 1000).toFixed(2));
    const extractedJson: Record<string, unknown> = {
      source: "Live Gemini PDF Extraction",
      model: modelUsed,
      status: noContent ? "unreadable" : "verified",
      page_count: analysis.page_count,
      raw_text: analysis.raw_text,
      raw_lines: analysis.raw_lines,
      structured_fields: analysis.structured_fields,
      line_items: analysis.line_items,
      validation_status: analysis.validation_status,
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
        status: "Completed",
        availability:
          analysis.validation_status === "PASSED"
            ? `PASSED (${analysis.accuracy}% conf)`
            : `FAILED (${analysis.issues.length} issue${analysis.issues.length === 1 ? "" : "s"})`,
        extractedJson,
      });
    }

    return NextResponse.json({
      analysis,
      processingTime,
      model: modelUsed,
      record: updatedRecord,
    });
  } catch (error) {
    console.error("POST /api/analyze-pdf error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? `PDF analysis failed: ${error.message}`
            : "Failed to analyze PDF with Gemini.",
      },
      { status: 500 }
    );
  }
}

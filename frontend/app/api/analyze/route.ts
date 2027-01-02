import { NextResponse } from "next/server";
import type { AnalyzedLineItem, DetectedType } from "@/lib/recordTypes";
import { restoreImageWithNanoBanana } from "@/lib/nanoBanana";

interface AnalyzeRequestBody {
  imageDataUrl?: string;
  mimeType?: string;
  fileName?: string;
  skipEnhance?: boolean;
}

interface GeminiAnalysisResult {
  isDocumentOrReceipt: boolean;
  detectedType: DetectedType;
  merchant: string | null;
  date: string | null;
  time: string | null;
  billNo: string | null;
  currency: string | null;
  lineItems: AnalyzedLineItem[];
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  mathCheckPassed: boolean | null;
  detectedIssues: string[];
  qualityNotes: string;
  summary: string;
  accuracy: number;
}

const OCR_MODEL = "gemini-3.5-flash-lite";

const ALLOWED_TYPES = new Set<DetectedType>([
  "receipt",
  "invoice",
  "document",
  "photo_or_person",
  "other",
]);

function stripDataUrlPrefix(dataUrl: string, fallbackMime: string) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64Data: match[2] };
  }
  return { mimeType: fallbackMime || "image/jpeg", base64Data: dataUrl };
}

function parseJsonResponse(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(unfenced) as Record<string, unknown>;
}

function toNullableNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]/g, "");
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toNullableString(val: unknown): string | null {
  if (typeof val === "string" && val.trim().length > 0) {
    return val.trim();
  }
  return null;
}

function buildDeterministicSummary(params: {
  isDoc: boolean;
  detectedType: DetectedType;
  merchant: string | null;
  date: string | null;
  currency: string | null;
  total: number | null;
  lineItemCount: number;
  fallbackSummary: string | null;
}): string {
  if (!params.isDoc) {
    return (
      params.fallbackSummary ??
      `Non-document image detected (${params.detectedType.replace(/_/g, " ")}).`
    );
  }

  const hasAnyData =
    Boolean(params.merchant) ||
    params.lineItemCount > 0 ||
    params.total !== null ||
    Boolean(params.date);

  if (!hasAnyData) {
    return (
      params.fallbackSummary ??
      "No readable text found — the file appears to be empty, corrupted, or unreadable."
    );
  }

  const typeLabel =
    params.detectedType === "receipt"
      ? "Receipt"
      : params.detectedType === "invoice"
        ? "Invoice"
        : "Document";

  const parts: string[] = [
    params.merchant ? `${typeLabel} from ${params.merchant}` : typeLabel,
  ];
  if (params.date) {
    parts.push(`dated ${params.date}`);
  }
  if (params.lineItemCount > 0) {
    parts.push(
      `with ${params.lineItemCount} item${params.lineItemCount === 1 ? "" : "s"}`
    );
  }
  if (params.total !== null) {
    const amount = Number.isInteger(params.total)
      ? params.total.toString()
      : params.total.toFixed(2);
    const prefix = params.currency ? `${params.currency} ` : "";
    parts.push(`totaling ${prefix}${amount}`);
  }

  return `${parts.join(" ")}.`;
}

function buildStrictPrompt(fileName: string): string {
  return `You are a precision OCR & document intelligence engine. Carefully read every visible character in the provided image (${fileName}) and return ONLY a single valid JSON object matching this exact schema (no markdown, no commentary):

{
  "isDocumentOrReceipt": boolean,
  "detectedType": "receipt" | "invoice" | "document" | "photo_or_person" | "other",
  "merchant": string | null,
  "date": string | null,
  "time": string | null,
  "billNo": string | null,
  "currency": string | null,
  "lineItems": [
    { "item": string, "qty": number, "price": number, "confidence": number }
  ],
  "subtotal": number | null,
  "tax": number | null,
  "total": number | null,
  "detectedIssues": string[],
  "qualityNotes": string,
  "accuracy": number
}

STRICT ACTUAL-TEXT RULES:
1. Classification:
   - Set "isDocumentOrReceipt": true ONLY if the image genuinely shows a receipt, bill, invoice, printed/handwritten document, form, menu, table, or text page.
   - Set "isDocumentOrReceipt": false for people, selfies, landscapes, objects, pets, logos, or general photos ("photo_or_person" or "other").
2. If isDocumentOrReceipt is true:
   - Transcribe ONLY text actually visible on the receipt/document. NEVER invent, guess, or fabricate store names, items, or prices.
   - Thoroughly scan the ENTIRE receipt (top header, middle, bottom footer, and printed timestamps) for BOTH "date" and "time" in ANY format (e.g., DD/MM/YYYY, MM-DD-YY, Dec 17, 2026, 2026-12-17, 14:32, 2:15 PM). Return null ONLY if genuinely absent.
   - Pair every line item with its EXACT corresponding price on the same horizontal row. Ignore sub-descriptions, modifiers, or promo notes that have no price on their line.
   - Extract numeric "subtotal", "tax", and "total" values exactly as printed (null if absent). Check internally whether subtotal + tax equals total; note any mismatch or unreadable digit in "detectedIssues".
   - Set realistic integer "confidence" scores (0-100) per item and overall "accuracy" (0-100) based on actual legibility.
   - "currency" should be the visible symbol or ISO code (e.g., "USD", "INR", "EUR", "$", "₹") or null.
3. If isDocumentOrReceipt is false:
   - MUST return: "merchant": null, "date": null, "time": null, "billNo": null, "currency": null, "lineItems": [], "subtotal": null, "tax": null, "total": null.
   - "qualityNotes": note lighting, focus/blur, sharpness, and framing.
   - "detectedIssues": list visual observations (e.g., "Not a receipt/document", "Low lighting").
   - "accuracy": classification confidence (0-100).`;
}

async function callGeminiOcr(params: {
  endpoint: string;
  prompt: string;
  mimeType: string;
  base64Data: string;
}) {
  const baseBody = {
    contents: [
      {
        role: "user",
        parts: [
          { text: params.prompt },
          {
            inlineData: {
              mimeType: params.mimeType,
              data: params.base64Data,
            },
          },
        ],
      },
    ],
  };

  // First try with minimal thinkingLevel for maximum speed on gemini-3.5-flash-lite
  const fastResponse = await fetch(params.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...baseBody,
      generationConfig: {
        responseMimeType: "application/json",
        thinkingConfig: {
          thinkingLevel: "minimal",
        },
      },
    }),
  });

  if (fastResponse.ok) {
    return fastResponse;
  }

  // If thinkingConfig is rejected with 400 by the endpoint/model, retry cleanly without it
  if (fastResponse.status === 400) {
    const errPreview = await fastResponse.clone().text();
    if (/thinking/i.test(errPreview)) {
      return fetch(params.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...baseBody,
          generationConfig: {
            responseMimeType: "application/json",
          },
        }),
      });
    }
  }

  return fastResponse;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is not configured in frontend/.env.local. Restart the dev server after adding it.",
      },
      { status: 500 }
    );
  }

  let body: AnalyzeRequestBody;
  try {
    body = (await request.json()) as AnalyzeRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  if (!body.imageDataUrl || typeof body.imageDataUrl !== "string") {
    return NextResponse.json(
      { error: "imageDataUrl is required." },
      { status: 400 }
    );
  }

  const { mimeType, base64Data } = stripDataUrlPrefix(
    body.imageDataUrl,
    body.mimeType || "image/jpeg"
  );
  const fileName = body.fileName || "uploaded_image";
  const prompt = buildStrictPrompt(fileName);

  const ocrEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${OCR_MODEL}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  try {
    // Run OCR extraction AND Nano Banana image restoration in PARALLEL
    const [geminiResponse, enhanceResult] = await Promise.all([
      callGeminiOcr({
        endpoint: ocrEndpoint,
        prompt,
        mimeType,
        base64Data,
      }),
      body.skipEnhance
        ? Promise.resolve({
            enhancedDataUrl: null,
            restoredByAi: false,
            modelUsed: null,
            fallbackReason: "skipped",
          })
        : restoreImageWithNanoBanana({
            imageDataUrl: body.imageDataUrl,
            mimeType,
            apiKey,
          }),
    ]);

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();
      console.error("Gemini Vision API error:", geminiResponse.status, errorText);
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
        // Keep raw error text if not JSON
      }
      return NextResponse.json(
        {
          error: `Gemini API (${geminiResponse.status}): ${googleMessage}`,
        },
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
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText =
      geminiJson.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("") ?? "";

    if (!rawText.trim()) {
      return NextResponse.json(
        { error: "Gemini returned an empty response for this image." },
        { status: 502 }
      );
    }

    const parsed = parseJsonResponse(rawText);
    const isDoc = Boolean(parsed.isDocumentOrReceipt);
    const rawType = String(parsed.detectedType || "other") as DetectedType;
    const detectedType: DetectedType = ALLOWED_TYPES.has(rawType)
      ? rawType
      : isDoc
        ? "document"
        : "other";

    const lineItems: AnalyzedLineItem[] =
      isDoc && Array.isArray(parsed.lineItems)
        ? parsed.lineItems
            .map((entry) => {
              const obj = (entry ?? {}) as Record<string, unknown>;
              const itemText = toNullableString(obj.item);
              if (!itemText) return null;
              return {
                item: itemText,
                qty: toNullableNumber(obj.qty) ?? 1,
                price: toNullableNumber(obj.price) ?? 0,
                confidence: Math.max(
                  0,
                  Math.min(100, Math.round(toNullableNumber(obj.confidence) ?? 0))
                ),
              };
            })
            .filter((x): x is AnalyzedLineItem => x !== null)
        : [];

    const subtotal = isDoc ? toNullableNumber(parsed.subtotal) : null;
    const tax = isDoc ? toNullableNumber(parsed.tax) : null;
    const total = isDoc ? toNullableNumber(parsed.total) : null;

    const mathCheckPassed =
      isDoc && subtotal !== null && tax !== null && total !== null
        ? Math.abs(subtotal + tax - total) <= 0.06
        : null;

    const datePart = isDoc ? toNullableString(parsed.date) : null;
    const timePart = isDoc ? toNullableString(parsed.time) : null;
    const combinedDate =
      datePart && timePart && !datePart.includes(timePart)
        ? `${datePart} ${timePart}`
        : datePart ?? timePart;

    const detectedIssues = Array.isArray(parsed.detectedIssues)
      ? parsed.detectedIssues
          .map((item) => (typeof item === "string" ? item.trim() : ""))
          .filter(Boolean)
      : [];

    if (mathCheckPassed === false) {
      detectedIssues.push(
        `Math check mismatch (subtotal ${subtotal} + tax ${tax} ≠ total ${total})`
      );
    }

    const merchant = isDoc ? toNullableString(parsed.merchant) : null;
    const currency = isDoc ? toNullableString(parsed.currency) : null;

    const result: GeminiAnalysisResult = {
      isDocumentOrReceipt: isDoc,
      detectedType,
      merchant,
      date: combinedDate,
      time: timePart,
      billNo: isDoc ? toNullableString(parsed.billNo) : null,
      currency,
      lineItems,
      subtotal,
      tax,
      total,
      mathCheckPassed,
      detectedIssues,
      qualityNotes:
        toNullableString(parsed.qualityNotes) ??
        "Image analyzed.",
      summary: buildDeterministicSummary({
        isDoc,
        detectedType,
        merchant,
        date: combinedDate,
        currency,
        total,
        lineItemCount: lineItems.length,
        fallbackSummary: toNullableString(parsed.summary),
      }),
      accuracy: Math.max(
        0,
        Math.min(100, Math.round(toNullableNumber(parsed.accuracy) ?? 0))
      ),
    };

    // Only apply Nano Banana white-scan restoration to actual documents/receipts
    const useAiEnhanced = isDoc && enhanceResult.restoredByAi && Boolean(enhanceResult.enhancedDataUrl);
    const processingTime = Number(((Date.now() - startedAt) / 1000).toFixed(2));

    return NextResponse.json({
      analysis: result,
      processingTime,
      model: OCR_MODEL,
      enhancedImageUrl: useAiEnhanced ? enhanceResult.enhancedDataUrl : null,
      enhancedBy: useAiEnhanced ? "nano_banana" : "canvas",
      enhanceModel: useAiEnhanced ? enhanceResult.modelUsed : null,
      enhanceFallbackReason: useAiEnhanced
        ? null
        : enhanceResult.fallbackReason ?? null,
    });
  } catch (error) {
    console.error("POST /api/analyze error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? `Analysis failed: ${error.message}`
            : "Failed to analyze image with Gemini Vision.",
      },
      { status: 500 }
    );
  }
}

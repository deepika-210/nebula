import { NextResponse } from "next/server";
import type { AudioEntities, AudioSegment } from "@/lib/recordTypes";
import { callGeminiWithRetryAndFallback } from "@/lib/geminiClient";
import { inspectAudioUpload } from "@/lib/audioFormatGuard";
import { validateDocument } from "@/lib/verification/validator";
import { detectConflicts } from "@/lib/verification/conflictDetector";
import { computeConfidence } from "@/lib/verification/confidence";

const AUDIO_MODEL = "gemini-3.5-flash-lite";

function stripDataUrlPrefix(dataUrl: string, fallbackMime: string) {
  const match = dataUrl.match(/^data:([^;]+)(?:;[^,]*)?;base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64Data: match[2] };
  }
  return { mimeType: fallbackMime, base64Data: dataUrl };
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
  if (typeof val === "string" && val.trim().length > 0) {
    return val.trim();
  }
  return null;
}

function toNumber(val: unknown, fallback: number): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const parsed = Number(val.replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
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

  let fileName = "uploaded_audio";
  let mimeType = "application/octet-stream";
  let rawBuffer: Buffer;
  let base64Data = "";

  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "No audio file provided in FormData (field: file)." },
          { status: 400 }
        );
      }
      fileName = file.name || fileName;
      mimeType = file.type || "";
      const arrayBuf = await file.arrayBuffer();
      rawBuffer = Buffer.from(arrayBuf);
      base64Data = rawBuffer.toString("base64");
    } else {
      const body = (await request.json()) as {
        audioDataUrl?: string;
        mimeType?: string;
        fileName?: string;
      };
      if (!body.audioDataUrl || typeof body.audioDataUrl !== "string") {
        return NextResponse.json(
          { error: "audioDataUrl or FormData file is required." },
          { status: 400 }
        );
      }
      fileName = body.fileName || fileName;
      const stripped = stripDataUrlPrefix(
        body.audioDataUrl,
        body.mimeType || ""
      );
      mimeType = stripped.mimeType;
      base64Data = stripped.base64Data.replace(/\s+/g, "");
      rawBuffer = Buffer.from(base64Data, "base64");
    }
  } catch {
    return NextResponse.json(
      { error: "Could not parse uploaded audio request." },
      { status: 400 }
    );
  }

  const inspection = inspectAudioUpload(rawBuffer, mimeType, fileName);
  if (!inspection.ok) {
    return NextResponse.json(
      {
        error: inspection.error || "Invalid or unsupported audio file.",
        discrepancies: inspection.discrepancies,
      },
      { status: 400 }
    );
  }
  mimeType = inspection.mimeType;
  const formatDiscrepancies = inspection.discrepancies;

  const prompt = `You are a precision speech-to-text transcription and entity extraction engine. Listen carefully to the provided audio file (${fileName}) and return ONLY a valid JSON object matching this exact schema (no markdown, no commentary):

{
  "transcript": string,
  "segments": [
    {
      "start": string,
      "end": string,
      "speaker": string,
      "text": string,
      "confidence": number
    }
  ],
  "entities": {
    "merchant": string | null,
    "date": string | null,
    "items": string[],
    "total": string | null,
    "orderId": string | null,
    "email": string | null,
    "phone": string | null,
    "personName": string | null
  },
  "language": string | null,
  "speakersCount": number,
  "summary": string,
  "detectedIssues": string[],
  "accuracy": number
}

STRICT RULES:
1. "transcript": Transcribe verbatim ONLY what was actually spoken in the audio. If the audio is silent, unintelligible, or contains only music/noise, state that honestly (e.g., "" or "[No speech detected]") — NEVER invent dialogue, names, order IDs, or sample scripts.
2. "segments": List each real spoken turn with approximate timestamps ("00:00", "00:05", etc.), speaker label ("Speaker 1", "Speaker 2", etc.), verbatim "text", and realistic integer "confidence" (0-100). If no speech exists, return [].
3. "entities": Extract ONLY entities genuinely mentioned in the audio. Any entity NOT explicitly spoken MUST be null (or [] for "items"). NEVER fabricate names like "David Miller" or fake order IDs.
4. "summary": 1 crisp factual sentence summarizing what the actual audio contains.
5. "detectedIssues": list real audio quality observations and discrepancies (e.g., "Background hum/noise", "Echo or room reverb", "Low vocal volume", "Clipping/distortion", "Extreme volume swings", "Long silence gaps", "Multiple overlapping speakers", or [] if clean).
6. "accuracy": honest integer 0-100 reflecting intelligibility and transcription confidence.`;

  try {
    const geminiCall = await callGeminiWithRetryAndFallback({
      apiKey,
      primaryModel: AUDIO_MODEL,
      body: {
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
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
      console.error("Gemini Audio API error:", geminiResponse.status, errorText);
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
        { error: `Gemini Audio API (${geminiResponse.status}): ${googleMessage}` },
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
        { error: "Gemini returned an empty response for this audio file." },
        { status: 502 }
      );
    }

    const parsed = parseJsonResponse(rawText);

    const segments: AudioSegment[] = Array.isArray(parsed.segments)
      ? parsed.segments
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const text = toNullableString(obj.text);
            if (!text) return null;
            return {
              start: toNullableString(obj.start) ?? "00:00",
              end: toNullableString(obj.end) ?? "00:00",
              speaker: toNullableString(obj.speaker) ?? "Speaker 1",
              text,
              confidence: Math.max(
                0,
                Math.min(100, Math.round(toNumber(obj.confidence, 0)))
              ),
            };
          })
          .filter((s): s is AudioSegment => s !== null)
      : [];

    const rawEntities = (parsed.entities ?? {}) as Record<string, unknown>;
    const entities: AudioEntities = {
      merchant: toNullableString(rawEntities.merchant),
      date: toNullableString(rawEntities.date),
      items: Array.isArray(rawEntities.items)
        ? rawEntities.items
            .map((x) => (typeof x === "string" ? x.trim() : ""))
            .filter(Boolean)
        : [],
      total: toNullableString(rawEntities.total),
      orderId: toNullableString(rawEntities.orderId),
      email: toNullableString(rawEntities.email),
      phone: toNullableString(rawEntities.phone),
      personName: toNullableString(rawEntities.personName),
    };

    const transcriptText =
      toNullableString(parsed.transcript) ??
      (segments.length > 0
        ? segments.map((s) => `${s.speaker}: ${s.text}`).join("\n")
        : "");
    const noSpeech = !transcriptText.trim();
    const transcript = noSpeech ? "" : transcriptText;

    const detectedIssues = [
      ...formatDiscrepancies,
      ...(Array.isArray(parsed.detectedIssues)
        ? parsed.detectedIssues
            .map((i) => (typeof i === "string" ? i.trim() : ""))
            .filter(Boolean)
        : []),
    ];

    if (noSpeech) {
      detectedIssues.push(
        "No readable speech found — the audio file appears to be silent, corrupted, or unreadable."
      );
    }

    const speakersCount = Math.max(
      0,
      Math.round(
        toNumber(
          parsed.speakersCount,
          new Set(segments.map((s) => s.speaker)).size
        )
      )
    );

    const accuracy = noSpeech
      ? 0
      : Math.max(0, Math.min(100, Math.round(toNumber(parsed.accuracy, 0))));

    const processingTime = Number(((Date.now() - startedAt) / 1000).toFixed(2));

    // --- Independent Week 2 Validation, Conflict Detection & Confidence ---
    const audioFields: Record<string, string | number | null> = {
      transcript: noSpeech ? null : transcript,
      merchant: entities.merchant,
      date: entities.date,
      total: entities.total,
      orderId: entities.orderId,
      email: entities.email,
      phone: entities.phone,
      personName: entities.personName,
    };

    const validationResult = validateDocument({
      fields: audioFields,
      issueDate: entities.date,
      isDocument: false,
    });

    const conflicts = detectConflicts({ snapshots: [] });

    const lowConfSegs = segments.filter(
      (s) => s.confidence > 0 && s.confidence < 75
    ).length;

    const confidence = computeConfidence({
      modelConfidenceRaw: accuracy,
      fields: validationResult.sanitized_fields,
      lowConfidenceCount: lowConfSegs,
      totalUnits: Math.max(1, segments.length),
      issueTexts: detectedIssues,
      conflictCount: conflicts.length,
      isEmpty: noSpeech,
    });

    const validation = {
      status: noSpeech ? ("FAILED" as const) : validationResult.status,
      failed_rules: validationResult.failed_rules,
      missing_fields: validationResult.missing_fields,
    };

    const evidence = {
      sources: [
        {
          label: "Gemini Audio STT",
          model: modelUsed,
          file: fileName,
        },
      ],
      segments_count: segments.length,
      speakers_count: speakersCount,
    };

    return NextResponse.json({
      analysis: {
        transcript,
        segments,
        entities,
        language: toNullableString(parsed.language),
        speakersCount,
        summary:
          toNullableString(parsed.summary) ??
          (noSpeech
            ? "No readable speech found — the audio file appears to be silent, corrupted, or unreadable."
            : "Audio file transcribed with Gemini."),
        detectedIssues,
        accuracy,
      },
      fields: validationResult.sanitized_fields,
      confidence,
      validation,
      conflicts,
      evidence,
      detectedFormat: inspection.format,
      mimeTypeUsed: mimeType,
      formatDiscrepancies,
      processingTime,
      model: modelUsed,
    });
  } catch (error) {
    console.error("POST /api/analyze-audio error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? `Audio analysis failed: ${error.message}`
            : "Failed to transcribe audio with Gemini.",
      },
      { status: 500 }
    );
  }
}

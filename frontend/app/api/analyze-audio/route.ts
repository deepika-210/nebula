import { NextResponse } from "next/server";
import type { AudioEntities, AudioSegment } from "@/lib/recordTypes";
import { callGeminiWithRetryAndFallback } from "@/lib/geminiClient";
import { inspectAudioUpload } from "@/lib/audioFormatGuard";
import { validateDocument } from "@/lib/verification/validator";
import { detectConflicts } from "@/lib/verification/conflictDetector";
import { computeConfidence } from "@/lib/verification/confidence";

const AUDIO_MODEL = "gemini-3.5-flash-lite";
const VOCAL_RETRY_MODEL = "gemini-2.5-flash";

function isNonSpeechMarkerOnly(text: string): boolean {
  const cleaned = (text || "").trim();
  if (!cleaned) return true;
  // Strip bracketed/parenthesized audio tags like [Music], (upbeat music), ♪
  const withoutTags = cleaned
    .replace(/\[[^\]]*(?:music|noise|silence|audio|applause|laughter|inaudible|no\s+speech|instrumental|singing|beat|background|static|sound)[^\]]*\]/gi, " ")
    .replace(/\([^)]*(?:music|noise|silence|audio|applause|laughter|inaudible|no\s+speech|instrumental|singing|beat|background|static|sound)[^)]*\)/gi, " ")
    .replace(/[♪♫🎵🎶]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!withoutTags) return true;
  return /^(?:only\s+)?(?:background\s+)?(?:music|instrumental|noise|static|silence|no\s+speech(?:\s+detected)?|file\s+contains\s+(?:only\s+)?music|music\s+only|none|n\/a)\.?$/i.test(
    withoutTags
  );
}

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

  const prompt = `You are a precision speech-to-text transcription and entity extraction engine specialized in separating HUMAN SPEECH from background music, beats, singing, echo, and heavy noise. Listen carefully to the ENTIRE audio file (${fileName}) from start to finish and return ONLY a valid JSON object matching this exact schema (no markdown, no commentary):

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
1. "transcript": Actively ignore background music, drums, instruments, traffic, crowd chatter, echo, and static noise, and transcribe verbatim EVERY spoken word, narration, dialogue, voiceover, or speech underneath the music/noise. NEVER give up and say "music only" or "[No speech detected]" if ANY human speech exists anywhere in the clip! Report music/noise inside "detectedIssues" instead. Return "" ONLY if there is truly ZERO human speech anywhere in the entire recording. NEVER invent dialogue, names, or order IDs.
2. "segments": List each real spoken turn with approximate timestamps ("00:00", "00:05", etc.), speaker label ("Speaker 1", "Speaker 2", etc.), verbatim "text", and realistic integer "confidence" (0-100). If no speech exists, return [].
3. "entities": Extract ONLY entities genuinely mentioned in the audio. Any entity NOT explicitly spoken MUST be null (or [] for "items"). NEVER fabricate names like "David Miller" or fake order IDs.
4. "summary": 1 crisp factual sentence summarizing what was actually spoken (and note if background music/noise was present alongside speech).
5. "detectedIssues": list real audio quality observations and discrepancies (e.g., "Background music present", "Background hum/noise", "Echo or room reverb", "Low vocal volume", "Clipping/distortion", "Extreme volume swings", "Long silence gaps", "Multiple overlapping speakers", or [] if clean).
6. "accuracy": honest integer 0-100 reflecting intelligibility and transcription confidence.`;

  const vocalRetryPrompt = `A previous fast pass on this audio (${fileName}) failed to capture speech and reported only music/noise. Re-listen intensely to the ENTIRE audio track from 00:00 to the very end. Focus strictly on the human voice frequency band (roughly 120 Hz–4000 Hz) and COMPLETELY IGNORE background music, beats, melodies, instruments, wind, echo, and static noise. Transcribe EVERY spoken word, voiceover, whispered phrase, or dialogue (even if quieter than the music). Return ONLY valid JSON matching this exact schema:
{
  "transcript": string,
  "segments": [{"start": string, "end": string, "speaker": string, "text": string, "confidence": number}],
  "entities": {"merchant": string|null, "date": string|null, "items": string[], "total": string|null, "orderId": string|null, "email": string|null, "phone": string|null, "personName": string|null},
  "language": string|null,
  "speakersCount": number,
  "summary": string,
  "detectedIssues": string[],
  "accuracy": number
}
Rules: Transcribe ONLY real heard words (never fabricate). Only return "" if there is genuinely ZERO human voice anywhere in the entire file. Note "Background music present" or noise in "detectedIssues".`;

  try {
    const runGeminiPass = async (passPrompt: string, primaryModel: string) => {
      const geminiCall = await callGeminiWithRetryAndFallback({
        apiKey,
        primaryModel,
        body: {
          contents: [
            {
              role: "user",
              parts: [
                { text: passPrompt },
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
            temperature: 0,
          },
        },
      });
      return geminiCall;
    };

    const geminiCall = await runGeminiPass(prompt, AUDIO_MODEL);
    let geminiResponse = geminiCall.response;
    let modelUsed = geminiCall.modelUsed;
    let usedVocalRetry = false;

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

    const extractParsed = async (res: Response) => {
      const geminiJson = (await res.json()) as {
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
      if (!rawText.trim()) return null;
      return parseJsonResponse(rawText);
    };

    let parsed = await extractParsed(geminiResponse);
    if (!parsed) {
      return NextResponse.json(
        { error: "Gemini returned an empty response for this audio file." },
        { status: 502 }
      );
    }

    const firstPassTranscript = toNullableString(parsed.transcript) ?? "";
    const firstPassSegmentsText = Array.isArray(parsed.segments)
      ? parsed.segments
          .map((e) => toNullableString((e as Record<string, unknown>)?.text) ?? "")
          .join(" ")
          .trim()
      : "";

    // Automatic Pass 2 vocal-focus retry if Pass 1 bailed out with empty / "music only"
    if (
      isNonSpeechMarkerOnly(firstPassTranscript) &&
      isNonSpeechMarkerOnly(firstPassSegmentsText)
    ) {
      try {
        const retryCall = await runGeminiPass(vocalRetryPrompt, VOCAL_RETRY_MODEL);
        if (retryCall.response.ok) {
          const retryParsed = await extractParsed(retryCall.response);
          if (retryParsed) {
            const retryTranscript = toNullableString(retryParsed.transcript) ?? "";
            const retrySegText = Array.isArray(retryParsed.segments)
              ? retryParsed.segments
                  .map((e) => toNullableString((e as Record<string, unknown>)?.text) ?? "")
                  .join(" ")
                  .trim()
              : "";
            if (
              !isNonSpeechMarkerOnly(retryTranscript) ||
              !isNonSpeechMarkerOnly(retrySegText)
            ) {
              parsed = retryParsed;
              geminiResponse = retryCall.response;
              modelUsed = retryCall.modelUsed;
              usedVocalRetry = true;
            }
          }
        }
      } catch (retryErr) {
        console.warn("Vocal-focus retry pass failed:", retryErr);
      }
    }

    const segments: AudioSegment[] = Array.isArray(parsed.segments)
      ? parsed.segments
          .map((entry) => {
            const obj = (entry ?? {}) as Record<string, unknown>;
            const text = toNullableString(obj.text);
            if (!text || isNonSpeechMarkerOnly(text)) return null;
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

    const candidateTranscript = toNullableString(parsed.transcript) ?? "";
    const transcriptText = !isNonSpeechMarkerOnly(candidateTranscript)
      ? candidateTranscript
      : segments.length > 0
        ? segments.map((s) => `${s.speaker}: ${s.text}`).join("\n")
        : "";
    const noSpeech = isNonSpeechMarkerOnly(transcriptText);
    const transcript = noSpeech ? "" : transcriptText;

    const detectedIssues = [
      ...formatDiscrepancies,
      ...(Array.isArray(parsed.detectedIssues)
        ? parsed.detectedIssues
            .map((i) => (typeof i === "string" ? i.trim() : ""))
            .filter(Boolean)
        : []),
    ];

    if (usedVocalRetry) {
      detectedIssues.push(
        "Background music/noise detected — recovered speech using a second vocal-focus transcription pass."
      );
    }

    if (noSpeech) {
      detectedIssues.push(
        "No readable speech found after dual-pass vocal-focus analysis — the audio appears to be silent, pure music, or unintelligible."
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
      evidence: {
        ...evidence,
        vocal_retry_used: usedVocalRetry,
      },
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

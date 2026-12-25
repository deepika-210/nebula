export const NANO_BANANA_MODEL = "gemini-3.1-flash-lite-image";
export const NANO_BANANA_ALT_MODEL = "gemini-nano-banana-3";

export const RECEIPT_RESTORE_PROMPT =
  "Create a clean, flattened, front-facing scan of this receipt with creases, shadows, glare, and background removed. Pure white background, crisp dark black text preserved exactly as printed, evenly lit, sharp, and legible.";

export interface NanoBananaResult {
  enhancedDataUrl: string | null;
  restoredByAi: boolean;
  modelUsed: string | null;
  fallbackReason?: string;
}

function stripDataUrl(dataUrl: string, fallbackMime: string) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64Data: match[2] };
  }
  return { mimeType: fallbackMime || "image/jpeg", base64Data: dataUrl };
}

/**
 * Calls the Gemini Nano Banana image restoration model.
 * Fails gracefully (returns restoredByAi: false) if the API key lacks
 * paid-tier access, the model is unavailable, or no image part is returned.
 */
export async function restoreImageWithNanoBanana(params: {
  imageDataUrl: string;
  mimeType?: string;
  apiKey?: string;
}): Promise<NanoBananaResult> {
  const apiKey = params.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      enhancedDataUrl: null,
      restoredByAi: false,
      modelUsed: null,
      fallbackReason: "GEMINI_API_KEY not configured",
    };
  }

  const { mimeType, base64Data } = stripDataUrl(
    params.imageDataUrl,
    params.mimeType || "image/jpeg"
  );

  const modelsToTry = [NANO_BANANA_MODEL];
  let lastReason = "Image restoration unavailable";

  for (const model of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { text: RECEIPT_RESTORE_PROMPT },
                {
                  inlineData: {
                    mimeType,
                    data: base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["IMAGE", "TEXT"],
          },
        }),
      });

      if (!response.ok) {
        const rawErr = await response.text();
        lastReason = `${model} (${response.status})`;
        try {
          const parsed = JSON.parse(rawErr) as {
            error?: { message?: string; status?: string };
          };
          if (parsed.error?.message) {
            lastReason = `${model} (${response.status}): ${parsed.error.message}`;
          }
        } catch {
          // keep compact status label
        }
        continue;
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
              inline_data?: { mime_type?: string; data?: string };
            }>;
          };
        }>;
      };

      const parts = data.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        const inline = part.inlineData ?? null;
        if (inline?.data && inline.mimeType?.startsWith("image/")) {
          return {
            enhancedDataUrl: `data:${inline.mimeType};base64,${inline.data}`,
            restoredByAi: true,
            modelUsed: model,
          };
        }
        const snake = part.inline_data ?? null;
        if (snake?.data && snake.mime_type?.startsWith("image/")) {
          return {
            enhancedDataUrl: `data:${snake.mime_type};base64,${snake.data}`,
            restoredByAi: true,
            modelUsed: model,
          };
        }
      }

      lastReason = `${model} returned no image bytes`;
    } catch (err) {
      lastReason =
        err instanceof Error ? err.message : "Nano Banana request failed";
    }
  }

  return {
    enhancedDataUrl: null,
    restoredByAi: false,
    modelUsed: null,
    fallbackReason: lastReason,
  };
}

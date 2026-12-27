const RETRY_DELAYS_MS = [1500, 3000];
const DEFAULT_FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isUnavailableError(status: number, bodyText: string): boolean {
  if (status === 503) return true;
  if (status >= 500 && /\bUNAVAILABLE\b/i.test(bodyText)) return true;
  return false;
}

function stripThinkingConfig(
  payload: Record<string, unknown>
): Record<string, unknown> | null {
  const genConfig = payload.generationConfig;
  if (!genConfig || typeof genConfig !== "object") return null;
  const gc = genConfig as Record<string, unknown>;
  if (!("thinkingConfig" in gc)) return null;
  const rest = { ...gc };
  delete rest.thinkingConfig;
  return {
    ...payload,
    generationConfig: rest,
  };
}

export interface GeminiCallResult {
  response: Response;
  modelUsed: string;
  attempts: number;
}

export async function callGeminiWithRetryAndFallback(params: {
  apiKey: string;
  primaryModel: string;
  fallbackModels?: string[];
  body: Record<string, unknown>;
}): Promise<GeminiCallResult> {
  const envFallback = process.env.GEMINI_FALLBACK_MODEL?.trim();
  const candidates = [
    params.primaryModel,
    ...(envFallback ? [envFallback] : []),
    ...(params.fallbackModels ?? DEFAULT_FALLBACK_MODELS),
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  let lastResponse: Response | null = null;
  let lastModel = params.primaryModel;
  let totalAttempts = 0;

  for (let mIdx = 0; mIdx < candidates.length; mIdx++) {
    const model = candidates[mIdx];
    const isPrimary = mIdx === 0;
    const maxRetries = isPrimary ? RETRY_DELAYS_MS.length : 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      params.apiKey
    )}`;

    let requestBody = params.body;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      totalAttempts += 1;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });

      if (response.ok) {
        return { response, modelUsed: model, attempts: totalAttempts };
      }

      const previewText = await response.clone().text().catch(() => "");
      lastResponse = response;
      lastModel = model;

      // If thinkingConfig is unsupported by this model, strip it and retry once immediately
      if (response.status === 400 && /thinking/i.test(previewText)) {
        const stripped = stripThinkingConfig(requestBody);
        if (stripped) {
          console.warn(
            `Gemini ${model} rejected thinkingConfig (400); retrying without it.`
          );
          requestBody = stripped;
          totalAttempts += 1;
          const retryRes = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(requestBody),
          });
          if (retryRes.ok) {
            return {
              response: retryRes,
              modelUsed: model,
              attempts: totalAttempts,
            };
          }
          const retryText = await retryRes.clone().text().catch(() => "");
          lastResponse = retryRes;
          if (!isUnavailableError(retryRes.status, retryText)) {
            if (retryRes.status === 404 && !isPrimary) break;
            return {
              response: retryRes,
              modelUsed: model,
              attempts: totalAttempts,
            };
          }
        }
      }

      if (isUnavailableError(response.status, previewText)) {
        if (attempt < maxRetries) {
          const delayMs = RETRY_DELAYS_MS[attempt] ?? 1500;
          console.warn(
            `Gemini ${model} returned ${response.status} UNAVAILABLE (attempt ${attempt + 1}/${maxRetries + 1}); retrying in ${delayMs}ms...`
          );
          await sleep(delayMs);
          continue;
        }

        if (mIdx < candidates.length - 1) {
          console.warn(
            `Gemini ${model} still unavailable (${response.status}) after ${maxRetries + 1} attempts; falling back to ${candidates[mIdx + 1]}...`
          );
          break;
        }
      }

      // Skip retired/unavailable fallback model names on 404
      if (!isPrimary && response.status === 404 && mIdx < candidates.length - 1) {
        console.warn(
          `Fallback model ${model} returned 404; trying ${candidates[mIdx + 1]}...`
        );
        break;
      }

      return { response, modelUsed: model, attempts: totalAttempts };
    }
  }

  return {
    response: lastResponse!,
    modelUsed: lastModel,
    attempts: totalAttempts,
  };
}

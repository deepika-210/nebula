import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  DEFAULT_TEMPLATES_FALLBACK,
  type DynamicTemplate,
} from "@/lib/defaultTemplates";

const OLLAMA_HOST = (
  process.env.OLLAMA_HOST || "http://localhost:11434"
).replace(/\/+$/, "");
const OLLAMA_TAGS_URL =
  process.env.OLLAMA_TAGS_URL || `${OLLAMA_HOST}/api/tags`;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const LLM_PROVIDER = (process.env.LLM_PROVIDER || "auto").trim().toLowerCase();

let cachedStore: {
  path: string;
  mtimeMs: number;
  templates: DynamicTemplate[];
} | null = null;

async function readTemplatesStore(): Promise<{
  templates: DynamicTemplate[];
  source: string;
}> {
  const candidates = [
    path.resolve(process.cwd(), "..", "templates", "store.json"),
    path.resolve(process.cwd(), "templates", "store.json"),
  ];

  for (const candidate of candidates) {
    try {
      const st = await fs.stat(/*turbopackIgnore: true*/ candidate);
      if (
        cachedStore &&
        cachedStore.path === candidate &&
        cachedStore.mtimeMs === st.mtimeMs
      ) {
        return {
          templates: cachedStore.templates,
          source: "templates/store.json",
        };
      }
      const raw = await fs.readFile(/*turbopackIgnore: true*/ candidate, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const templates = parsed as DynamicTemplate[];
        cachedStore = { path: candidate, mtimeMs: st.mtimeMs, templates };
        return {
          templates,
          source: "templates/store.json",
        };
      }
    } catch {
      // Try next candidate path
    }
  }

  return {
    templates: DEFAULT_TEMPLATES_FALLBACK,
    source: "templates/store.json (snapshot)",
  };
}

async function checkOllamaStatus(): Promise<{
  running: boolean;
  active_engine: "ollama" | "gemini" | "offline";
  gemini_configured: boolean;
  gemini_model: string;
  url: string;
  models: string[];
  message: string;
}> {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    const res = await fetch(OLLAMA_TAGS_URL, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      models?: Array<{ name?: string }>;
    };
    const models = (body.models ?? [])
      .map((m) => m.name)
      .filter((n): n is string => Boolean(n));
    return {
      running: true,
      active_engine: "ollama",
      gemini_configured: geminiConfigured,
      gemini_model: GEMINI_MODEL,
      url: OLLAMA_TAGS_URL,
      models,
      message: `Ollama online (${models.length} model${models.length === 1 ? "" : "s"} available).`,
    };
  } catch {
    if (
      geminiConfigured &&
      (LLM_PROVIDER === "auto" || LLM_PROVIDER === "gemini")
    ) {
      return {
        running: false,
        active_engine: "gemini",
        gemini_configured: true,
        gemini_model: GEMINI_MODEL,
        url: OLLAMA_TAGS_URL,
        models: [],
        message: `Ollama offline — Gemini fallback ready (${GEMINI_MODEL}).`,
      };
    }
    return {
      running: false,
      active_engine: "offline",
      gemini_configured: geminiConfigured,
      gemini_model: GEMINI_MODEL,
      url: OLLAMA_TAGS_URL,
      models: [],
      message:
        "Ollama is not running — skipping draft generation; ACTIVE templates continue to work.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const [{ templates, source }, ollama] = await Promise.all([
    readTemplatesStore(),
    checkOllamaStatus(),
  ]);

  const activeCount = templates.filter(
    (t) => t.status?.toUpperCase() === "ACTIVE"
  ).length;
  const draftCount = templates.filter(
    (t) => t.status?.toUpperCase() === "DRAFT"
  ).length;
  const totalReuses = templates.reduce(
    (sum, t) => sum + (Number(t.reused_count) || 0),
    0
  );

  return NextResponse.json(
    {
      templates,
      source,
      summary: {
        total: templates.length,
        active: activeCount,
        draft: draftCount,
        totalReuses,
      },
      ollama,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

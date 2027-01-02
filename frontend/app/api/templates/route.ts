import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

export interface DynamicTemplateRule {
  source_label: string;
  type: "string" | "number" | "date";
}

export interface DynamicTemplate {
  template_id: string;
  status: "DRAFT" | "ACTIVE";
  headings: string[];
  labels: string[];
  field_rules: Record<string, DynamicTemplateRule>;
  layout_signature: string;
  created_from: string;
  reused_count: number;
  created_at: string;
  approved_at?: string;
}

const OLLAMA_TAGS_URL =
  process.env.OLLAMA_TAGS_URL || "http://localhost:11434/api/tags";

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
      const raw = await fs.readFile(/*turbopackIgnore: true*/ candidate, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return {
          templates: parsed as DynamicTemplate[],
          source: "templates/store.json",
        };
      }
    } catch {
      // Try next candidate path
    }
  }

  return { templates: [], source: "unavailable" };
}

async function checkOllamaStatus(): Promise<{
  running: boolean;
  url: string;
  models: string[];
  message: string;
}> {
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
      url: OLLAMA_TAGS_URL,
      models,
      message: `Ollama online (${models.length} model${models.length === 1 ? "" : "s"} available).`,
    };
  } catch {
    return {
      running: false,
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

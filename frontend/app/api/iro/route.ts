import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { computeKpis, readAllRecords } from "@/lib/db";
import { connectToDatabase } from "@/lib/mongodb";
import { ReviewModel } from "@/models/Review";
import { MODALITY_BLUEPRINTS } from "@/lib/modalityBlueprints";
import {
  answerIroQuery,
  type IroKnowledgeBase,
  type IroLiveMetrics,
  type IroSavedReview,
} from "@/lib/iroKnowledge";

const DATA_DIR = path.join(process.cwd(), "data");
const KNOWLEDGE_FILE = path.join(DATA_DIR, "iro_knowledge.json");
const MODALITIES_FILE = path.join(DATA_DIR, "modalities.json");
const MODEL = "gemini-3.5-flash-lite";

function readJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

async function getLiveSnapshot(): Promise<{
  knowledge: IroKnowledgeBase | null;
  liveMetrics: IroLiveMetrics;
}> {
  const knowledge = readJson<IroKnowledgeBase>(KNOWLEDGE_FILE);
  const modalities = readJson<unknown[]>(MODALITIES_FILE);

  let records: Awaited<ReturnType<typeof readAllRecords>> = [];
  let reviews: IroSavedReview[] = [];
  try {
    await connectToDatabase();
    const [dbRecords, dbReviews] = await Promise.all([
      readAllRecords(),
      ReviewModel.find({}).sort({ createdAt: -1 }).lean<Record<string, unknown>[]>(),
    ]);
    records = dbRecords;
    reviews = dbReviews.map((doc) => ({
      overall: Number(doc.overall) || 0,
      accuracy: Number(doc.accuracy) || 0,
      usability: Number(doc.usability) || 0,
      comment: typeof doc.comment === "string" ? doc.comment : "",
      submittedAt: typeof doc.submittedAt === "string" ? doc.submittedAt : "",
    }));
  } catch (dbError) {
    console.error("MongoDB live metrics unavailable in /api/iro:", dbError);
  }

  const kpis = computeKpis(records);
  const avg = (nums: number[]) =>
    nums.length > 0
      ? Number((nums.reduce((sum, n) => sum + n, 0) / nums.length).toFixed(1))
      : null;

  const latestRecord = records.length > 0 ? records[0] : null;

  return {
    knowledge,
    liveMetrics: {
      totalProcessed: kpis.totalProcessed,
      completedCount: records.filter((r) => r.status === "Completed").length,
      failedCount: records.filter((r) => r.status === "Failed").length,
      imageCount: records.filter((r) => r.category === "Images").length,
      audioCount: records.filter((r) => r.category === "Audio").length,
      documentCount: records.filter((r) => r.category === "Documents").length,
      avgAccuracy: kpis.overallAccuracy,
      avgProcessingTime: kpis.avgProcessingTime,
      modalityBlueprintsCount: Array.isArray(modalities)
        ? modalities.length
        : (knowledge?.dataTypes.totalModalities ?? MODALITY_BLUEPRINTS.length),
      lastProcessedFile: latestRecord?.fileName ?? null,
      lastProcessedAt: latestRecord?.createdAt ?? null,
      reviewsCount: reviews.length,
      avgReviewOverall: avg(reviews.map((r) => Number(r.overall) || 0)),
      avgReviewAccuracy: avg(reviews.map((r) => Number(r.accuracy) || 0)),
      avgReviewUsability: avg(reviews.map((r) => Number(r.usability) || 0)),
    },
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      message?: string;
      localReviews?: IroSavedReview[];
    };
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) {
      return NextResponse.json(
        { error: "message is required." },
        { status: 400 }
      );
    }

    const localReviews = Array.isArray(body.localReviews)
      ? body.localReviews
      : [];
    const { knowledge, liveMetrics } = await getLiveSnapshot();
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (!apiKey || !knowledge) {
      return NextResponse.json({
        reply: answerIroQuery(message, knowledge, liveMetrics, localReviews),
        source: "knowledge_base",
        liveMetrics,
      });
    }

    const systemPrompt = [
      "You are Iro, the concise, accurate AI assistant for NEXORA (Turn Any Input into Intelligence — NEBULA Problem Statement).",
      "Answer strictly from the provided JSON knowledge base and live metrics below.",
      "Never invent fake scan counts, ratings, or benchmarks. If a metric is null or 0, state that honestly.",
      "Keep answers clear, structured with short bullets when helpful, and under 140 words.",
      "",
      `LIVE METRICS:\n${JSON.stringify(liveMetrics)}`,
      `LOCAL REVIEWS COUNT: ${localReviews.length}`,
      `KNOWLEDGE BASE:\n${JSON.stringify(knowledge)}`,
    ].join("\n");

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;

    const geminiRes = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: message }] }],
      }),
    });

    if (!geminiRes.ok) {
      return NextResponse.json({
        reply: answerIroQuery(message, knowledge, liveMetrics, localReviews),
        source: "knowledge_base",
        liveMetrics,
      });
    }

    const payload = (await geminiRes.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const reply = payload.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim();

    if (!reply) {
      return NextResponse.json({
        reply: answerIroQuery(message, knowledge, liveMetrics, localReviews),
        source: "knowledge_base",
        liveMetrics,
      });
    }

    return NextResponse.json({
      reply,
      source: "gemini",
      liveMetrics,
    });
  } catch (error) {
    console.error("POST /api/iro failed:", error);
    const { knowledge, liveMetrics } = await getLiveSnapshot();
    return NextResponse.json({
      reply: answerIroQuery("", knowledge, liveMetrics, []),
      source: "knowledge_base",
      liveMetrics,
    });
  }
}

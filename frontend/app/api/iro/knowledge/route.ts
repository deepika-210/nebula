import fs from "node:fs";
import path from "node:path";
import { connection, NextResponse } from "next/server";
import { computeKpis, readAllRecords } from "@/lib/db";
import { connectToDatabase } from "@/lib/mongodb";
import { ReviewModel } from "@/models/Review";
import { MODALITY_BLUEPRINTS } from "@/lib/modalityBlueprints";
import type {
  IroKnowledgeBase,
  IroLiveMetrics,
  IroSavedReview,
} from "@/lib/iroKnowledge";

const DATA_DIR = path.join(process.cwd(), "data");
const KNOWLEDGE_FILE = path.join(DATA_DIR, "iro_knowledge.json");
const MODALITIES_FILE = path.join(DATA_DIR, "modalities.json");

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

export async function GET() {
  await connection();
  try {
    const knowledge = readJsonFile<IroKnowledgeBase>(KNOWLEDGE_FILE);
    if (!knowledge) {
      return NextResponse.json(
        { error: "iro_knowledge.json not found or invalid." },
        { status: 500 }
      );
    }

    const modalities = readJsonFile<unknown[]>(MODALITIES_FILE);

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
        submittedAt:
          typeof doc.submittedAt === "string" ? doc.submittedAt : "",
      }));
    } catch (dbError) {
      console.error("MongoDB live metrics unavailable in /api/iro/knowledge:", dbError);
    }

    const kpis = computeKpis(records);
    const avg = (values: number[]) =>
      values.length > 0
        ? Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(1))
        : null;

    const latestRecord = records.length > 0 ? records[0] : null;

    const liveMetrics: IroLiveMetrics = {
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
        : MODALITY_BLUEPRINTS.length,
      lastProcessedFile: latestRecord?.fileName ?? null,
      lastProcessedAt: latestRecord?.createdAt ?? null,
      reviewsCount: reviews.length,
      avgReviewOverall: avg(reviews.map((r) => Number(r.overall) || 0)),
      avgReviewAccuracy: avg(reviews.map((r) => Number(r.accuracy) || 0)),
      avgReviewUsability: avg(reviews.map((r) => Number(r.usability) || 0)),
    };

    return NextResponse.json(
      { knowledge, liveMetrics },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/iro/knowledge failed:", error);
    return NextResponse.json(
      { error: "Failed to load Iro knowledge base." },
      { status: 500 }
    );
  }
}

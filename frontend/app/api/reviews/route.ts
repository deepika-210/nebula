import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { ReviewModel } from "@/models/Review";
import type { IroSavedReview } from "@/lib/iroKnowledge";

export interface StoredReview extends IroSavedReview {
  id: string;
  author?: string;
}

function summarize(reviews: StoredReview[]) {
  if (reviews.length === 0) {
    return { count: 0, overall: null, accuracy: null, usability: null };
  }
  const avg = (nums: number[]) =>
    Number((nums.reduce((sum, n) => sum + n, 0) / nums.length).toFixed(1));
  return {
    count: reviews.length,
    overall: avg(reviews.map((r) => Number(r.overall) || 0)),
    accuracy: avg(reviews.map((r) => Number(r.accuracy) || 0)),
    usability: avg(reviews.map((r) => Number(r.usability) || 0)),
  };
}

function clampStar(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 5;
  return Math.min(5, Math.max(1, Math.round(num)));
}

function serializeReview(doc: Record<string, unknown>): StoredReview {
  return {
    id: String(doc.id ?? doc._id ?? ""),
    author: typeof doc.author === "string" && doc.author ? doc.author : undefined,
    overall: Number(doc.overall) || 5,
    accuracy: Number(doc.accuracy) || 5,
    usability: Number(doc.usability) || 5,
    comment: typeof doc.comment === "string" ? doc.comment : "",
    submittedAt:
      typeof doc.submittedAt === "string"
        ? doc.submittedAt
        : new Date().toISOString(),
  };
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export async function GET() {
  try {
    await connectToDatabase();
    const docs = await ReviewModel.find({})
      .sort({ createdAt: -1 })
      .lean<Record<string, unknown>[]>();
    const reviews = docs.map(serializeReview);
    return NextResponse.json(
      { reviews, averages: summarize(reviews) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/reviews failed:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to load reviews.") },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      overall?: number;
      accuracy?: number;
      usability?: number;
      comment?: string;
      author?: string;
    };

    const review: StoredReview = {
      id: `rev_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      author:
        typeof body.author === "string" && body.author.trim()
          ? body.author.trim().slice(0, 60)
          : undefined,
      overall: clampStar(body.overall),
      accuracy: clampStar(body.accuracy),
      usability: clampStar(body.usability),
      comment:
        typeof body.comment === "string"
          ? body.comment.trim().slice(0, 600)
          : "",
      submittedAt: new Date().toISOString(),
    };

    await connectToDatabase();
    await ReviewModel.create(review);

    const docs = await ReviewModel.find({})
      .sort({ createdAt: -1 })
      .lean<Record<string, unknown>[]>();
    const reviews = docs.map(serializeReview);

    return NextResponse.json(
      { review, reviews, averages: summarize(reviews) },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/reviews failed:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to save review.") },
      { status: 500 }
    );
  }
}

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { IroSavedReview } from "@/lib/iroKnowledge";

const DATA_DIR = path.join(process.cwd(), "data");
const REVIEWS_FILE = path.join(DATA_DIR, "reviews.json");

export interface StoredReview extends IroSavedReview {
  id: string;
  author?: string;
}

function ensureReviewsFile(): StoredReview[] {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(REVIEWS_FILE)) {
    fs.writeFileSync(REVIEWS_FILE, "[]", "utf8");
    return [];
  }
  try {
    const raw = fs.readFileSync(REVIEWS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredReview[]) : [];
  } catch {
    return [];
  }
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

export async function GET() {
  try {
    const reviews = ensureReviewsFile();
    return NextResponse.json(
      { reviews, averages: summarize(reviews) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/reviews failed:", error);
    return NextResponse.json(
      { error: "Failed to load reviews." },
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
      author: typeof body.author === "string" && body.author.trim() ? body.author.trim().slice(0, 60) : undefined,
      overall: clampStar(body.overall),
      accuracy: clampStar(body.accuracy),
      usability: clampStar(body.usability),
      comment:
        typeof body.comment === "string" ? body.comment.trim().slice(0, 600) : "",
      submittedAt: new Date().toISOString(),
    };

    const existing = ensureReviewsFile();
    const updated = [review, ...existing];
    fs.writeFileSync(REVIEWS_FILE, JSON.stringify(updated, null, 2), "utf8");

    return NextResponse.json(
      { review, reviews: updated, averages: summarize(updated) },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/reviews failed:", error);
    return NextResponse.json(
      { error: "Failed to save review." },
      { status: 500 }
    );
  }
}

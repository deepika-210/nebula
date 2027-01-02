import { connection, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import {
  computeCategoryCounts,
  computeKpis,
  createRecord,
  readAllRecords,
  type CreateRecordInput,
} from "@/lib/db";

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export async function GET() {
  await connection();
  try {
    const records = await readAllRecords();
    const kpis = computeKpis(records);
    const counts = computeCategoryCounts(records);
    return NextResponse.json(
      { records, kpis, counts },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("GET /api/records failed:", error);
    const message = getErrorMessage(
      error,
      "Failed to load records from database."
    );
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in with Google to save records." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as Partial<CreateRecordInput>;
    if (!body.fileName || typeof body.fileName !== "string") {
      return NextResponse.json(
        { error: "fileName is required." },
        { status: 400 }
      );
    }

    const record = await createRecord({
      id: body.id,
      fileName: body.fileName,
      mimeType: body.mimeType || "application/octet-stream",
      fileSize: typeof body.fileSize === "number" ? body.fileSize : 0,
      sizeLabel: body.sizeLabel,
      category: body.category,
      contentType: body.contentType,
      pipelineType: body.pipelineType,
      detectedType: body.detectedType || "other",
      isDocumentOrReceipt: Boolean(body.isDocumentOrReceipt),
      merchant: body.merchant ?? null,
      date: body.date ?? null,
      billNo: body.billNo ?? null,
      currency: body.currency ?? null,
      lineItems: body.lineItems ?? [],
      subtotal: body.subtotal ?? null,
      tax: body.tax ?? null,
      total: body.total ?? null,
      detectedIssues: body.detectedIssues ?? [],
      summary: body.summary || "Processed file.",
      qualityNotes: body.qualityNotes ?? null,
      accuracy: body.accuracy ?? null,
      processingTime:
        typeof body.processingTime === "number" ? body.processingTime : 0,
      status: body.status === "Failed" ? "Failed" : "Completed",
      availability: body.availability,
      compressedNote: body.compressedNote,
      originalImageUrl: body.originalImageUrl ?? null,
      enhancedImageUrl: body.enhancedImageUrl ?? null,
      enhancedBy: body.enhancedBy ?? null,
      audioUrl: body.audioUrl ?? null,
      durationSeconds:
        typeof body.durationSeconds === "number" ? body.durationSeconds : null,
      transcript: body.transcript ?? null,
      segments: Array.isArray(body.segments) ? body.segments : [],
      entities: body.entities ?? null,
      language: body.language ?? null,
      speakersCount:
        typeof body.speakersCount === "number" ? body.speakersCount : null,
      waveformPeaks: Array.isArray(body.waveformPeaks)
        ? body.waveformPeaks
        : [],
      extractedJson: body.extractedJson ?? {},
      userEmail: session.user.email ?? null,
    });

    const kpis = computeKpis(await readAllRecords());
    return NextResponse.json({ record, kpis }, { status: 201 });
  } catch (error) {
    console.error("POST /api/records failed:", error);
    const message = getErrorMessage(
      error,
      "Failed to save record to database."
    );
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

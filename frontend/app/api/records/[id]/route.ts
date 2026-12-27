import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import {
  computeKpis,
  deleteRecordById,
  getRecordById,
  readAllRecords,
  updateRecordById,
} from "@/lib/db";
import type { DbRecord } from "@/lib/recordTypes";

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const record = await getRecordById(id);
    if (!record) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }
    return NextResponse.json({ record });
  } catch (error) {
    console.error("GET /api/records/[id] failed:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to load record from database.") },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    let body: {
      enhancedImageUrl?: string | null;
      enhancedBy?: DbRecord["enhancedBy"];
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const updated = await updateRecordById(id, {
      enhancedImageUrl: body.enhancedImageUrl,
      enhancedBy: body.enhancedBy,
    });

    if (!updated) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }
    return NextResponse.json({ record: updated });
  } catch (error) {
    console.error("PATCH /api/records/[id] failed:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to update record in database.") },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in with Google." },
      { status: 401 }
    );
  }

  try {
    const { id } = await context.params;
    const deleted = await deleteRecordById(id);
    if (!deleted) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }
    const kpis = computeKpis(await readAllRecords());
    return NextResponse.json({ deleted: true, kpis });
  } catch (error) {
    console.error("DELETE /api/records/[id] failed:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to delete record from database.") },
      { status: 500 }
    );
  }
}

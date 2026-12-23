import { NextResponse } from "next/server";
import {
  computeKpis,
  deleteRecordById,
  getRecordById,
  readAllRecords,
  updateRecordById,
} from "@/lib/db";
import type { DbRecord } from "@/lib/recordTypes";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const record = getRecordById(id);
  if (!record) {
    return NextResponse.json({ error: "Record not found." }, { status: 404 });
  }
  return NextResponse.json({ record });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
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

  const updated = updateRecordById(id, {
    enhancedImageUrl: body.enhancedImageUrl,
    enhancedBy: body.enhancedBy,
  });

  if (!updated) {
    return NextResponse.json({ error: "Record not found." }, { status: 404 });
  }
  return NextResponse.json({ record: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deleted = deleteRecordById(id);
  if (!deleted) {
    return NextResponse.json({ error: "Record not found." }, { status: 404 });
  }
  const kpis = computeKpis(readAllRecords());
  return NextResponse.json({ deleted: true, kpis });
}

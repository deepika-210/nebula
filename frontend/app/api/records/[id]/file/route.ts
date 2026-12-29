import { NextResponse } from "next/server";
import {
  getRecordById,
  getRecordPdfById,
  MAX_STORED_PDF_BYTES,
  saveRecordPdfById,
} from "@/lib/db";

function safeHeaderFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "document.pdf";
}

function hasPdfMagicBytes(buf: Buffer): boolean {
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const pdf = await getRecordPdfById(id);
    if (!pdf) {
      return NextResponse.json(
        { error: "Original PDF file is not stored for this record." },
        { status: 404 }
      );
    }

    const safeName = safeHeaderFileName(
      pdf.fileName.toLowerCase().endsWith(".pdf")
        ? pdf.fileName
        : `${pdf.fileName}.pdf`
    );

    return new NextResponse(new Uint8Array(pdf.data), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Content-Length": String(pdf.data.length),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("GET /api/records/[id]/file failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to stream original PDF file.",
      },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const existing = await getRecordById(id);
    if (!existing) {
      return NextResponse.json({ error: "Record not found." }, { status: 404 });
    }

    const contentType = request.headers.get("content-type") || "";
    let pdfBuffer: Buffer;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "PDF file field is required." },
          { status: 400 }
        );
      }
      pdfBuffer = Buffer.from(await file.arrayBuffer());
    } else {
      pdfBuffer = Buffer.from(await request.arrayBuffer());
    }

    if (pdfBuffer.length === 0) {
      return NextResponse.json(
        { error: "Uploaded PDF file is empty (0 bytes)." },
        { status: 400 }
      );
    }

    if (pdfBuffer.length > MAX_STORED_PDF_BYTES) {
      return NextResponse.json(
        {
          error: `PDF exceeds inline storage limit (${Math.round(MAX_STORED_PDF_BYTES / (1024 * 1024))} MB max).`,
        },
        { status: 413 }
      );
    }

    if (!hasPdfMagicBytes(pdfBuffer)) {
      return NextResponse.json(
        { error: "Uploaded file is not a valid PDF (%PDF- signature missing)." },
        { status: 400 }
      );
    }

    const saved = await saveRecordPdfById(id, pdfBuffer);
    if (!saved) {
      return NextResponse.json(
        { error: "Could not save PDF bytes to database." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      hasOriginalPdf: true,
      fileUrl: `/api/records/${encodeURIComponent(id)}/file`,
    });
  } catch (error) {
    console.error("PUT /api/records/[id]/file failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to store original PDF file.",
      },
      { status: 500 }
    );
  }
}

import { NextResponse } from "next/server";
import { restoreImageWithNanoBanana } from "@/lib/nanoBanana";

interface EnhanceRequestBody {
  imageDataUrl?: string;
  mimeType?: string;
}

export async function POST(request: Request) {
  let body: EnhanceRequestBody;
  try {
    body = (await request.json()) as EnhanceRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  if (!body.imageDataUrl || typeof body.imageDataUrl !== "string") {
    return NextResponse.json(
      { error: "imageDataUrl is required." },
      { status: 400 }
    );
  }

  const result = await restoreImageWithNanoBanana({
    imageDataUrl: body.imageDataUrl,
    mimeType: body.mimeType,
  });

  // Always return 200 with restoredByAi boolean so clients gracefully fall back to canvas enhancer
  return NextResponse.json(result);
}

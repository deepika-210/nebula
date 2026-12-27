import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  MODALITY_BLUEPRINTS,
  type ModalityBlueprint,
} from "@/lib/modalityBlueprints";

const MODALITIES_FILE = path.join(process.cwd(), "data", "modalities.json");

function loadModalitiesReadOnly(): ModalityBlueprint[] {
  try {
    if (fs.existsSync(MODALITIES_FILE)) {
      const raw = fs.readFileSync(MODALITIES_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as ModalityBlueprint[];
      }
    }
  } catch {
    // Fall back to static TypeScript blueprint definitions
  }
  return MODALITY_BLUEPRINTS;
}

export async function GET() {
  return NextResponse.json({ modalities: loadModalitiesReadOnly() });
}

import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  MODALITY_BLUEPRINTS,
  type ModalityBlueprint,
} from "@/lib/modalityBlueprints";

const DATA_DIR = path.join(process.cwd(), "data");
const MODALITIES_FILE = path.join(DATA_DIR, "modalities.json");

function ensureModalitiesSeed(): ModalityBlueprint[] {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(MODALITIES_FILE)) {
    fs.writeFileSync(
      MODALITIES_FILE,
      JSON.stringify(MODALITY_BLUEPRINTS, null, 2),
      "utf8"
    );
    return MODALITY_BLUEPRINTS;
  }
  try {
    const raw = fs.readFileSync(MODALITIES_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as ModalityBlueprint[];
    }
  } catch {
    // Re-seed if file was corrupted
  }
  fs.writeFileSync(
    MODALITIES_FILE,
    JSON.stringify(MODALITY_BLUEPRINTS, null, 2),
    "utf8"
  );
  return MODALITY_BLUEPRINTS;
}

export async function GET() {
  try {
    const modalities = ensureModalitiesSeed();
    return NextResponse.json({ modalities });
  } catch (error) {
    console.error("GET /api/modalities failed:", error);
    return NextResponse.json({ modalities: MODALITY_BLUEPRINTS });
  }
}

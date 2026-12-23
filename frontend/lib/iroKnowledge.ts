export interface IroRouteInfo {
  path: string;
  purpose: string;
}

export interface IroTeamMember {
  name: string;
  role: string;
  focus: string;
  skills: string[];
}

export interface IroProjectInfo {
  name: string;
  subtitle: string;
  problemStatement: string;
  summary: string;
  mission: string;
  routes: IroRouteInfo[];
  team: IroTeamMember[];
}

export interface IroDataTypeCategory {
  id: string;
  name: string;
  modalities: string[];
  difficulties: string[];
}

export interface IroBenchmarkDataset {
  name: string;
  description: string;
}

export interface IroDataTypes {
  totalModalities: number;
  categories: IroDataTypeCategory[];
  benchmarkDatasets: IroBenchmarkDataset[];
}

export interface IroModalitySkills {
  category: string;
  modalities: string[];
  techniques: string[];
  skills: string[];
}

export interface IroTechStack {
  frontend: string[];
  backendApiRoutes: string[];
  aiModels: string[];
  databaseStorage: string[];
  languages: string[];
}

export interface IroWorkflowStep {
  step: string;
  title: string;
  detail: string;
}

export interface IroWorkflow {
  steps: IroWorkflowStep[];
  comparisonAndExport: string;
}

export interface IroGlossaryEntry {
  term: string;
  category: string;
  definition: string;
  purpose: string;
  whereUsed: string;
}

export interface IroInputLimitRow {
  category: string;
  extensions: string[];
  recommendedMaxMb: number;
  hardGuardrailMb: number;
}

export interface IroInputLimits {
  formatsByCategory: IroInputLimitRow[];
  blockedFormats: string[];
  oversizeProcedure: string[];
}

export interface IroLiveStatsConfig {
  recordsSource: string;
  modalitiesSource: string;
  knowledgeSource: string;
  reviewsStorageKey: string;
  trackedMetrics: string[];
  noHardcodedCountsNote: string;
}

export interface IroKnowledgeBase {
  schemaVersion: string;
  projectInfo: IroProjectInfo;
  dataTypes: IroDataTypes;
  skillsByModality: IroModalitySkills[];
  techStack: IroTechStack;
  workflow: IroWorkflow;
  backendGlossary: IroGlossaryEntry[];
  inputLimits: IroInputLimits;
  liveStatsConfig: IroLiveStatsConfig;
}

export interface IroSavedReview {
  overall: number;
  accuracy: number;
  usability: number;
  comment: string;
  submittedAt: string;
}

export interface IroLiveMetrics {
  totalProcessed: number;
  completedCount: number;
  failedCount: number;
  imageCount: number;
  audioCount: number;
  documentCount: number;
  avgAccuracy: number | null;
  avgProcessingTime: number | null;
  modalityBlueprintsCount: number;
  lastProcessedFile: string | null;
  lastProcessedAt: string | null;
  reviewsCount: number;
  avgReviewOverall: number | null;
  avgReviewAccuracy: number | null;
  avgReviewUsability: number | null;
}

export interface IroKnowledgeResponse {
  knowledge: IroKnowledgeBase;
  liveMetrics: IroLiveMetrics;
}

function summarizeReviews(reviews: IroSavedReview[]) {
  if (reviews.length === 0) {
    return {
      count: 0,
      overall: null,
      accuracy: null,
      usability: null,
    };
  }
  const avg = (values: number[]) =>
    Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(1));
  return {
    count: reviews.length,
    overall: avg(reviews.map((r) => Number(r.overall) || 0)),
    accuracy: avg(reviews.map((r) => Number(r.accuracy) || 0)),
    usability: avg(reviews.map((r) => Number(r.usability) || 0)),
  };
}

export function readLocalReviews(storageKey = "scanandspeak-feedback"): IroSavedReview[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as IroSavedReview[]) : [];
  } catch {
    return [];
  }
}

export function answerIroQuery(
  query: string,
  knowledge: IroKnowledgeBase | null,
  liveMetrics: IroLiveMetrics | null,
  localReviews: IroSavedReview[] = []
): string {
  const q = query.toLowerCase().trim();

  if (!knowledge) {
    return "I'm still loading the ScanAndSpeak knowledge base. Try asking again in a moment, or ask about our Receipt OCR, Audio STT, Tech Stack, or File Limits.";
  }

  // 1. Live Stats / Ratings / Reviews
  if (
    q.includes("stat") ||
    q.includes("metric") ||
    q.includes("how many") ||
    q.includes("total") ||
    q.includes("count") ||
    q.includes("rating") ||
    q.includes("review") ||
    q.includes("feedback") ||
    q.includes("score") ||
    q.includes("average") ||
    q.includes("avg")
  ) {
    const m = liveMetrics;
    const localSummary = summarizeReviews(localReviews);
    const reviewsCount =
      localSummary.count > 0 ? localSummary.count : (m?.reviewsCount ?? 0);
    const overall =
      localSummary.count > 0 ? localSummary.overall : (m?.avgReviewOverall ?? null);
    const accReview =
      localSummary.count > 0 ? localSummary.accuracy : (m?.avgReviewAccuracy ?? null);
    const uxReview =
      localSummary.count > 0 ? localSummary.usability : (m?.avgReviewUsability ?? null);

    if (!m) {
      return "Live database metrics are loading right now — open /feature-summary or /about to view real-time counts from records.json.";
    }

    const lines = [
      `Live ScanAndSpeak Stats (from records.json & modalities.json):`,
      `• Total files processed: ${m.totalProcessed} (${m.completedCount} completed, ${m.failedCount} failed)`,
      `• Split by type: ${m.imageCount} Images · ${m.audioCount} Audio · ${m.documentCount} Documents`,
      `• Avg. confidence / accuracy: ${m.avgAccuracy !== null ? `${m.avgAccuracy}%` : "No scored files yet"}`,
      `• Avg. processing time: ${m.avgProcessingTime !== null ? `${m.avgProcessingTime}s` : "No timed files yet"}`,
      `• Registered modality blueprints: ${m.modalityBlueprintsCount}`,
      m.lastProcessedFile
        ? `• Most recent file: ${m.lastProcessedFile}`
        : `• Most recent file: None uploaded yet`,
      reviewsCount > 0
        ? `• User reviews (${reviewsCount}): Overall ${overall}/5 · Accuracy ${accReview}/5 · Usability ${uxReview}/5`
        : `• User reviews: 0 submitted yet (you can leave one on /about)`,
    ];
    return lines.join("\n");
  }

  // 2. Specific Glossary Term Match
  const matchedGlossary = knowledge.backendGlossary.find((entry) => {
    const lowerTerm = entry.term.toLowerCase();
    const keywords = [
      lowerTerm,
      ...lowerTerm
        .replaceAll(/[()/+&,]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !["with", "from", "that", "into", "free"].includes(w)),
    ];
    return (
      q.includes("warpperspective") && lowerTerm.includes("warpperspective")
    ) ||
      (q.includes("contour") && lowerTerm.includes("contour")) ||
      (q.includes("otsu") && lowerTerm.includes("otsu")) ||
      (q.includes("adaptive") && lowerTerm.includes("adaptive")) ||
      (q.includes("binarization") && lowerTerm.includes("binarization")) ||
      (q.includes("deskew") && lowerTerm.includes("deskew")) ||
      (q.includes("decodeaudiodata") && lowerTerm.includes("decodeaudiodata")) ||
      (q.includes("diarization") && lowerTerm.includes("diarization")) ||
      (q.includes("entity") && lowerTerm.includes("entity")) ||
      (q.includes("429") && lowerTerm.includes("429")) ||
      (q.includes("fallback") && lowerTerm.includes("fallback")) ||
      ((q.includes("stt") || q.includes("verbatim")) && lowerTerm.includes("stt")) ||
      (q.includes("ocr") && lowerTerm.includes("ocr") && !q.includes("receipt") && !q.includes("track")) ||
      keywords.some((k) => k.length >= 8 && q.includes(k));
  });

  if (matchedGlossary && !q.includes("backend terms") && !q.includes("glossary")) {
    return [
      `${matchedGlossary.term} (${matchedGlossary.category}):`,
      matchedGlossary.definition,
      `• Purpose: ${matchedGlossary.purpose}`,
      `• Used in: ${matchedGlossary.whereUsed}`,
    ].join("\n");
  }

  // 3. Backend Glossary Overview
  if (
    q.includes("backend term") ||
    q.includes("glossary") ||
    q.includes("definition") ||
    q.includes("jargon") ||
    q.includes("explain")
  ) {
    const items = knowledge.backendGlossary
      .slice(0, 6)
      .map((g) => `• ${g.term}: ${g.purpose}`)
      .join("\n");
    return `Key Backend Terms in ScanAndSpeak:\n${items}\n\nAsk me about any specific term like "warpPerspective", "Otsu thresholding", "decodeAudioData", "diarization", or "429 fallback"!`;
  }

  // 4. File Formats, Size Limits & Oversize Procedure
  if (
    q.includes("limit") ||
    q.includes("size") ||
    q.includes("oversize") ||
    q.includes("25mb") ||
    q.includes("25 mb") ||
    q.includes("compress") ||
    q.includes("large file") ||
    q.includes("blocked") ||
    q.includes("exe") ||
    q.includes("format") ||
    q.includes("extension")
  ) {
    const limits = knowledge.inputLimits.formatsByCategory
      .map(
        (r) =>
          `• ${r.category}: ${r.extensions.join(", ")} (rec. ≤${r.recommendedMaxMb} MB, max ${r.hardGuardrailMb} MB)`
      )
      .join("\n");
    const steps = knowledge.inputLimits.oversizeProcedure.join("\n");
    return `Supported Formats & Size Limits:\n${limits}\n• Blocked: ${knowledge.inputLimits.blockedFormats.join(", ")}\n\nIf a file exceeds the limit:\n${steps}`;
  }

  // 5. Tech Stack / Languages / Database / API Routes
  if (
    q.includes("tech stack") ||
    q.includes("stack") ||
    q.includes("framework") ||
    q.includes("language") ||
    q.includes("database") ||
    q.includes("storage") ||
    q.includes("api route") ||
    q.includes("backend") ||
    q.includes("next.js") ||
    q.includes("recharts") ||
    q.includes("gemini")
  ) {
    const ts = knowledge.techStack;
    return [
      `ScanAndSpeak Tech Stack:`,
      `• Frontend: ${ts.frontend.slice(0, 5).join(", ")} + OpenCV.js & Web Audio API`,
      `• AI Models: Gemini 3.5 Flash-Lite (Vision OCR & Audio STT) + optional Nano Banana (with free OpenCV.js fallback)`,
      `• Backend Routes: /api/analyze, /api/enhance, /api/analyze-audio, /api/records, /api/modalities, /api/iro/knowledge`,
      `• Storage: local JSON (records.json, modalities.json, iro_knowledge.json) + frontend/data/uploads/`,
      `• Languages: ${ts.languages.join(", ")}`,
    ].join("\n");
  }

  // 6. Team / About ScanAndSpeak / NEBULA
  if (
    q.includes("about") ||
    q.includes("who") ||
    q.includes("team") ||
    q.includes("samar") ||
    q.includes("deepika") ||
    q.includes("priya") ||
    q.includes("nebula") ||
    q.includes("scanandspeak") ||
    q.includes("mission") ||
    q.includes("problem statement")
  ) {
    const p = knowledge.projectInfo;
    const teamLines = p.team
      .map((m) => `• ${m.name} — ${m.role}`)
      .join("\n");
    return `${p.name}: ${p.summary}\n\nProblem Statement: ${p.problemStatement}\n\nTeam ScanAndSpeak:\n${teamLines}`;
  }

  // 7. Skills & Techniques per Data Type
  if (
    q.includes("skill") ||
    q.includes("technique") ||
    q.includes("algorithm") ||
    q.includes("dataset") ||
    q.includes("cord") ||
    q.includes("chime") ||
    q.includes("benchmark") ||
    q.includes("difficult")
  ) {
    const skills = knowledge.skillsByModality
      .slice(0, 3)
      .map((s) => `• ${s.category}: ${s.techniques[0]}; ${s.techniques[1]}`)
      .join("\n");
    const datasets = knowledge.dataTypes.benchmarkDatasets
      .map((d) => `• ${d.name}`)
      .join("\n");
    return `Skills & Techniques by Modality:\n${skills}\n• Live Capture & Manual/CSV: getUserMedia, MediaRecorder, Ctrl+V paste, delimiter/schema validation\n\nBenchmark Datasets:\n${datasets}\n\nClick any card on /feature-summary for charts & full step-by-step diagnostics!`;
  }

  // 8. Audio track specific
  if (q.includes("audio") || q.includes("speech") || q.includes("voice") || q.includes("wav") || q.includes("mp3")) {
    const audio = knowledge.skillsByModality.find((s) =>
      s.category.toLowerCase().includes("audio")
    );
    return `Audio Speech-to-Text Track (${audio?.modalities.join(", ")}):\n${(audio?.techniques ?? [])
      .map((t) => `• ${t}`)
      .join("\n")}`;
  }

  // 9. Image / Receipt / OCR track specific
  if (q.includes("receipt") || q.includes("image") || q.includes("ocr") || q.includes("scan") || q.includes("jpg") || q.includes("png")) {
    const img = knowledge.skillsByModality.find((s) =>
      s.category.toLowerCase().includes("image")
    );
    return `Image & Receipt OCR Track (${img?.modalities.join(", ")}):\n${(img?.techniques ?? [])
      .map((t) => `• ${t}`)
      .join("\n")}`;
  }

  // 10. Workflow / End-to-End / Compare
  if (
    q.includes("how does") ||
    q.includes("workflow") ||
    q.includes("pipeline") ||
    q.includes("step") ||
    q.includes("compare") ||
    q.includes("before") ||
    q.includes("after") ||
    q.includes("export")
  ) {
    const steps = knowledge.workflow.steps
      .map((s) => `${s.step}. ${s.title}`)
      .join(" → ");
    return `End-to-End Workflow:\n${steps}\n\n${knowledge.workflow.comparisonAndExport}`;
  }

  // 11. Auth / Theme / Settings
  if (
    q.includes("login") ||
    q.includes("google") ||
    q.includes("oauth") ||
    q.includes("secure") ||
    q.includes("auth")
  ) {
    return "ScanAndSpeak uses Google OAuth 2.0 via NextAuth.js (/api/auth/[...nextauth]) with account selection enabled. Uploaded history stays locally inside frontend/data/. Click \"Sign in with Google\" in the top bar to authenticate.";
  }

  if (q.includes("dark") || q.includes("light") || q.includes("theme")) {
    return "Toggle between the bright white architectural grid (Light mode) and Dark mode anytime via the Settings gear icon in the top navigation bar. Your preference is saved in localStorage (nebula-theme).";
  }

  return "I'm IRO AI — powered by ScanAndSpeak's live knowledge base! Try asking about:\n• About ScanAndSpeak & Team\n• Tech Stack & API routes\n• Backend Terms (e.g. warpPerspective, Otsu, diarization, 429 fallback)\n• File Limits & oversize compression\n• Live Stats & ratings";
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  AudioLines,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Layers,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  ThumbsUp,
  Users,
} from "lucide-react";
import type { DbRecord, WorkspaceKpis } from "@/lib/recordTypes";

const TEAM_MEMBERS = [
  {
    name: "Priya",
    initials: "PR",
    role: "Audio DSP & Speech-to-Text Lead",
    bio: "Architected the live audio ingestion pipeline, dynamic Web Audio API waveform decoding, verbatim transcription, and entity extraction.",
    skills: [
      "Audio DSP",
      "Web Audio API",
      "Speech-to-Text",
      "Diarization",
      "Entity Extraction",
    ],
    avatarClass:
      "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300",
  },
  {
    name: "Deepika",
    initials: "DP",
    role: "Vision OCR & Document Pipeline Lead",
    bio: "Designed the receipt scanning workflow, perspective warp flattening, adaptive background cleanup, and structured document layout extraction.",
    skills: [
      "Computer Vision",
      "OpenCV.js",
      "OCR",
      "Image Preprocessing",
      "Document Layouts",
    ],
    avatarClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  {
    name: "Samar Varshney",
    initials: "SV",
    role: "Project Lead & Full-Stack Architecture",
    bio: "Led the NEXORA architecture, Next.js workspace, Gemini API integrations, OpenCV.js scanning workflow, and MongoDB Atlas persistence.",
    skills: [
      "Next.js",
      "TypeScript",
      "Gemini API",
      "OpenCV.js",
      "Local Persistence",
    ],
    avatarClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300",
  },
];

const STANDOUT_FEATURES = [
  {
    title: "IRO AI Knowledge Assistant",
    description:
      "Full-screen cinematic assistant connected to NEXORA's live knowledge base, tech stack, and real-time processing stats.",
    icon: Bot,
    badgeClass:
      "border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-500/35 dark:bg-cyan-500/15 dark:text-cyan-300",
  },
  {
    title: "21+ Supported Input Formats",
    description:
      "Handles receipts, invoices, multi-page PDFs, blurred scans, CSV tables, and audio recordings from a single workspace.",
    icon: Layers,
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  {
    title: "Before vs. After Verification",
    description:
      "Side-by-side raw document vs. crystal-clear restored preview with hover-to-pinpoint error lines and instant auto-corrections.",
    icon: Sparkles,
    badgeClass:
      "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-500/35 dark:bg-purple-500/15 dark:text-purple-300",
  },
  {
    title: "Dynamic Processing Pipeline",
    description:
      "Interactive 5-stage visual flowchart with glowing S-curved connectors adapting dynamically to every uploaded document's checks.",
    icon: GitBranch,
    badgeClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/35 dark:bg-blue-500/15 dark:text-blue-300",
  },
  {
    title: "Advanced Summary & Analytics",
    description:
      "Structured field extraction, math/GST cross-checks, confidence scoring, and one-click JSON, CSV, and Corrected PDF exports.",
    icon: FileSpreadsheet,
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
  },
  {
    title: "Smart Guardrails & Persistence",
    description:
      "Detects corrupted, empty, or oversized files gracefully, runs OpenCV.js restoration fallbacks, and saves records securely.",
    icon: ShieldCheck,
    badgeClass:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300",
  },
];

const BENCHMARK_DATASETS = [
  {
    title: "Naver Clova CORD-v2",
    href: "https://github.com/clovaai/cord",
    description:
      "1,000+ annotated physical receipt images for validating OCR readability, binarization, and deskew quality.",
    icon: FileText,
    iconWrap:
      "border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400",
  },
  {
    title: "CHiME-1 & Custom Speech Datasets",
    href: "https://www.chimechallenge.org/",
    description:
      "450+ clean and noisy audio recordings for benchmarking speech clarity, speaker diarization, and transcription.",
    icon: AudioLines,
    iconWrap:
      "border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-400",
  },
];

const INITIAL_ROADMAP = [
  {
    id: "rm-1",
    title: "Multi-language Hindi-English OCR Support",
    votes: 248,
  },
  {
    id: "rm-2",
    title: "Live Mobile Camera Batch Scanning",
    votes: 192,
  },
  {
    id: "rm-3",
    title: "Native Google Drive & Dropbox Auto-Sync",
    votes: 156,
  },
  {
    id: "rm-4",
    title: "DOCX / Word Invoice Structural Parsing",
    votes: 114,
  },
  {
    id: "rm-5",
    title: "LLM-based Invoice & Receipt Semantic Insights",
    votes: 88,
  },
];


export function AboutWorkspace() {
  const [records, setRecords] = useState<DbRecord[]>([]);
  const [kpis, setKpis] = useState<WorkspaceKpis>({
    totalProcessed: 0,
    avgProcessingTime: null,
    overallAccuracy: null,
  });

  const [roadmapVotes, setRoadmapVotes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const res = await fetch("/api/records", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          records: DbRecord[];
          kpis: WorkspaceKpis;
        };
        if (!active) return;
        setRecords(Array.isArray(data.records) ? data.records : []);
        if (data.kpis) setKpis(data.kpis);
      } catch {
        // Leave fallback counts clean
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, []);

  const workload = useMemo(() => {
    const imagesDocs = records.filter(
      (r) => r.category === "Images" || r.category === "Documents"
    ).length;
    const audio = records.filter((r) => r.category === "Audio").length;
    const total = imagesDocs + audio;
    if (total === 0) {
      return { imagesDocsPct: 0, audioPct: 0, usingBenchmark: true };
    }
    const imagesDocsPct = Math.round((imagesDocs / total) * 100);
    return {
      imagesDocsPct,
      audioPct: 100 - imagesDocsPct,
      usingBenchmark: false,
    };
  }, [records]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      {/* Header matching Light-Grid PDF Page 10 */}
      <div className="flex items-start gap-3.5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-blue-200 bg-blue-50 text-blue-600 shadow-xs dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400">
          <Users className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
            About Us &mdash; Team NEXORA
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
            The innovators, benchmarked datasets, and architecture behind
            NEXORA: Turn Any Input into Intelligence &mdash; turning messy receipts and noisy audio into verified
            structured data.
          </p>
        </div>
      </div>

      {/* 4-Column Stats Row */}
      <section className="nebula-card-grid grid grid-cols-2 divide-y divide-slate-200/80 overflow-hidden rounded-2xl border border-slate-200/90 md:grid-cols-4 md:divide-x md:divide-y-0 dark:divide-slate-800 dark:border-slate-700/80">
        <div className="px-5 py-5 text-center">
          <div className="flex items-center justify-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />3
          </div>
          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Team Members
          </p>
        </div>

        <div className="px-5 py-5 text-center">
          <div className="flex items-center justify-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            <Database className="h-5 w-5 text-purple-600 dark:text-purple-400" />
            2
          </div>
          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Core Benchmark Datasets
          </p>
        </div>

        <div className="px-5 py-5 text-center">
          <div className="flex items-center justify-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            <FileText className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            {kpis.totalProcessed}
          </div>
          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Files Processed (Local DB)
          </p>
        </div>

        <div className="px-5 py-5 text-center">
          <div className="flex items-center justify-center gap-2 text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
            <Target className="h-5 w-5" />
            {kpis.overallAccuracy !== null ? `${kpis.overallAccuracy}%` : "—"}
          </div>
          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg. Accuracy / Readability
          </p>
        </div>
      </section>

      {/* Meet Team NEXORA */}
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 dark:text-white">
          <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          Meet Team NEXORA
        </h2>

        <div className="focus-group grid grid-cols-1 gap-5 md:grid-cols-3">
          {TEAM_MEMBERS.map((member) => (
            <article
              key={member.name}
              className="nebula-card-grid flex flex-col justify-between rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80"
            >
              <div>
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${member.avatarClass}`}
                  >
                    {member.initials}
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">
                      {member.name}
                    </h3>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {member.role}
                    </p>
                  </div>
                </div>
                <p className="mt-4 text-xs leading-relaxed text-slate-600 sm:text-[13px] dark:text-slate-300">
                  {member.bio}
                </p>
              </div>

              <div className="mt-5 flex flex-wrap gap-1.5">
                {member.skills.map((skill) => (
                  <span
                    key={skill}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Why NEXORA Stands Out */}
      <section className="space-y-4 pt-2">
        <div>
          <h2 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-cyan-700 md:text-2xl dark:text-cyan-400">
            <Sparkles className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            Why NEXORA Stands Out
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Built for speed, accuracy, and crystal-clear verification across
            messy real-world inputs.
          </p>
        </div>

        <div className="focus-group grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {STANDOUT_FEATURES.map((feat) => {
            const Icon = feat.icon;
            return (
              <article
                key={feat.title}
                className="nebula-card-grid flex flex-col gap-3 rounded-2xl border border-slate-200/90 p-5 dark:border-slate-700/80"
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border ${feat.badgeClass}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 sm:text-[15px] dark:text-white">
                    {feat.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 sm:text-[13px] dark:text-slate-300">
                    {feat.description}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Benchmarked Datasets & Workload Volume */}
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 dark:text-white">
          <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          Benchmarked Datasets &amp; Workload Volume
        </h2>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Core Benchmark Datasets */}
          <div className="nebula-card-grid space-y-3 rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Core Benchmark Datasets
            </h3>
            {BENCHMARK_DATASETS.map((ds) => {
              const Icon = ds.icon;
              return (
                <a
                  key={ds.title}
                  href={ds.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200/80 bg-white/90 p-4 transition-all hover:border-blue-300 hover:bg-blue-50/40 hover:shadow-sm dark:border-slate-700 dark:bg-slate-800/60 dark:hover:border-blue-500/50 dark:hover:bg-slate-800"
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${ds.iconWrap}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="inline-flex items-center gap-1 text-xs font-bold text-slate-900 transition-colors group-hover:text-blue-700 sm:text-sm dark:text-white dark:group-hover:text-blue-400">
                      {ds.title}
                      <ArrowRight className="h-3.5 w-3.5 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600 dark:group-hover:text-blue-400" />
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {ds.description}
                    </p>
                  </div>
                </a>
              );
            })}
          </div>

          {/* Total Workload Metric */}
          <div className="nebula-card-grid flex flex-col justify-between rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Total Workload Metric
              </h3>
              <p className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {kpis.totalProcessed}{" "}
                <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                  Files Processed in Local DB
                </span>
              </p>

              {/* Progress Split Bar */}
              <div className="mt-5 h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className="flex h-full w-full">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${workload.imagesDocsPct}%` }}
                  />
                  <div
                    className="h-full bg-purple-500 transition-all duration-300"
                    style={{ width: `${workload.audioPct}%` }}
                  />
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-blue-600" />
                  {workload.imagesDocsPct}% Receipts &amp; Documents
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-purple-500" />
                  {workload.audioPct}% Audio Recordings
                </span>
              </div>
              {workload.usingBenchmark && (
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Showing benchmark split until real files are uploaded to your
                  local database.
                </p>
              )}
            </div>

            <div className="mt-6">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Status: Local Persistence &amp; Schema Validation Active
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Future Roadmap & Link to Overview Reviews */}
      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 dark:text-white">
          <Star className="h-4 w-4 text-amber-500" />
          Future Roadmap &amp; Community Feedback
        </h2>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Future Roadmap & Recommendations */}
          <div className="nebula-card-grid rounded-2xl border border-slate-200/90 p-6 lg:col-span-2 dark:border-slate-700/80">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Future Roadmap &amp; Recommendations
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upcoming modules &amp; prioritized recommendations
            </p>

            <ul className="focus-group-subtle mt-4 space-y-2.5">
              {INITIAL_ROADMAP.map((item) => {
                const upvoted = Boolean(roadmapVotes[item.id]);
                const totalVotes = item.votes + (upvoted ? 1 : 0);
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/60"
                  >
                    <span className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
                      <Check className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                      {item.title}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setRoadmapVotes((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }))
                      }
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                        upvoted
                          ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:border-blue-200 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      }`}
                    >
                      <ThumbsUp className="h-3 w-3" />+{totalVotes}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Subtle link back to Overview #reviews */}
          <div className="nebula-card-grid flex flex-col items-start justify-between rounded-2xl border border-slate-200/90 p-6 dark:border-slate-700/80">
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-500 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
                <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
              </div>
              <h3 className="mt-4 text-sm font-bold text-slate-900 dark:text-white">
                Ratings &amp; Reviews Moved
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Share your evaluation scores and read recent community feedback
                directly on the Overview page. Every review saves to the local
                JSON database and updates Iro live.
              </p>
            </div>

            <Link
              href="/#reviews"
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
            >
              Rate NEXORA on Overview
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

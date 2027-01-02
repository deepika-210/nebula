import Image from "next/image";
import Link from "next/link";
import { AudioLines, Columns2, ScanText } from "lucide-react";
import { OverviewWorkspace } from "@/components/OverviewWorkspace";
import { StartUploadingButton } from "@/components/StartUploadingButton";

const HOW_IT_WORKS_CARDS = [
  {
    href: "/uploading",
    title: "1. Receipt & Document Scanning (OCR)",
    description:
      "OpenCV.js crops, deskews, and cleans noisy photos while Gemini Vision extracts merchant, items, and totals.",
    icon: ScanText,
    iconWrapClass:
      "border-blue-200 bg-blue-50/90 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400",
    hoverBorderClass: "hover:border-blue-300 dark:hover:border-blue-500/50",
  },
  {
    href: "/uploading",
    title: "2. Audio Speech-to-Text",
    description:
      "Web Audio API renders the real waveform while Gemini STT generates verbatim transcripts and spoken entities.",
    icon: AudioLines,
    iconWrapClass:
      "border-purple-200 bg-purple-50/90 text-purple-600 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-400",
    hoverBorderClass:
      "hover:border-purple-300 dark:hover:border-purple-500/50",
  },
  {
    href: "/feature-summary",
    title: "3. Side-by-Side Verification & Export",
    description:
      "Inspect Before vs. After results in real time and export clean PNG, JSON, TXT, or CSV files in one click.",
    icon: Columns2,
    iconWrapClass:
      "border-emerald-200 bg-emerald-50/90 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400",
    hoverBorderClass:
      "hover:border-emerald-300 dark:hover:border-emerald-500/50",
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center px-4 py-8 sm:px-6 sm:py-14 lg:px-8">
      {/* Clean, proportional NEXORA logo */}
      <div className="mb-4 rounded-3xl border border-blue-100 bg-white px-5 py-3.5 shadow-[0_14px_38px_-10px_rgba(37,99,235,0.2)] sm:mb-5 sm:px-6 sm:py-4 dark:border-slate-700/80 dark:shadow-[0_16px_42px_-12px_rgba(59,130,246,0.3)]">
        <Image
          src="/nexora-logo.png"
          alt="NEXORA — Turn Any Input into Intelligence"
          width={1408}
          height={782}
          priority
          className="h-auto w-48 object-contain sm:w-72"
        />
      </div>

      {/* Main Hero Heading */}
      <h1 className="max-w-4xl text-center text-[28px] leading-[1.18] font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:text-[46px] lg:leading-[1.15] dark:text-white">
        Turn Any Input into Intelligence
      </h1>

      {/* Subheadline */}
      <p className="mt-3.5 max-w-2xl text-center text-[15px] leading-relaxed font-medium text-slate-600 sm:mt-4 sm:text-[18px] dark:text-slate-300">
        Unified dual-track AI by NEXORA that transforms blurry scans, crumpled
        bills, and noisy recordings into verified, structured outputs.
      </p>

      {/* Primary Action CTAs */}
      <div className="focus-group-subtle mt-6 flex w-full flex-col items-stretch justify-center gap-3 sm:mt-7 sm:w-auto sm:flex-row sm:items-center">
        <StartUploadingButton className="w-full sm:w-auto" />
        <Link
          href="/feature-summary"
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-xs transition-colors hover:border-blue-300 hover:text-blue-700 sm:w-auto dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          Explore Features &amp; Summary
        </Link>
      </div>

      {/* Live Stats Strip → Week 2 Verification → How It Works → Before vs. After Showcase → Ratings & Reviews (#reviews) */}
      <OverviewWorkspace>
        <section aria-label="How NEXORA Works" className="mt-10 w-full sm:mt-12">
          <div className="mb-5 text-center sm:mb-6">
            <h2 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-white">
              How NEXORA Works
            </h2>
            <p className="mt-1 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
              Three clear steps from raw capture to export-ready data.
            </p>
          </div>

          <div className="focus-group grid w-full grid-cols-1 gap-4 sm:gap-5 md:grid-cols-3">
            {HOW_IT_WORKS_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.title}
                  href={card.href}
                  className={`nebula-card-grid group flex flex-col items-center rounded-2xl border border-slate-200/90 px-5 py-6 text-center sm:px-6 sm:py-7 dark:border-slate-700/80 ${card.hoverBorderClass}`}
                >
                  <div
                    className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border shadow-xs transition-transform duration-200 group-hover:scale-105 ${card.iconWrapClass}`}
                  >
                    <Icon className="h-7 w-7 stroke-[1.7]" />
                  </div>

                  <h3 className="text-[15.5px] font-bold tracking-tight text-slate-900 dark:text-white">
                    {card.title}
                  </h3>

                  <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {card.description}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>
      </OverviewWorkspace>
    </div>
  );
}

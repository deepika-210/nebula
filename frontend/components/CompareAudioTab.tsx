"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  AlertTriangle,
  AudioLines,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Pause,
  Play,
  Table2,
  Volume2,
} from "lucide-react";
import type { DbRecord } from "@/lib/recordTypes";
import { triggerFileDownload } from "@/lib/compareData";
import { decodeAudioWaveform, formatAudioTime } from "@/lib/audioUtils";

export function CompareAudioTab({ record }: { record: DbRecord }) {
  const audioRef = useRef<HTMLAudioElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(record.durationSeconds ?? 0);
  const [peaks, setPeaks] = useState<number[]>(
    Array.isArray(record.waveformPeaks) ? record.waveformPeaks : []
  );
  const [waveformStatus, setWaveformStatus] = useState<
    "ready" | "loading" | "unavailable"
  >(
    Array.isArray(record.waveformPeaks) && record.waveformPeaks.length > 0
      ? "ready"
      : record.audioUrl
        ? "loading"
        : "unavailable"
  );
  const [dataView, setDataView] = useState<"structured" | "json">("structured");
  const [copied, setCopied] = useState(false);

  // Decode real waveform via Web Audio API if not already stored on the record
  useEffect(() => {
    if (peaks.length > 0 || !record.audioUrl) return;
    let active = true;

    async function loadWaveform() {
      try {
        const res = await fetch(record.audioUrl!);
        if (!res.ok) throw new Error("Failed to fetch audio file");
        const buffer = await res.arrayBuffer();
        const decoded = await decodeAudioWaveform(buffer, 72);
        if (!active) return;
        setPeaks(decoded.peaks);
        if (decoded.durationSeconds > 0) {
          setDuration(decoded.durationSeconds);
        }
        setWaveformStatus("ready");
      } catch {
        if (active) setWaveformStatus("unavailable");
      }
    }

    void loadWaveform();
    return () => {
      active = false;
    };
  }, [peaks.length, record.audioUrl]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !record.audioUrl) return;

    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (event: ReactMouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    el.currentTime = pct * duration;
    setCurrentTime(el.currentTime);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const segments = Array.isArray(record.segments) ? record.segments : [];
  const transcriptText =
    record.transcript ||
    (segments.length > 0
      ? segments.map((s) => `[${s.start} – ${s.end}] ${s.speaker}: ${s.text}`).join("\n")
      : "");

  const entities = record.entities ?? null;
  const entityEntries = entities
    ? ([
        { label: "Merchant", value: entities.merchant },
        { label: "Person Name", value: entities.personName },
        { label: "Date", value: entities.date },
        { label: "Order ID", value: entities.orderId },
        { label: "Total", value: entities.total },
        { label: "Email", value: entities.email },
        { label: "Phone", value: entities.phone },
        {
          label: "Items Mentioned",
          value:
            entities.items && entities.items.length > 0
              ? entities.items.join(", ")
              : null,
        },
      ].filter((e) => Boolean(e.value)) as Array<{ label: string; value: string }>)
    : [];

  const jsonPayload = JSON.stringify(
    Object.keys(record.extractedJson || {}).length > 0
      ? record.extractedJson
      : {
          id: record.id,
          fileName: record.fileName,
          durationSeconds: duration || null,
          language: record.language ?? null,
          speakersCount: record.speakersCount ?? null,
          transcript: record.transcript ?? null,
          segments,
          entities,
          summary: record.summary,
          accuracy: record.accuracy,
        },
    null,
    2
  );

  const handleCopyTxt = async () => {
    try {
      await navigator.clipboard.writeText(transcriptText || record.summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="space-y-6">
      {/* Meta bar */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
        <span>
          {record.contentType} &bull; {record.sizeLabel} &bull;{" "}
          {record.pipelineType}
        </span>
        {record.language && (
          <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-300">
            {record.language}
          </span>
        )}
        {typeof record.speakersCount === "number" && record.speakersCount > 0 && (
          <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {record.speakersCount}{" "}
            {record.speakersCount === 1 ? "Speaker" : "Speakers"}
          </span>
        )}
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          Live Gemini Audio Analysis
        </span>
      </div>

      {/* Real Uploaded Audio Player + Web Audio API Waveform */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-purple-200/90 dark:border-purple-500/30">
        <div className="flex items-center justify-between border-b border-purple-200/70 bg-purple-50/60 px-5 py-2.5 dark:border-purple-500/20 dark:bg-purple-950/25">
          <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-purple-700 uppercase dark:text-purple-300">
            <AudioLines className="h-3.5 w-3.5" />
            Uploaded Audio Playback &amp; Real Waveform
          </span>
          <span className="font-mono text-[11px] font-semibold text-purple-700 dark:text-purple-300">
            {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
          </span>
        </div>

        <div className="p-5">
          {record.audioUrl ? (
            <>
              <audio
                ref={audioRef}
                src={record.audioUrl}
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const el = e.currentTarget;
                  if (Number.isFinite(el.duration) && el.duration > 0) {
                    setDuration(el.duration);
                  }
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onEnded={() => {
                  setIsPlaying(false);
                  setCurrentTime(0);
                }}
                onPause={() => setIsPlaying(false)}
                onPlay={() => setIsPlaying(true)}
                className="hidden"
              />

              {/* Real Dynamic Waveform */}
              <div
                onClick={handleSeek}
                role="slider"
                tabIndex={0}
                aria-label="Audio playback waveform scrubber"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration || 0)}
                aria-valuenow={Math.round(currentTime)}
                onKeyDown={(e) => {
                  const el = audioRef.current;
                  if (!el || !duration) return;
                  if (e.key === "ArrowRight") {
                    el.currentTime = Math.min(duration, el.currentTime + 5);
                  } else if (e.key === "ArrowLeft") {
                    el.currentTime = Math.max(0, el.currentTime - 5);
                  }
                }}
                className="flex h-32 cursor-pointer items-center gap-[3px] overflow-hidden rounded-xl border border-purple-100 bg-gradient-to-r from-cyan-50/50 via-white to-indigo-50/50 px-3.5 dark:border-purple-500/20 dark:from-slate-950/60 dark:via-slate-950/60 dark:to-indigo-950/30"
              >
                {waveformStatus === "loading" ? (
                  <p className="w-full text-center text-xs text-slate-500 dark:text-slate-400">
                    Decoding waveform with Web Audio API&hellip;
                  </p>
                ) : peaks.length > 0 ? (
                  peaks.map((amp, i) => {
                    const barPct = (i / peaks.length) * 100;
                    const played = barPct <= progressPct;
                    return (
                      <span
                        key={i}
                        className={`flex-1 rounded-full transition-colors ${
                          played
                            ? "bg-gradient-to-t from-blue-600 to-indigo-500"
                            : "bg-slate-300/80 dark:bg-slate-700"
                        }`}
                        style={{ height: `${Math.round(amp * 92)}%` }}
                      />
                    );
                  })
                ) : (
                  <p className="w-full text-center text-xs text-slate-500 dark:text-slate-400">
                    Waveform preview unavailable for this codec — use Play below.
                  </p>
                )}
              </div>

              {/* Player Controls */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/90 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/60">
                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-purple-600 text-white shadow-xs transition-transform hover:scale-105">
                    {isPlaying ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4 translate-x-0.5" />
                    )}
                  </span>
                  <div className="text-left">
                    <p>{isPlaying ? "Pause Audio" : "Play Uploaded Audio"}</p>
                    <p className="font-mono text-[10.5px] font-normal text-slate-500 dark:text-slate-400">
                      Click anywhere on the waveform to seek
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Volume2 className="h-4 w-4" />
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {formatAudioTime(duration)}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
              <AlertTriangle className="h-6 w-6 text-amber-500" />
              <span>No audio file bytes stored for this record.</span>
            </div>
          )}
        </div>
      </section>

      {/* Transcript & Segments / Raw JSON */}
      <section className="nebula-card-grid overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-700/80">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/60">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Verbatim Transcript
          </h3>

          <div className="focus-group-subtle flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setDataView("structured")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dataView === "structured"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                Transcript
              </button>
              <button
                type="button"
                onClick={() => setDataView("json")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  dataView === "json"
                    ? "bg-white text-blue-600 shadow-xs dark:bg-slate-900 dark:text-blue-400"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                Raw JSON
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyTxt()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy TXT
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  transcriptText || record.summary,
                  `${record.fileName.replace(/\.[^.]+$/, "")}_transcript.txt`,
                  "text/plain"
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Download TXT
            </button>
          </div>
        </div>

        <div className="p-5">
          {dataView === "json" ? (
            <pre className="max-h-96 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
              {jsonPayload}
            </pre>
          ) : segments.length > 0 ? (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {segments.map((seg, idx) => (
                <div
                  key={`${seg.start}-${idx}`}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:gap-3">
                    <span className="shrink-0 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                      [{seg.start} &ndash; {seg.end}]
                    </span>
                    <div>
                      <span className="mr-2 text-xs font-bold text-slate-900 dark:text-white">
                        {seg.speaker}:
                      </span>
                      <span className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {seg.text}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 self-start rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                    {seg.confidence}% conf
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 text-sm leading-relaxed whitespace-pre-wrap text-slate-800 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200">
              {transcriptText || "No spoken transcript detected in this audio."}
            </p>
          )}
        </div>
      </section>

      {/* Real Extracted Entities */}
      <section className="nebula-card-grid rounded-2xl border border-slate-200/90 p-5 dark:border-slate-700/80">
        <h3 className="mb-3.5 text-sm font-bold text-slate-900 dark:text-white">
          Extracted Spoken Entities
        </h3>
        {entityEntries.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {entityEntries.map((entity) => (
              <div
                key={entity.label}
                className="rounded-xl border border-slate-200/80 bg-white/90 px-3.5 py-3 dark:border-slate-700 dark:bg-slate-800/60"
              >
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {entity.label}
                </p>
                <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                  {entity.value}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No specific order IDs, amounts, dates, merchants, or contact details
            were mentioned in this recording.
          </p>
        )}
      </section>
    </div>
  );
}

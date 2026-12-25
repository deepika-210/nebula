"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, RotateCcw, Square, Upload, X } from "lucide-react";

interface AudioRecorderModalProps {
  onClose: () => void;
  onProcessRecording: (file: File) => void;
}

function formatTimer(totalSeconds: number) {
  const mins = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const secs = (totalSeconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

export function AudioRecorderModal({
  onClose,
  onProcessRecording,
}: AudioRecorderModalProps) {
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const [state, setState] = useState<
    "idle" | "recording" | "recorded" | "error"
  >("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopTimer();
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        mediaRecorderRef.current.stop();
      }
      stopTracks();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  const startRecording = async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setErrorMessage(
        "Audio recording (MediaRecorder) is not supported in this browser. Try uploading a .wav or .mp3 file instead."
      );
      setState("error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        setRecordedBlob(blob);
        setAudioUrl(url);
        setState("recorded");
        stopTracks();
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setElapsedSeconds(0);
      setState("recording");

      stopTimer();
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone permission was denied. Please allow microphone access or upload an audio file."
          : "No microphone device was detected. You can upload an audio file or try the Sample Audio (.wav) preset.";
      setErrorMessage(message);
      setState("error");
    }
  };

  const stopRecording = () => {
    stopTimer();
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const handleReset = () => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setAudioUrl(null);
    setRecordedBlob(null);
    setElapsedSeconds(0);
    setState("idle");
  };

  const handleProcess = () => {
    if (!recordedBlob) return;
    const ext = recordedBlob.type.includes("wav") ? "wav" : "webm";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const file = new File([recordedBlob], `live_recording_${stamp}.${ext}`, {
      type: recordedBlob.type || `audio/${ext}`,
    });
    onProcessRecording(file);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-modal-title"
    >
      <div className="nebula-auth-card w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-500/15 dark:text-purple-400">
              <Mic className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="audio-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Record Live Audio
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Routes to Librosa + Noisereduce + Faster-Whisper
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio recorder modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          <div className="flex flex-col items-center rounded-xl border border-purple-200/80 bg-purple-50/45 px-5 py-7 text-center dark:border-purple-500/25 dark:bg-purple-950/20">
            {state === "error" ? (
              <>
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">
                  <MicOff className="h-6 w-6" />
                </div>
                <p className="max-w-sm text-xs leading-relaxed text-slate-700 sm:text-sm dark:text-slate-200">
                  {errorMessage}
                </p>
              </>
            ) : (
              <>
                <div
                  className={`mb-3 flex h-16 w-16 items-center justify-center rounded-full border transition-all ${
                    state === "recording"
                      ? "animate-pulse border-rose-300 bg-rose-100 text-rose-600 shadow-[0_0_0_8px_rgba(244,63,94,0.12)] dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-400"
                      : "border-purple-200 bg-white text-purple-600 dark:border-purple-500/30 dark:bg-slate-900 dark:text-purple-400"
                  }`}
                >
                  <Mic className="h-7 w-7" />
                </div>

                <p className="font-mono text-2xl font-bold tracking-wider text-slate-900 dark:text-white">
                  {formatTimer(elapsedSeconds)}
                </p>
                <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  {state === "idle" && "Ready to record microphone input"}
                  {state === "recording" && "Recording in progress..."}
                  {state === "recorded" && "Recording saved — preview below"}
                </p>

                {state === "recorded" && audioUrl && (
                  <div className="mt-5 w-full">
                    <audio
                      controls
                      src={audioUrl}
                      className="w-full"
                      aria-label="Recorded audio preview"
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {/* Controls */}
          <div className="focus-group-subtle mt-5 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Cancel
            </button>

            {state === "idle" && (
              <button
                type="button"
                onClick={startRecording}
                className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-purple-700"
              >
                <Mic className="h-4 w-4" />
                Start Recording
              </button>
            )}

            {state === "recording" && (
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Recording
              </button>
            )}

            {state === "recorded" && (
              <>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Record Again
                </button>
                <button
                  type="button"
                  onClick={handleProcess}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700"
                >
                  <Upload className="h-4 w-4" />
                  Process Recording
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

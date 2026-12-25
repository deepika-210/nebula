"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Check, RotateCcw, VideoOff, X } from "lucide-react";

interface CameraModalProps {
  onClose: () => void;
  onUsePhoto: (file: File) => void;
}

export function CameraModal({ onClose, onUsePhoto }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraState, setCameraState] = useState<
    "starting" | "live" | "captured" | "error"
  >("starting");
  const [errorMessage, setErrorMessage] = useState("");
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function startCamera() {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (!active) return;
        setErrorMessage(
          "Camera API is not supported in this browser or context. Try uploading a photo instead."
        );
        setCameraState("error");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraState("live");
      } catch (err) {
        if (!active) return;
        const message =
          err instanceof Error && err.name === "NotAllowedError"
            ? "Camera permission was denied. Please allow camera access in your browser settings or upload an image directly."
            : "No camera device was detected on this machine. You can upload a photo via Browse Files or Quick Demo Presets.";
        setErrorMessage(message);
        setCameraState("error");
      }
    }

    startCamera();

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const handleCapture = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    setSnapshotUrl(dataUrl);
    setCameraState("captured");
  };

  const handleRetake = () => {
    setSnapshotUrl(null);
    setCameraState("live");
  };

  const handleUsePhoto = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        const file = new File([blob], `camera_scan_${stamp}.png`, {
          type: "image/png",
        });
        onUsePhoto(file);
        onClose();
      },
      "image/png",
      0.95
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <div className="nebula-auth-card w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="camera-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Scan with Camera
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Capture a receipt or document photo for OpenCV + PaddleOCR
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Viewport */}
        <div className="p-5">
          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-950 dark:border-slate-700">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-cover ${
                cameraState === "live" ? "block" : "hidden"
              }`}
            />

            {cameraState === "captured" && snapshotUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={snapshotUrl}
                alt="Captured camera snapshot"
                className="h-full w-full object-contain"
              />
            )}

            {cameraState === "starting" && (
              <p className="px-4 text-center text-sm text-slate-300">
                Requesting camera permission&hellip;
              </p>
            )}

            {cameraState === "error" && (
              <div className="flex flex-col items-center gap-3 px-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-slate-300">
                  <VideoOff className="h-6 w-6" />
                </div>
                <p className="max-w-sm text-xs leading-relaxed text-slate-200 sm:text-sm">
                  {errorMessage}
                </p>
              </div>
            )}

            <canvas ref={canvasRef} className="hidden" />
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

            {cameraState === "live" && (
              <button
                type="button"
                onClick={handleCapture}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700"
              >
                <Camera className="h-4 w-4" />
                Capture Snapshot
              </button>
            )}

            {cameraState === "captured" && (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retake
                </button>
                <button
                  type="button"
                  onClick={handleUsePhoto}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
                >
                  <Check className="h-4 w-4" />
                  Use Photo
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

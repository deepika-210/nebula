from __future__ import annotations

from pathlib import Path
from typing import Any

import librosa
import noisereduce as nr
import numpy as np
import soundfile as sf

try:
    from image_utils import AUDIO_EXTENSIONS
except ImportError:
    from src.image_utils import AUDIO_EXTENSIONS


def load_audio_mono(
    input_path: str | Path,
    target_sr: int = 16000,
) -> tuple[np.ndarray, int, str]:
    """Load WAV/MP3/M4A audio as mono float32 at target_sr.

    Uses librosa first (fast via soundfile) and falls back to PyAV so .m4a/.mp3
    decode cleanly even when ffmpeg is not installed on PATH.
    """
    path = Path(input_path)
    if not path.exists():
        raise FileNotFoundError(f"Audio file not found: {path}")

    librosa_err: Exception | None = None
    try:
        audio, sr = librosa.load(str(path), sr=target_sr, mono=True)
        audio = np.asarray(audio, dtype=np.float32)
        if audio.size == 0:
            raise ValueError(f"Decoded audio is empty: {path}")
        return audio, int(sr), "librosa"
    except Exception as exc:
        librosa_err = exc

    try:
        import av

        chunks: list[np.ndarray] = []
        resampler = av.AudioResampler(
            format="fltp",
            layout="mono",
            rate=target_sr,
        )
        with av.open(str(path)) as container:
            audio_streams = [s for s in container.streams if s.type == "audio"]
            if not audio_streams:
                raise ValueError(f"No audio stream found in: {path}")
            stream = audio_streams[0]
            for frame in container.decode(stream):
                resampled_frames = resampler.resample(frame)
                for r_frame in resampled_frames:
                    arr = r_frame.to_ndarray()
                    if arr.ndim == 2:
                        arr = arr[0]
                    chunks.append(np.asarray(arr, dtype=np.float32))
            for r_frame in resampler.resample(None):
                arr = r_frame.to_ndarray()
                if arr.ndim == 2:
                    arr = arr[0]
                chunks.append(np.asarray(arr, dtype=np.float32))

        if not chunks:
            raise ValueError(f"No audio samples decoded from: {path}")
        audio = np.concatenate(chunks).astype(np.float32)
        if audio.size == 0:
            raise ValueError(f"Decoded audio is empty: {path}")
        return audio, int(target_sr), "pyav"
    except Exception as exc:
        raise ValueError(
            f"Could not decode audio file '{path}' "
            f"(librosa: {librosa_err}; pyav: {exc})"
        ) from exc


def measure_audio_quality(audio: np.ndarray, sr: int) -> dict[str, Any]:
    """Compute explainable audio quality metrics from waveform samples."""
    y = np.asarray(audio, dtype=np.float32).flatten()
    if y.size == 0 or sr <= 0:
        return {
            "duration_seconds": 0.0,
            "sample_rate": int(sr),
            "samples": 0,
            "rms": 0.0,
            "dbfs": -120.0,
            "peak": 0.0,
            "clipping_ratio": 0.0,
            "silence_ratio": 1.0,
            "noise_floor_rms": 0.0,
            "estimated_snr_db": 0.0,
            "is_silent": True,
        }

    duration = float(y.size / sr)
    abs_y = np.abs(y)
    peak = float(np.max(abs_y))
    rms = float(np.sqrt(np.mean(np.square(y))))
    dbfs = float(20.0 * np.log10(max(rms, 1e-12)))
    clipping_ratio = float(np.mean(abs_y >= 0.99))
    is_silent = bool(rms < 1e-4 or peak < 1e-3)

    # Frame-based energy stats (25 ms frames) for explainable SNR and silence ratio
    frame_len = max(1, int(sr * 0.025))
    num_frames = max(1, y.size // frame_len)
    trimmed = y[: num_frames * frame_len]
    if trimmed.size < frame_len:
        frame_rms = np.array([rms], dtype=np.float32)
    else:
        frames = trimmed.reshape(num_frames, frame_len)
        frame_rms = np.sqrt(np.mean(np.square(frames), axis=1))

    noise_floor_rms = float(np.percentile(frame_rms, 10))
    speech_rms = float(np.percentile(frame_rms, 90))

    if is_silent:
        estimated_snr_db = 0.0
        silence_ratio = 1.0
    else:
        silence_thresh = min(0.02, max(0.003, speech_rms * 0.10))
        silence_ratio = float(np.mean(frame_rms < silence_thresh))
        if speech_rms / max(noise_floor_rms, 1e-6) >= 1.25:
            snr_raw = 20.0 * np.log10(max(speech_rms, 1e-12) / max(noise_floor_rms, 1e-6))
            estimated_snr_db = float(max(0.0, min(60.0, snr_raw)))
        else:
            # Continuous non-silent signal with virtually no quiet pauses
            snr_raw = 20.0 * np.log10(max(speech_rms, 1e-12) / 0.01)
            estimated_snr_db = float(max(0.0, min(25.0, snr_raw)))

    return {
        "duration_seconds": round(duration, 3),
        "sample_rate": int(sr),
        "samples": int(y.size),
        "rms": round(rms, 6),
        "dbfs": round(dbfs, 2),
        "peak": round(peak, 4),
        "clipping_ratio": round(clipping_ratio, 5),
        "silence_ratio": round(silence_ratio, 4),
        "noise_floor_rms": round(noise_floor_rms, 6),
        "estimated_snr_db": round(estimated_snr_db, 2),
        "is_silent": is_silent,
    }


def preprocess_audio_with_metrics(
    input_path: str | Path,
    output_dir: str | Path = "data/processed/audio",
    target_sr: int = 16000,
    prop_decrease: float = 0.65,
    trim_top_db: int = 25,
    normalize: bool = True,
) -> tuple[Path, dict[str, Any]]:
    """Resample to 16 kHz mono, reduce noise, trim silence, normalize, and save WAV.

    Returns both the output WAV path and measurable before/after quality metrics.
    """
    input_path = Path(input_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    audio, sr, decoder = load_audio_mono(input_path, target_sr=target_sr)
    before_quality = measure_audio_quality(audio, sr)

    steps_applied: list[str] = [f"resample_mono_{target_sr}hz ({decoder})"]

    if before_quality["is_silent"]:
        cleaned_audio = audio.copy()
        steps_applied.append("skipped_denoise_trim_normalize (silent_input)")
    else:
        cleaned_audio = np.asarray(
            nr.reduce_noise(y=audio, sr=sr, prop_decrease=prop_decrease),
            dtype=np.float32,
        )
        # Guard against rare NaN/Inf outputs from spectral gating
        cleaned_audio = np.nan_to_num(cleaned_audio, nan=0.0, posinf=0.0, neginf=0.0)
        steps_applied.append(f"noisereduce(prop_decrease={prop_decrease})")

        if trim_top_db is not None and trim_top_db > 0:
            trimmed, _ = librosa.effects.trim(cleaned_audio, top_db=trim_top_db)
            if trimmed.size >= int(0.1 * sr):
                cleaned_audio = trimmed.astype(np.float32)
                steps_applied.append(f"trim_silence(top_db={trim_top_db})")
            else:
                steps_applied.append("trim_silence_skipped(would_remove_too_much)")

        if normalize and float(np.max(np.abs(cleaned_audio))) > 1e-6:
            cleaned_audio = librosa.util.normalize(cleaned_audio).astype(np.float32)
            steps_applied.append("peak_normalize")

    after_quality = measure_audio_quality(cleaned_audio, sr)

    output_path = output_dir / f"{input_path.stem}_clean.wav"
    sf.write(str(output_path), cleaned_audio, sr)

    metrics: dict[str, Any] = {
        "input_file": input_path.name,
        "output_file": output_path.name,
        "decoder": decoder,
        "prop_decrease": prop_decrease,
        "trim_top_db": trim_top_db,
        "normalized": normalize and not before_quality["is_silent"],
        "steps_applied": steps_applied,
        "before": before_quality,
        "after": after_quality,
        "snr_gain_db": round(
            after_quality["estimated_snr_db"] - before_quality["estimated_snr_db"], 2
        ),
        "duration_trimmed_seconds": round(
            max(0.0, before_quality["duration_seconds"] - after_quality["duration_seconds"]),
            3,
        ),
    }
    return output_path, metrics


def preprocess_audio(
    input_path: str | Path,
    output_dir: str | Path = "data/processed/audio",
    target_sr: int = 16000,
    prop_decrease: float = 0.65,
    trim_top_db: int = 25,
    normalize: bool = True,
) -> Path:
    """Backward-compatible wrapper returning only the cleaned WAV path."""
    output_path, _ = preprocess_audio_with_metrics(
        input_path=input_path,
        output_dir=output_dir,
        target_sr=target_sr,
        prop_decrease=prop_decrease,
        trim_top_db=trim_top_db,
        normalize=normalize,
    )
    return output_path


if __name__ == "__main__":
    raw_dir = Path("data/audio/raw")
    audio_files = sorted(
        p for p in raw_dir.iterdir() if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS
    )

    if not audio_files:
        allowed = ", ".join(sorted(AUDIO_EXTENSIONS))
        print(f"No supported audio files ({allowed}) found in {raw_dir}. Add one to test!")
    else:
        for file_path in audio_files:
            out, m = preprocess_audio_with_metrics(file_path)
            b_snr = m["before"]["estimated_snr_db"]
            a_snr = m["after"]["estimated_snr_db"]
            print(
                f"Processed: {file_path.name} -> {out} "
                f"(SNR: {b_snr:.1f} -> {a_snr:.1f} dB, "
                f"dur: {m['before']['duration_seconds']:.2f}s -> {m['after']['duration_seconds']:.2f}s)"
            )

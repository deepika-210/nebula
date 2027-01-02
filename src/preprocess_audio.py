from __future__ import annotations

from pathlib import Path
from typing import Any

import librosa
import noisereduce as nr
import numpy as np
from scipy.signal import butter, sosfiltfilt
import soundfile as sf

try:
    from image_utils import AUDIO_EXTENSIONS
except ImportError:
    from src.image_utils import AUDIO_EXTENSIONS

# Explainable condition thresholds
MIN_DURATION_SECONDS = 0.25
MAX_DURATION_SECONDS = 600.0
QUIET_DBFS_THRESHOLD = -32.0
LOUD_DBFS_THRESHOLD = -8.0
CLIPPING_RATIO_THRESHOLD = 0.005  # 0.5% of samples near +/-1.0
SEVERE_CLIPPING_THRESHOLD = 0.02  # 2.0%
HIGH_DYNAMIC_RANGE_DB = 18.0
EXCESSIVE_SILENCE_RATIO = 0.70
MAX_INTERNAL_GAP_SECONDS = 1.5
ECHO_SCORE_THRESHOLD = 0.42
LOW_SNR_THRESHOLD_DB = 8.0
MODERATE_SNR_THRESHOLD_DB = 18.0
TARGET_RMS_DBFS = -20.0
HEADROOM_PEAK = 0.89  # ~ -1.0 dBFS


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
                for r_frame in resampler.resample(frame):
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


def _highpass_filter(audio: np.ndarray, sr: int, cutoff_hz: float = 80.0) -> np.ndarray:
    """Remove low-frequency rumble (AC/fan/60Hz hum) cleanly with a zero-phase Butterworth filter."""
    if audio.size < 32 or sr <= cutoff_hz * 2.5:
        return audio
    sos = butter(4, cutoff_hz, btype="highpass", fs=sr, output="sos")
    return sosfiltfilt(sos, audio).astype(np.float32)


def speech_band_filter(
    audio: np.ndarray,
    sr: int,
    low_hz: float = 100.0,
    high_hz: float = 4500.0,
) -> np.ndarray:
    """Zero-phase Butterworth bandpass isolating core human speech formants."""
    y = np.asarray(audio, dtype=np.float32).flatten()
    if y.size < 32 or sr <= 0:
        return y
    nyquist = sr / 2.0
    lo = max(20.0, low_hz)
    hi = min(nyquist * 0.92, high_hz)
    if hi <= lo:
        return y
    sos = butter(4, [lo, hi], btype="bandpass", fs=sr, output="sos")
    return sosfiltfilt(sos, y).astype(np.float32)


def isolate_vocals_from_music(audio: np.ndarray, sr: int) -> np.ndarray:
    """Attenuate percussive beats/drums and out-of-band music while preserving speech."""
    y = np.asarray(audio, dtype=np.float32).flatten()
    if y.size < int(sr * 0.25) or float(np.sqrt(np.mean(np.square(y)))) < 1e-4:
        return y

    # 1. Remove sub-bass kick drums & high cymbal hiss outside speech band
    band = speech_band_filter(y, sr, low_hz=110.0, high_hz=4500.0)
    # 2. Separate harmonic (voice/melody) from percussive (drums/claps) and suppress beats
    try:
        y_harm, y_perc = librosa.effects.hpss(band)
        isolated = (y_harm + 0.15 * y_perc).astype(np.float32)
    except Exception:
        isolated = band

    # 3. Gentle peak normalize so quiet speech over music is clearly audible to Whisper
    peak = float(np.max(np.abs(isolated)))
    if peak > 1e-6:
        isolated = (isolated * (HEADROOM_PEAK / peak)).astype(np.float32)
    return np.nan_to_num(isolated, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)


def _detect_echo(audio: np.ndarray, sr: int) -> dict[str, Any]:
    """Detect audible echo / reverberation via normalized envelope autocorrelation (40-450 ms)."""
    y = np.asarray(audio, dtype=np.float32).flatten()
    if y.size < int(sr * 0.5) or float(np.sqrt(np.mean(np.square(y)))) < 1e-4:
        return {"has_echo": False, "echo_score": 0.0, "echo_delay_ms": None}

    # Build a downsampled amplitude envelope (~200 Hz) for fast echo lag search
    hop = max(1, int(sr * 0.005))  # 5 ms frames
    num_frames = y.size // hop
    if num_frames < 100:
        return {"has_echo": False, "echo_score": 0.0, "echo_delay_ms": None}

    # Use raw waveform autocorrelation for discrete slap-back echo AND envelope for reverb
    # Downsample to 2 kHz max for speed
    step = max(1, sr // 2000)
    ds = y[::step]
    ds_sr = sr / float(step)
    ds = ds - float(np.mean(ds))
    # Cap length at 10 s for constant runtime on long clips
    if ds.size > int(ds_sr * 10):
        ds = ds[: int(ds_sr * 10)]

    n = ds.size
    nfft = 1 << int(np.ceil(np.log2(2 * n)))
    spec = np.fft.rfft(ds, n=nfft)
    ac = np.fft.irfft(spec * np.conj(spec), n=nfft)[:n]
    if ac[0] <= 1e-9:
        return {"has_echo": False, "echo_score": 0.0, "echo_delay_ms": None}
    ac_norm = np.abs(ac / ac[0])

    # Search 40 ms – 450 ms lags for a distinct reflection peak
    min_lag = int(0.040 * ds_sr)
    max_lag = min(n - 1, int(0.450 * ds_sr))
    if max_lag <= min_lag:
        return {"has_echo": False, "echo_score": 0.0, "echo_delay_ms": None}

    # Smooth slightly with 15 ms moving window to suppress single-sample pitch spikes
    smooth_w = max(3, int(0.015 * ds_sr))
    kernel = np.ones(smooth_w, dtype=np.float32) / smooth_w
    region = ac_norm[min_lag:max_lag]
    env_peak_raw = float(np.max(region))
    peak_idx = int(np.argmax(region))

    # Also measure smoothed envelope autocorrelation (catches diffuse room reverb)
    env = np.sqrt(np.mean(np.square(y[: num_frames * hop].reshape(num_frames, hop)), axis=1))
    env = env - float(np.mean(env))
    enfft = 1 << int(np.ceil(np.log2(2 * env.size)))
    espec = np.fft.rfft(env, n=enfft)
    eac = np.fft.irfft(espec * np.conj(espec), n=enfft)[: env.size]
    if eac[0] > 1e-9:
        eac_norm = eac / eac[0]
        e_min = int(0.060 / 0.005)
        e_max = min(env.size - 1, int(0.450 / 0.005))
        e_region = eac_norm[e_min:e_max] if e_max > e_min else np.array([0.0])
        env_reverb_score = float(np.max(e_region)) if e_region.size else 0.0
    else:
        env_reverb_score = 0.0

    # Local peak sharpness (avoid pure periodic tones scoring as echo)
    smoothed = np.convolve(region, kernel, mode="same")
    bg_median = float(np.median(region))
    # Discrete echo: sharp waveform peak clearly above local background
    discrete_score = max(0.0, env_peak_raw - max(bg_median, 0.08)) * 2.0
    # Room reverb: elevated smoothed envelope correlation
    reverb_score = max(0.0, env_reverb_score - 0.15) * 1.4 if float(np.std(smoothed)) > 0.02 else 0.0

    echo_score = float(max(0.0, min(1.0, max(discrete_score, reverb_score))))
    delay_ms = round((min_lag + peak_idx) * 1000.0 / ds_sr, 1) if echo_score >= ECHO_SCORE_THRESHOLD else None

    return {
        "has_echo": echo_score >= ECHO_SCORE_THRESHOLD,
        "echo_score": round(echo_score, 4),
        "echo_delay_ms": delay_ms,
    }


def _mild_dereverb(audio: np.ndarray, sr: int) -> np.ndarray:
    """Gentle onset-preserving reverb/echo tail suppression using smoothed envelope gating."""
    frame_len = max(1, int(sr * 0.020))
    hop = max(1, int(sr * 0.010))
    if audio.size < frame_len * 4:
        return audio

    # Compute fast short-time RMS envelope and smooth trailing decay
    rms = librosa.feature.rms(y=audio, frame_length=frame_len, hop_length=hop, center=True)[0]
    if rms.size < 4:
        return audio

    noise_floor = float(np.percentile(rms, 15))
    peak_rms = float(np.percentile(rms, 95))
    if peak_rms <= noise_floor * 1.5:
        return audio

    # Attenuate low-energy echo tails that linger just above the noise floor
    tail_thresh = noise_floor + 0.18 * (peak_rms - noise_floor)
    gains = np.where(rms >= tail_thresh, 1.0, np.clip((rms / max(tail_thresh, 1e-6)) ** 1.5, 0.35, 1.0))
    # Interpolate frame gains back to sample resolution
    sample_positions = np.linspace(0, gains.size - 1, num=audio.size)
    gain_curve = np.interp(sample_positions, np.arange(gains.size), gains).astype(np.float32)
    return (audio * gain_curve).astype(np.float32)


def _collapse_long_internal_silence(
    audio: np.ndarray,
    sr: int,
    max_gap_seconds: float = MAX_INTERNAL_GAP_SECONDS,
    top_db: int = 28,
) -> tuple[np.ndarray, float]:
    """Shorten dead-air gaps longer than max_gap_seconds down to max_gap_seconds."""
    intervals = librosa.effects.split(audio, top_db=top_db)
    if len(intervals) <= 1:
        return audio, 0.0

    max_gap_samples = int(max_gap_seconds * sr)
    chunks: list[np.ndarray] = []
    removed_samples = 0

    for idx, (start_i, end_i) in enumerate(intervals):
        if idx > 0:
            prev_end = intervals[idx - 1][1]
            gap = start_i - prev_end
            if gap > max_gap_samples:
                chunks.append(audio[prev_end : prev_end + max_gap_samples])
                removed_samples += gap - max_gap_samples
            elif gap > 0:
                chunks.append(audio[prev_end:start_i])
        chunks.append(audio[start_i:end_i])

    if removed_samples <= 0:
        return audio, 0.0
    return np.concatenate(chunks).astype(np.float32), round(removed_samples / float(sr), 3)


def _soft_compress(audio: np.ndarray, drive: float = 1.6) -> np.ndarray:
    """Gentle soft-knee tanh dynamic range compression to lift quiet speech and tame spikes."""
    peak = float(np.max(np.abs(audio)))
    if peak < 1e-6:
        return audio
    normalized = audio / peak
    compressed = np.tanh(normalized * drive) / np.tanh(drive)
    return (compressed * peak).astype(np.float32)


def measure_audio_quality(audio: np.ndarray, sr: int) -> dict[str, Any]:
    """Compute explainable audio quality & extreme-condition metrics from waveform samples."""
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
            "dynamic_range_db": 0.0,
            "spectral_flatness": 0.0,
            "low_freq_rumble_ratio": 0.0,
            "has_echo": False,
            "echo_score": 0.0,
            "echo_delay_ms": None,
            "is_silent": True,
        }

    duration = float(y.size / sr)
    abs_y = np.abs(y)
    peak = float(np.max(abs_y))
    rms = float(np.sqrt(np.mean(np.square(y))))
    dbfs = float(20.0 * np.log10(max(rms, 1e-12)))
    clipping_ratio = float(np.mean(abs_y >= 0.99))
    is_silent = bool(rms < 1e-4 or peak < 1e-3)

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
    active_p50 = float(np.percentile(frame_rms, 50))
    active_p95 = float(np.percentile(frame_rms, 95))

    if is_silent:
        estimated_snr_db = 0.0
        silence_ratio = 1.0
        dynamic_range_db = 0.0
        spectral_flatness = 0.0
        low_freq_rumble_ratio = 0.0
        echo_info = {"has_echo": False, "echo_score": 0.0, "echo_delay_ms": None}
    else:
        # Compute spectral stats first so continuous noise/hum isn't mistaken for clean speech
        n_fft = min(512, max(64, 2 ** int(np.floor(np.log2(max(64, y.size))))))
        spec = np.abs(np.fft.rfft(y[: min(y.size, sr * 5)], n=n_fft)) ** 2
        if y.size >= n_fft:
            sf_vals = librosa.feature.spectral_flatness(y=y[: min(y.size, sr * 5)], n_fft=n_fft)
            spectral_flatness = float(np.mean(sf_vals))
        else:
            spectral_flatness = float(np.exp(np.mean(np.log(spec + 1e-12))) / (np.mean(spec) + 1e-12))

        freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
        total_energy = float(np.sum(spec)) + 1e-12
        low_energy = float(np.sum(spec[freqs < 90.0]))
        low_freq_rumble_ratio = float(low_energy / total_energy)

        # High sustained energy with very few pauses often indicates background music / bed
        silence_thresh_probe = min(0.015, max(0.002, speech_rms * 0.06))
        sil_probe = float(np.mean(frame_rms < silence_thresh_probe))
        # Percussive ratio check on short slice (up to 4 s) for beat/drum detection
        beat_ratio = 0.0
        if y.size >= int(sr * 0.5):
            try:
                slice_y = y[: min(y.size, sr * 4)]
                y_h, y_p = librosa.effects.hpss(slice_y)
                e_tot = float(np.mean(np.square(slice_y))) + 1e-12
                beat_ratio = float(np.mean(np.square(y_p)) / e_tot)
            except Exception:
                beat_ratio = 0.0
        possible_music = bool(
            (sil_probe < 0.08 and beat_ratio >= 0.18 and rms > 0.03)
            or (beat_ratio >= 0.30 and rms > 0.02)
        )

        silence_thresh = min(0.015, max(0.002, speech_rms * 0.06))
        silence_ratio = float(np.mean(frame_rms < silence_thresh))
        if speech_rms / max(noise_floor_rms, 1e-6) >= 1.25:
            snr_raw = 20.0 * np.log10(max(speech_rms, 1e-12) / max(noise_floor_rms, 1e-6))
            estimated_snr_db = float(max(0.0, min(60.0, snr_raw)))
        elif spectral_flatness >= 0.25 or low_freq_rumble_ratio >= 0.25:
            # Continuous broadband noise or low-frequency hum without pauses = low SNR
            estimated_snr_db = float(max(0.0, min(6.0, 6.0 * (1.0 - min(1.0, spectral_flatness)))))
        else:
            snr_raw = 20.0 * np.log10(max(speech_rms, 1e-12) / 0.01)
            estimated_snr_db = float(max(0.0, min(25.0, snr_raw)))

        active_frames = frame_rms[frame_rms >= silence_thresh]
        if active_frames.size >= 4:
            p25_a = float(np.percentile(active_frames, 25))
            p95_a = float(np.percentile(active_frames, 95))
            dynamic_range_db = float(max(0.0, 20.0 * np.log10(max(p95_a, 1e-6) / max(p25_a, 1e-6))))
        else:
            dynamic_range_db = float(max(0.0, 20.0 * np.log10(max(active_p95, 1e-6) / max(active_p50, 1e-6))))

        echo_info = _detect_echo(y, sr)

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
        "dynamic_range_db": round(dynamic_range_db, 2),
        "spectral_flatness": round(spectral_flatness, 4),
        "low_freq_rumble_ratio": round(low_freq_rumble_ratio, 4),
        "percussive_beat_ratio": round(beat_ratio if not is_silent else 0.0, 4),
        "possible_music": possible_music if not is_silent else False,
        "has_echo": echo_info["has_echo"],
        "echo_score": echo_info["echo_score"],
        "echo_delay_ms": echo_info["echo_delay_ms"],
        "is_silent": is_silent,
    }


def diagnose_audio_conditions(quality: dict[str, Any]) -> list[str]:
    """Return plain-English condition flags for noise, echo, volume, and silence extremes."""
    flags: list[str] = []
    duration = float(quality.get("duration_seconds", 0.0))

    if quality.get("is_silent"):
        flags.append("silent_audio")
        return flags

    if duration < MIN_DURATION_SECONDS:
        flags.append("too_short")
    elif duration > MAX_DURATION_SECONDS:
        flags.append("very_long")

    snr = float(quality.get("estimated_snr_db", 0.0))
    flatness = float(quality.get("spectral_flatness", 0.0))
    rumble = float(quality.get("low_freq_rumble_ratio", 0.0))
    if snr < LOW_SNR_THRESHOLD_DB or flatness > 0.35:
        flags.append("heavy_background_noise")
    elif snr < MODERATE_SNR_THRESHOLD_DB:
        flags.append("moderate_background_noise")
    if rumble > 0.25:
        flags.append("low_freq_hum_or_rumble")

    if quality.get("possible_music"):
        flags.append("possible_background_music")

    if quality.get("has_echo"):
        flags.append("echo_or_reverb")

    dbfs = float(quality.get("dbfs", -120.0))
    clipping = float(quality.get("clipping_ratio", 0.0))
    dyn = float(quality.get("dynamic_range_db", 0.0))
    if clipping >= SEVERE_CLIPPING_THRESHOLD:
        flags.append("severe_clipping")
    elif clipping >= CLIPPING_RATIO_THRESHOLD:
        flags.append("clipping")
    if dbfs < QUIET_DBFS_THRESHOLD:
        flags.append("very_quiet")
    elif dbfs > LOUD_DBFS_THRESHOLD:
        flags.append("very_loud")
    if dyn >= HIGH_DYNAMIC_RANGE_DB:
        flags.append("extreme_volume_swings")

    if float(quality.get("silence_ratio", 0.0)) >= EXCESSIVE_SILENCE_RATIO:
        flags.append("excessive_silence")

    return flags


def preprocess_audio_with_metrics(
    input_path: str | Path,
    output_dir: str | Path = "data/processed/audio",
    target_sr: int = 16000,
    prop_decrease: float | None = None,
    trim_top_db: int = 25,
    normalize: bool = True,
    collapse_long_silence: bool = True,
) -> tuple[Path, dict[str, Any]]:
    """Resample to 16 kHz mono, diagnose extreme conditions, apply adaptive cleaning, and save WAV.

    If prop_decrease is None, denoising adapts automatically to measured SNR:
      - clean (>= 20 dB SNR, low noise flatness): gentle 0.20
      - moderate (8-20 dB): 0.65
      - heavy (< 8 dB or broadband static): 0.80 (+ 80 Hz high-pass filter)
    """
    input_path = Path(input_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    audio, sr, decoder = load_audio_mono(input_path, target_sr=target_sr)
    before_quality = measure_audio_quality(audio, sr)
    conditions = diagnose_audio_conditions(before_quality)
    steps_applied: list[str] = [f"resample_mono_{target_sr}hz ({decoder})"]
    used_prop_decrease = prop_decrease if prop_decrease is not None else 0.65
    internal_silence_trimmed_s = 0.0

    if before_quality["is_silent"]:
        cleaned_audio = audio.copy()
        steps_applied.append("skipped_dsp (silent_audio)")
    else:
        cleaned_audio = audio.copy()

        # 1. Pre-attenuate clipping / extreme loud input before filtering
        if "clipping" in conditions or "severe_clipping" in conditions or "very_loud" in conditions:
            peak = float(np.max(np.abs(cleaned_audio)))
            if peak > HEADROOM_PEAK:
                cleaned_audio = (cleaned_audio * (HEADROOM_PEAK / peak)).astype(np.float32)
                steps_applied.append("attenuate_to_headroom (-1 dBFS)")

        # 2. If background music/beats detected, isolate speech band + soften drums
        #    and avoid aggressive spectral gating that damages vocals under music.
        if "possible_background_music" in conditions:
            cleaned_audio = isolate_vocals_from_music(cleaned_audio, sr)
            steps_applied.append("speech_band_vocal_isolation(110-4500Hz+hpss)")
        elif (
            "low_freq_hum_or_rumble" in conditions
            or "heavy_background_noise" in conditions
            or "echo_or_reverb" in conditions
        ):
            cutoff = 100.0 if "echo_or_reverb" in conditions else 80.0
            cleaned_audio = _highpass_filter(cleaned_audio, sr, cutoff_hz=cutoff)
            steps_applied.append(f"highpass_filter({int(cutoff)}Hz)")

        # 3. Adaptive spectral noise reduction (gentle under music to protect speech)
        if prop_decrease is None:
            if "possible_background_music" in conditions:
                used_prop_decrease = 0.25
            elif "heavy_background_noise" in conditions:
                used_prop_decrease = 0.80
            elif "moderate_background_noise" in conditions:
                used_prop_decrease = 0.65
            else:
                used_prop_decrease = 0.20

        cleaned_audio = np.asarray(
            nr.reduce_noise(y=cleaned_audio, sr=sr, prop_decrease=used_prop_decrease),
            dtype=np.float32,
        )
        cleaned_audio = np.nan_to_num(cleaned_audio, nan=0.0, posinf=0.0, neginf=0.0)
        steps_applied.append(f"noisereduce(prop_decrease={used_prop_decrease})")

        # 4. Mild echo / reverb tail suppression when echo detected
        if "echo_or_reverb" in conditions:
            cleaned_audio = _mild_dereverb(cleaned_audio, sr)
            steps_applied.append("mild_dereverb_tail_attenuation")

        # 5. Trim leading/trailing silence
        if trim_top_db is not None and trim_top_db > 0:
            trimmed, _ = librosa.effects.trim(cleaned_audio, top_db=trim_top_db)
            if trimmed.size >= int(0.1 * sr):
                cleaned_audio = trimmed.astype(np.float32)
                steps_applied.append(f"trim_edge_silence(top_db={trim_top_db})")
            else:
                steps_applied.append("trim_edge_silence_skipped(would_remove_too_much)")

        # 6. Collapse extreme internal dead-air gaps (> 1.5 s)
        if collapse_long_silence and "excessive_silence" in conditions:
            cleaned_audio, internal_silence_trimmed_s = _collapse_long_internal_silence(
                cleaned_audio, sr, max_gap_seconds=MAX_INTERNAL_GAP_SECONDS
            )
            if internal_silence_trimmed_s > 0:
                steps_applied.append(
                    f"collapse_internal_silence(removed={internal_silence_trimmed_s:.2f}s)"
                )

        # 7. Gentle dynamic range compression when extreme volume swings exist
        if "extreme_volume_swings" in conditions:
            cleaned_audio = _soft_compress(cleaned_audio, drive=1.8)
            steps_applied.append("soft_dynamic_compression")

        # 8. Smart RMS target leveling for very quiet audio, else peak normalize to -1 dBFS
        if normalize and float(np.max(np.abs(cleaned_audio))) > 1e-6:
            cur_rms = float(np.sqrt(np.mean(np.square(cleaned_audio))))
            if "very_quiet" in conditions and cur_rms > 1e-6:
                target_rms = 10.0 ** (TARGET_RMS_DBFS / 20.0)
                gain = min(target_rms / cur_rms, HEADROOM_PEAK / float(np.max(np.abs(cleaned_audio))))
                cleaned_audio = (cleaned_audio * gain).astype(np.float32)
                steps_applied.append(f"rms_boost_to_{int(TARGET_RMS_DBFS)}dbfs")
            else:
                cleaned_audio = (
                    librosa.util.normalize(cleaned_audio) * HEADROOM_PEAK
                ).astype(np.float32)
                steps_applied.append("peak_normalize(-1 dBFS)")

    after_quality = measure_audio_quality(cleaned_audio, sr)
    after_conditions = diagnose_audio_conditions(after_quality)

    output_path = output_dir / f"{input_path.stem}_clean.wav"
    sf.write(str(output_path), cleaned_audio, sr)

    metrics: dict[str, Any] = {
        "input_file": input_path.name,
        "output_file": output_path.name,
        "decoder": decoder,
        "prop_decrease": used_prop_decrease,
        "adaptive_denoise": prop_decrease is None,
        "trim_top_db": trim_top_db,
        "normalized": normalize and not before_quality["is_silent"],
        "conditions_detected": conditions,
        "conditions_remaining": after_conditions,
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
        "internal_silence_trimmed_seconds": internal_silence_trimmed_s,
    }
    return output_path, metrics


def preprocess_audio(
    input_path: str | Path,
    output_dir: str | Path = "data/processed/audio",
    target_sr: int = 16000,
    prop_decrease: float | None = 0.65,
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
            out, m = preprocess_audio_with_metrics(file_path, prop_decrease=None)
            b_snr = m["before"]["estimated_snr_db"]
            a_snr = m["after"]["estimated_snr_db"]
            conds = ", ".join(m["conditions_detected"]) or "clean"
            print(
                f"Processed: {file_path.name} -> {out} "
                f"[conditions: {conds}] "
                f"(SNR: {b_snr:.1f} -> {a_snr:.1f} dB, "
                f"dur: {m['before']['duration_seconds']:.2f}s -> {m['after']['duration_seconds']:.2f}s)"
            )

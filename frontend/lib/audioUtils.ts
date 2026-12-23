/**
 * Decodes real audio bytes using Web Audio API (AudioContext.decodeAudioData)
 * to extract actual duration and normalized waveform peak bars (0.08 – 1.0).
 */
export async function decodeAudioWaveform(
  source: ArrayBuffer,
  barCount = 72
): Promise<{ durationSeconds: number; peaks: number[] }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx) {
    throw new Error("Web Audio API is not supported in this browser.");
  }

  const audioCtx = new AudioCtx();
  try {
    // Copy buffer so caller's buffer isn't detached
    const decoded = await audioCtx.decodeAudioData(source.slice(0));
    const channelData = decoded.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const rawPeaks: number[] = [];

    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let maxAmp = 0;
      for (let j = start; j < end; j++) {
        const amp = Math.abs(channelData[j]);
        if (amp > maxAmp) maxAmp = amp;
      }
      rawPeaks.push(maxAmp);
    }

    const globalMax = Math.max(0.01, ...rawPeaks);
    const normalized = rawPeaks.map((p) =>
      Number(Math.max(0.08, Math.min(1, p / globalMax)).toFixed(3))
    );

    return {
      durationSeconds: Number(decoded.duration.toFixed(2)),
      peaks: normalized,
    };
  } finally {
    void audioCtx.close().catch(() => {});
  }
}

export function formatAudioTime(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "00:00";
  }
  const mins = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const secs = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${mins}:${secs}`;
}

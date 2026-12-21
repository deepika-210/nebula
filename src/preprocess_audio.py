from pathlib import Path
import librosa
import noisereduce as nr
import soundfile as sf


def preprocess_audio(
    input_path: str | Path,
    output_dir: str | Path = "data/processed/audio",
    target_sr: int = 16000,
) -> Path:
    """Load audio, resample to 16 kHz mono, reduce noise, and save as WAV."""
    input_path = Path(input_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    audio, sr = librosa.load(input_path, sr=target_sr, mono=True)
    cleaned_audio = nr.reduce_noise(y=audio, sr=sr, prop_decrease=0.25)



    output_path = output_dir / f"{input_path.stem}_clean.wav"
    sf.write(output_path, cleaned_audio, sr)
    return output_path


if __name__ == "__main__":
    raw_dir = Path("data/audio/raw")
    audio_files = list(raw_dir.glob("*.wav")) + list(raw_dir.glob("*.mp3"))

    if not audio_files:
        print(f"No .wav or .mp3 files found in {raw_dir}. Add one to test!")
    else:
        for file_path in audio_files:
            out = preprocess_audio(file_path)
            print(f"Processed: {file_path.name} -> {out}")

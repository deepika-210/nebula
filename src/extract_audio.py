from pathlib import Path
import librosa
from faster_whisper import WhisperModel
from pydantic import BaseModel


class TranscriptResult(BaseModel):
    file: str
    language: str
    text: str


def transcribe_audio(
    audio_path: str | Path,
    model_size: str = "base",
    device: str = "cpu",
    compute_type: str = "int8",
    language: str = "en",
) -> TranscriptResult:
    """Transcribe an audio file using Faster-Whisper."""
    audio_path = Path(audio_path)
    model = WhisperModel(model_size, device=device, compute_type=compute_type)

    # Load with librosa to avoid PyAV 'metadata_errors' version mismatch
    audio, _ = librosa.load(str(audio_path), sr=16000, mono=True)
    segments, info = model.transcribe(audio, beam_size=5, language=language)
    full_text = " ".join(segment.text.strip() for segment in segments)

    return TranscriptResult(
        file=audio_path.name,
        language=info.language,
        text=full_text,
    )


if __name__ == "__main__":
    processed_dir = Path("data/processed/audio")
    clean_files = list(processed_dir.glob("*_clean.wav"))

    if not clean_files:
        print(f"No cleaned files in {processed_dir}. Run preprocess_audio.py first!")
    else:
        for file_path in clean_files:
            result = transcribe_audio(file_path)
            print(f"\n[{result.file}] ({result.language})")
            print(f"Transcript: {result.text}")

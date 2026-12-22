import sys
from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image

# Allow importing modules from src/
SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from ingest import IngestionError, validate_and_classify
from pipeline import str_to_bool


def test_missing_file_blocked(tmp_path: Path):
    missing = tmp_path / "does_not_exist.jpg"
    with pytest.raises(IngestionError, match="File not found"):
        validate_and_classify(missing)


def test_empty_file_blocked(tmp_path: Path):
    empty_img = tmp_path / "empty.jpg"
    empty_img.write_bytes(b"")
    with pytest.raises(IngestionError, match="Empty \\(0-byte\\)"):
        validate_and_classify(empty_img)


def test_unsupported_extension_blocked(tmp_path: Path):
    bad_file = tmp_path / "notes.txt"
    bad_file.write_text("not an image or wav", encoding="utf-8")
    with pytest.raises(IngestionError, match="Unsupported file extension"):
        validate_and_classify(bad_file)


def test_corrupt_or_directory_path_blocked(tmp_path: Path):
    subdir = tmp_path / "folder.wav"
    subdir.mkdir()
    with pytest.raises(IngestionError, match="not a file"):
        validate_and_classify(subdir)


def test_valid_image_classified(tmp_path: Path):
    valid_img = tmp_path / "receipt.jpg"
    image_bytes = BytesIO()
    Image.new("RGB", (1, 1), "white").save(image_bytes, format="JPEG")
    valid_img.write_bytes(image_bytes.getvalue())
    meta = validate_and_classify(valid_img)
    assert meta["media_type"] == "image"
    assert meta["extension"] == ".jpg"
    assert meta["size_bytes"] > 0


def test_invalid_image_content_blocked(tmp_path: Path):
    invalid_img = tmp_path / "receipt.jpg"
    invalid_img.write_text("This is not a valid image file", encoding="utf-8")
    with pytest.raises(IngestionError, match="Invalid image file"):
        validate_and_classify(invalid_img)


def test_valid_audio_classified(tmp_path: Path):
    valid_wav = tmp_path / "clip.wav"
    valid_wav.write_bytes(b"RIFF" + b"\x00" * 32)
    meta = validate_and_classify(valid_wav)
    assert meta["media_type"] == "audio"
    assert meta["extension"] == ".wav"
    assert meta["size_bytes"] > 0


def test_str_to_bool_parsing():
    assert str_to_bool("true") is True
    assert str_to_bool("1") is True
    assert str_to_bool("false") is False
    assert str_to_bool("0") is False
    with pytest.raises(Exception):
        str_to_bool("maybe")
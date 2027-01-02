import sys
from io import BytesIO
from pathlib import Path

from types import SimpleNamespace

import numpy as np
import pytest
from PIL import Image

# Allow importing modules from src/
SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

import extract_image
import image_utils
from ingest import IngestionError, validate_and_classify
from pipeline import run_pipeline, str_to_bool
from preprocess_image import (
    apply_clahe,
    detect_text_angle,
    normalize_illumination,
    preprocess_image,
    preprocess_image_array,
    preprocess_image_array_detailed,
    process_path,
    rotate_image,
    scale_for_ocr,
    to_ink_grayscale,
    unsharp_mask_sharpen,
)


def _build_text_pdf_bytes(lines: list[str]) -> bytes:
    """Create a valid minimal single-page PDF containing selectable embedded text."""
    escaped_ops = []
    y = 740
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        escaped_ops.append(f"BT /F1 12 Tf 50 {y} Td ({safe}) Tj ET")
        y -= 18
    stream = "\n".join(escaped_ops).encode("latin-1")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("latin-1")
            + stream
            + b"\nendstream\nendobj\n"
        ),
    ]

    buf = BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(buf.tell())
        buf.write(obj)
    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("latin-1"))
    buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    )
    return buf.getvalue()


def _build_scanned_pdf(path: Path) -> None:
    """Create a valid single-page image-only (scanned) PDF using Pillow."""
    img = Image.new("RGB", (400, 300), "white")
    img.save(path, format="PDF")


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
    assert meta["input_format"] == "jpeg"
    assert meta["needs_conversion"] is False
    assert meta["size_bytes"] > 0


@pytest.mark.parametrize(
    ("filename", "pil_format", "expected_format"),
    [
        ("receipt.jpeg", "JPEG", "jpeg"),
        ("receipt.png", "PNG", "png"),
        ("receipt.webp", "WEBP", "webp"),
        ("scan.bmp", "BMP", "bmp"),
        ("scan.tiff", "TIFF", "tiff"),
    ],
)
def test_multiple_image_formats_accepted(
    tmp_path: Path, filename: str, pil_format: str, expected_format: str
):
    path = tmp_path / filename
    Image.new("RGB", (24, 16), "white").save(path, format=pil_format)
    meta = validate_and_classify(path)
    assert meta["media_type"] == "image"
    assert meta["input_format"] == expected_format

    processed, _ = preprocess_image(path)
    assert processed.ndim == 2
    assert processed.size > 0


def test_transparent_png_composited_on_white(tmp_path: Path):
    path = tmp_path / "transparent.png"
    img = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
    img.save(path, format="PNG")
    loaded = image_utils.open_image_pil(path)
    assert loaded.mode == "RGB"
    assert loaded.getpixel((5, 5)) == (255, 255, 255)


def test_camera_exif_orientation_corrected(tmp_path: Path):
    path = tmp_path / "camera.jpg"
    img = Image.new("RGB", (40, 20), "white")
    exif = Image.Exif()
    exif[274] = 6  # Rotate 90 CW / 270 CCW for camera portrait shot
    img.save(path, format="JPEG", exif=exif.tobytes())

    loaded = image_utils.open_image_pil(path)
    assert loaded.size == (20, 40)


def test_high_res_image_downscaled():
    large = np.full((4200, 3100, 3), 255, dtype=np.uint8)
    resized = image_utils.resize_bgr_if_needed(large, max_side=3000)
    assert max(resized.shape[:2]) == 3000


def test_heif_header_detection():
    fake_heic = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00"
    assert image_utils.is_heif_header(fake_heic) is True
    assert image_utils.is_heif_header(b"\xff\xd8\xff\xe0" + b"\x00" * 12) is False


def test_heic_validation_or_conversion(tmp_path: Path):
    if not image_utils.is_heif_available():
        heic_path = tmp_path / "photo.heic"
        heic_path.write_bytes(b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00")
        with pytest.raises(IngestionError, match="pillow-heif"):
            validate_and_classify(heic_path)
    else:
        import pillow_heif

        heic_path = tmp_path / "photo.heic"
        heif_file = pillow_heif.from_pillow(Image.new("RGB", (32, 24), "white"))
        heif_file.save(str(heic_path))

        meta = validate_and_classify(heic_path)
        assert meta["media_type"] == "image"
        assert meta["input_format"] == "heic"
        assert meta["needs_conversion"] is True

        converted = image_utils.convert_image_to_standard(
            heic_path, tmp_path / "converted.png", target_format="PNG"
        )
        assert converted.is_file()
        assert converted.suffix == ".png"

        results = process_path(heic_path, tmp_path / "out")
        assert results[0][0].suffix == ".png"
        assert results[0][0].is_file()


def test_invalid_image_content_blocked(tmp_path: Path):
    invalid_img = tmp_path / "receipt.jpg"
    invalid_img.write_text("This is not a valid image file", encoding="utf-8")
    with pytest.raises(IngestionError, match="Invalid image file"):
        validate_and_classify(invalid_img)


def test_text_pdf_end_to_end(tmp_path: Path):
    pdf_path = tmp_path / "receipt_text.pdf"
    pdf_path.write_bytes(
        _build_text_pdf_bytes(
            [
                "ACME SUPERMARKET",
                "SUBTOTAL: 100.00",
                "TAX: 18.00",
                "TOTAL: 118.00",
            ]
        )
    )
    meta = validate_and_classify(pdf_path)
    assert meta["media_type"] == "pdf"
    assert meta["pdf_type"] == "text"
    assert meta["page_count"] == 1

    out = run_pipeline(str(pdf_path), do_preprocess=True, quiet=True)
    assert out["media_type"] == "pdf"
    res = out["result"]
    assert res["source_type"] == "pdf"
    assert res["pdf_type"] == "text"
    assert res["page_count"] == 1
    assert res["subtotal"] == pytest.approx(100.0)
    assert res["tax"] == pytest.approx(18.0)
    assert res["total"] == pytest.approx(118.0)
    assert res["confidence"] == pytest.approx(1.0)


def test_scanned_pdf_uses_ocr(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    pdf_path = tmp_path / "receipt_scanned.pdf"
    _build_scanned_pdf(pdf_path)

    meta = validate_and_classify(pdf_path)
    assert meta["media_type"] == "pdf"
    assert meta["pdf_type"] == "scanned"
    assert meta["page_count"] == 1

    called = {"count": 0}

    def fake_ocr(image: np.ndarray):
        called["count"] += 1
        assert image.ndim == 3 and image.shape[2] == 3
        return ["SUBTOTAL 200.00", "GST 20.00", "GRAND TOTAL 220.00"], [0.95, 0.9, 0.97]

    monkeypatch.setattr(extract_image, "ocr_image_array", fake_ocr)
    result = extract_image.extract_pdf(pdf_path, do_preprocess=True)

    assert called["count"] == 1
    assert result.source_type == "pdf"
    assert result.pdf_type == "scanned"
    assert result.page_count == 1
    assert result.subtotal == pytest.approx(200.0)
    assert result.tax == pytest.approx(20.0)
    assert result.total == pytest.approx(220.0)


def test_hybrid_pdf_combines_text_and_scanned(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    pdf_path = tmp_path / "hybrid.pdf"
    pdf_path.write_bytes(b"%PDF-1.4 dummy")

    fake_pages = [
        {"page_number": 1, "mode": "text", "text": "SUBTOTAL: 50.00\nTAX: 5.00", "image": None},
        {
            "page_number": 2,
            "mode": "scanned",
            "text": "",
            "image": Image.new("RGB", (200, 100), "white"),
        },
    ]
    monkeypatch.setattr(extract_image, "extract_pdf_pages", lambda _path: fake_pages)
    monkeypatch.setattr(
        extract_image,
        "ocr_image_array",
        lambda _img: (["TOTAL: 55.00"], [0.92]),
    )

    result = extract_image.extract_pdf(pdf_path, do_preprocess=False)
    assert result.pdf_type == "hybrid"
    assert result.page_count == 2
    assert result.subtotal == pytest.approx(50.0)
    assert result.tax == pytest.approx(5.0)
    assert result.total == pytest.approx(55.0)


def test_invalid_pdf_blocked(tmp_path: Path):
    fake_pdf = tmp_path / "bad.pdf"
    fake_pdf.write_text("not a pdf at all", encoding="utf-8")
    with pytest.raises(IngestionError, match="Invalid PDF file"):
        validate_and_classify(fake_pdf)


def test_preprocess_process_path_webp(tmp_path: Path):
    webp_path = tmp_path / "shot.webp"
    Image.new("RGB", (64, 48), "white").save(webp_path, format="WEBP")
    results = process_path(webp_path, tmp_path / "processed")
    assert len(results) == 1
    out_path, _ = results[0]
    assert out_path.is_file()
    assert out_path.name == "shot.webp"


def test_preprocess_image_array_handles_grayscale_and_bgr():
    bgr = np.full((60, 80, 3), 240, dtype=np.uint8)
    out_bgr, _ = preprocess_image_array(bgr)
    assert out_bgr.ndim == 2

    gray = np.full((60, 80), 240, dtype=np.uint8)
    out_gray, _ = preprocess_image_array(gray)
    assert out_gray.ndim == 2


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


def test_deskew_straightens_tilted_text():
    import cv2

    canvas = np.full((400, 600), 255, dtype=np.uint8)
    cv2.putText(canvas, "SUBTOTAL 120.00", (80, 150), cv2.FONT_HERSHEY_SIMPLEX, 1.0, 0, 3)
    cv2.putText(canvas, "TOTAL 132.00", (80, 230), cv2.FONT_HERSHEY_SIMPLEX, 1.0, 0, 3)
    for tilt in (-8.0, 8.0):
        mat = cv2.getRotationMatrix2D((300, 200), tilt, 1.0)
        skewed = cv2.warpAffine(canvas, mat, (600, 400), borderValue=255)
        detected = detect_text_angle(skewed)
        fixed = rotate_image(skewed, detected)
        residual = detect_text_angle(fixed)
        assert abs(residual) < 1.0, f"tilt={tilt}, detected={detected}, residual={residual}"


def test_illumination_normalization_brightens_dim_receipt():
    import cv2

    # Dim flat-gray receipt background (~140) with dark gray text (~90)
    img = np.full((300, 400), 140, dtype=np.uint8)
    cv2.putText(img, "TOTAL 262.50", (50, 160), cv2.FONT_HERSHEY_SIMPLEX, 1.0, 90, 3)
    norm, stretched = normalize_illumination(img)
    assert stretched is True
    assert np.median(norm) > 240
    assert norm.min() < 60


def test_red_watermark_suppression():
    # White background (BGR 255,255,255) with pink/red watermark and black ink.
    img = np.full((100, 100, 3), 255, dtype=np.uint8)
    img[10:40, 10:40] = (150, 150, 210)  # pink/red watermark in BGR
    img[60:80, 10:40] = (40, 40, 40)  # dark ink
    gray, suppressed = to_ink_grayscale(img)
    assert suppressed is True
    assert int(gray[25, 25]) > 200
    assert int(gray[70, 25]) < 60


def test_parse_receipt_edge_cases():
    # Unclosed parenthesis with Qty before total
    res1 = extract_image.parse_receipt_fields(
        ["TAX 5.455", "Subtotal 60.000", "TOTAL (Qty 2.00 60.000"],
        [0.95, 0.95, 0.95],
    )
    assert res1["subtotal"] == pytest.approx(60000.0)
    assert res1["tax"] == pytest.approx(5455.0)
    assert res1["total"] == pytest.approx(60000.0)

    # SUB TOTAL with space + discount before TOTAL
    res2 = extract_image.parse_receipt_fields(
        ["Rq SUB TOTAL 194,000", "DISCOUNT 19,400", "lep. TOTAL 174,600"],
        [0.95, 0.95, 0.95],
    )
    assert res2["subtotal"] == pytest.approx(194000.0)
    assert res2["total"] == pytest.approx(174600.0)

    # Sub Total + PB1 + Rounding + Total
    res3 = extract_image.parse_receipt_fields(
        ["Sub Total 63,636", "PB1 (10%) 6,364", "Rounding 0", "Total 70,000"],
        [0.95, 0.95, 0.95, 0.95],
    )
    assert res3["subtotal"] == pytest.approx(63636.0)
    assert res3["tax"] == pytest.approx(6364.0)
    assert res3["total"] == pytest.approx(70000.0)

    # OCR space inside comma-separated amount ("25, 585")
    res4 = extract_image.parse_receipt_fields(
        ["SUBTOTAL 238,000", "Service 17,850", "PB1 25, 585", "TOTAL 281,435"],
        [0.95, 0.95, 0.95, 0.95],
    )
    assert res4["tax"] == pytest.approx(25585.0)
    assert res4["total"] == pytest.approx(281435.0)

    # GRAND TOTAL wins over earlier empty TOTAL
    res5 = extract_image.parse_receipt_fields(
        ["A.MINERAL 1 3,000", "TOTAL", "DPP", "TAX 10.00 %", "GRAND TOTAL: 51,300"],
        [0.95, 0.95, 0.95, 0.95, 0.95],
    )
    assert res5["total"] == pytest.approx(51300.0)


def test_dynamic_row_grouping_scales_with_box_height():
    # Two separate rows with tall (60px) text boxes separated by 80px,
    # and slightly tilted (20px y-offset between label and amount) on the same row.
    fake_page = SimpleNamespace(
        json={
            "res": {
                "rec_texts": ["Subtotal", "1200.00", "Tax", "60.00"],
                "rec_scores": [0.99, 0.99, 0.99, 0.99],
                "rec_polys": [
                    [[10, 100], [180, 100], [180, 160], [10, 160]],
                    [[400, 120], [560, 120], [560, 180], [400, 180]],
                    [[10, 200], [120, 200], [120, 260], [10, 260]],
                    [[400, 220], [520, 220], [520, 280], [400, 280]],
                ],
            }
        }
    )
    lines, _ = extract_image.extract_lines_from_ocr_result([fake_page])
    assert lines == ["Subtotal 1200.00", "Tax 60.00"]


def test_scale_for_ocr_2x_bicubic_upscale():
    small = np.full((300, 400, 3), 240, dtype=np.uint8)
    upscaled, did_upscale = scale_for_ocr(small)
    assert did_upscale is True
    assert upscaled.shape[:2] == (600, 800)


def test_apply_clahe_increases_local_contrast():
    import cv2

    gray = np.full((200, 200), 160, dtype=np.uint8)
    cv2.putText(gray, "ABC", (30, 120), cv2.FONT_HERSHEY_SIMPLEX, 2.0, 130, 4)
    enhanced = apply_clahe(gray)
    assert enhanced.shape == gray.shape
    assert enhanced.dtype == np.uint8
    assert float(enhanced.std()) > float(gray.std())


def test_unsharp_mask_sharpen_and_telemetry():
    import cv2

    img = np.full((120, 160, 3), 240, dtype=np.uint8)
    cv2.putText(img, "123", (20, 80), cv2.FONT_HERSHEY_SIMPLEX, 1.5, (40, 40, 40), 2)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sharp = unsharp_mask_sharpen(gray, amount=1.4, sigma=1.0)
    assert sharp.shape == gray.shape
    assert sharp.dtype == np.uint8

    processed, info = preprocess_image_array_detailed(img)
    assert processed.ndim == 2
    assert info.upscaled is True
    assert info.clahe_applied is True

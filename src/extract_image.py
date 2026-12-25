import gc
import re
from pathlib import Path
from statistics import mean, median

import cv2
import numpy as np

from image_utils import (
    IMAGE_EXTENSIONS,
    MAX_IMAGE_SIDE,
    PDF_EXTENSIONS,
    extract_pdf_pages,
    load_image_bgr,
    normalized_input_format,
    pil_to_bgr,
)
from schemas import ExtractionResult


MAX_IMAGE_SIDE = 3000

ocr = PaddleOCR(
    use_textline_orientation=True,
    lang="en",
    enable_mkldnn=False
)


def parse_amount(text: str) -> float | None:
    text = text.strip()
    text = re.sub(r"(?i)Rp\.?", "", text)
    text = re.sub(r"[$€£]", "", text)
    text = text.strip()

    if "%" in text:
        return None

    matches = re.findall(r"(?<![A-Za-z])[-+]?\d[\d.,]*", text)

    for amount in matches:
        amount = amount.strip()

        if amount.isdigit() and len(amount) < 3:
            continue

        negative = amount.startswith("-")
        amount = amount.lstrip("+-")

        if not amount:
            continue

        if "," in amount and "." in amount:
            if amount.rfind(",") > amount.rfind("."):
                amount = amount.replace(".", "").replace(",", ".")
            else:
                amount = amount.replace(",", "")
        elif "," in amount:
            parts = amount.split(",")
            if len(parts[-1]) == 3:
                amount = "".join(parts)
            else:
                amount = "".join(parts[:-1]) + "." + parts[-1]
        elif "." in amount:
            parts = amount.split(".")
            if len(parts[-1]) == 3:
                amount = "".join(parts)
            elif len(parts[-1]) in (1, 2):
                amount = "".join(parts[:-1]) + "." + parts[-1]

        try:
            value = float(amount)
            return -value if negative else value
        except ValueError:
            continue
        value = _convert_number_string(token)
        if value is not None:
            values.append(value)
    return values


def parse_amount(
    text: str,
    allow_small: bool = False,
    prefer_last: bool = False,
) -> float | None:
    """Extract a single monetary amount from text."""
    # Preserve original behavior when the whole line is purely a percentage.
    if "%" in text and not re.sub(r"\d+(?:[.,]\d+)?\s*%", "", text).strip():
        return None
    if re.search(r"%\s*$", text.strip()) and len(re.findall(r"\d", text)) <= 5:
        stripped = _PERCENT_RE.sub("", text).strip()
        if not any(ch.isdigit() for ch in stripped):
            return None


def normalize(text: str) -> str:

    text = text.upper()

    # OCR substitutions
    text = text.replace("8", "O")
    text = text.replace("0", "O")

    return re.sub(r"[^A-Z]", "", text)


def is_subtotal(text: str) -> bool:

    value = normalize(text)

    patterns = (
        "SUBTOTAL",
        "SUBTOTAI",
        "SUBTOTA",
        "SUBTTL",
        "SUBTOFAL",
        "SUBT0TAL",
        "BUGTOTAL",
        "SUTOTAL",
        "BTOTAL"
    )

    if any(pattern in value for pattern in patterns):
        return True
    return bool(re.search(r"[SB]U[BG].*T[O08]T", text.upper()))


def is_tax(text: str) -> bool:

    upper = text.upper()
    if re.search(r"\b(TAX|GST|CGST|SGST|IGST)\b", upper):
        return True
    if re.search(r"PB\s*[-.]?\s*1", upper):
        return True

    return False


def is_total(text: str) -> bool:
    upper = text.upper()
    if re.search(r"TOTAL\s*(DISC|DISCOUNT)", upper):
        return False
    if re.search(r"TOTAL\s*(ITEMS|QTY|QUANTITY|KEMBALIAN)", upper):
        return False
    return bool(re.search(r"\b(GRAND\s*TOTAL|TOTAL\s*SALES|TOTAL)\b", upper))


def is_payment(text: str) -> bool:

    upper = text.upper()

    return bool(
        re.search(
            r"\b(CASH|CARD|PAYMENT|TUNAI|CHANGE|KEMBALIAN|VISA|EDC|COUPON)\b",
            upper
        )
    )


def extract_amount_from_line(line: str, field: str) -> float | None:
    cleaned = line.upper()

    if field == "subtotal":
        cleaned = re.sub(r"[SB]U[BG][\s-]*T[O08]T[A4]I?", " ", cleaned)
    elif field == "tax":
        cleaned = re.sub(r"PB\s*[-.]?\s*1", " ", cleaned)
        cleaned = re.sub(r"\b(TAX|GST|CGST|SGST|IGST)\b", " ", cleaned)
    elif field == "total":
        cleaned = re.sub(r"GRAND\s*TOTAL|TOTAL\s*SALES|TOTAL", " ", cleaned)

    cleaned = re.sub(r"\([^)]*\)", " ", cleaned)
    cleaned = re.sub(r"\d+(?:[.,]\d+)?\s*%", " ", cleaned)
    return parse_amount(cleaned)


def find_field_amount(
    lines: list[str],
    scores: list[float],
    index: int,
    field: str,
    lookahead: int = 3,
):

    line = lines[index]

    # First check for an actual inline amount
    amount = extract_amount_from_line(line, field)

    if amount is not None and amount >= 0:
        return amount, scores[index]

    # Search following OCR lines
    for j in range(
        index + 1,
        min(index + lookahead + 1, len(lines))
    ):

        current = lines[j].strip()
        if is_subtotal(current) or is_tax(current) or is_total(current) or is_payment(current):
            break
        amount = parse_amount(current)
        if amount is not None and amount >= 0:
            return amount, scores[j]

    return None, None


def find_total(lines: list[str], scores: list[float]):
    for i, line in enumerate(lines):

        if not is_total(line):
            continue
        is_grand = is_grand_total(line)
        base_priority = 3 if is_grand else 2

        # 1. FIRST: check inline on the TOTAL line (e.g. "TOTAL: 531.00" or "TOTAL: 174,600")
        inline_amount = extract_amount_from_line(line, "total")
        if inline_amount is not None and inline_amount >= 0:
            return inline_amount, scores[i]

        # 2. SECOND: check lines AFTER TOTAL
        for j in range(i + 1, min(i + 6, len(lines))):
            current = lines[j].strip()
            if is_payment(current) or is_subtotal(current) or is_tax(current) or is_total(current):
                break
            amount = parse_amount(current)
            if amount is not None and amount >= 0:
                return amount, scores[j]

        # 3. LAST: check line right BEFORE TOTAL (skip tax/discount/payment lines)
        if i > 0:
            previous = lines[i - 1].strip()
            if (
                not is_payment(previous)
                and not is_tax(previous)
                and "DISC" not in previous.upper()
            ):
                previous_amount = parse_amount(previous)
                if previous_amount is not None and previous_amount >= 0:
                    return previous_amount, scores[i - 1]

    return None, None


# ============================================================
# IMAGE PREPROCESSING
# ============================================================

def preprocess_image(image_path: str):
    img = cv2.imread(str(image_path))
    if img is None:
        raise ValueError(f"Unable to load image: {image_path}")

    height, width = img.shape[:2]
    if max(height, width) > MAX_IMAGE_SIDE:
        scale = MAX_IMAGE_SIDE / max(height, width)
        img = cv2.resize(
            img,
            (int(width * scale), int(height * scale)),
            interpolation=cv2.INTER_AREA
        )
    return img


def extract_image(image_path: str) -> ExtractionResult:
    image_path = str(image_path)
    if not Path(image_path).is_file():
        raise FileNotFoundError(image_path)

    image = preprocess_image(image_path)
    result = ocr.predict(image)

    lines = []
    scores = []

    if result:
        for page in result:
            data = page.json["res"]
            texts = data.get("rec_texts", [])
            rec_scores = data.get("rec_scores", [])
            polys = data.get("rec_polys")
            if polys is None:
                polys = data.get("dt_polys")

            if polys is not None and len(polys) > 0:
                items = []
                for poly, text, score in zip(polys, texts, rec_scores):
                    xs = [p[0] for p in poly]
                    ys = [p[1] for p in poly]
                    items.append({
                        "text": str(text).strip(),
                        "score": float(score),
                        "x_min": min(xs),
                        "y_center": sum(ys) / len(ys)
                    })

                items.sort(key=lambda d: d["y_center"])

                rows = []
                y_tolerance = 15
                for item in items:
                    placed = False
                    for row in rows:
                        row_y = sum(x["y_center"] for x in row) / len(row)
                        if abs(item["y_center"] - row_y) <= y_tolerance:
                            row.append(item)
                            placed = True
                            break
                    if not placed:
                        rows.append([item])

                for row in rows:
                    row.sort(key=lambda d: d["x_min"])
                    lines.append(" ".join(x["text"] for x in row))
                    scores.append(mean(x["score"] for x in row))
            else:
                for text, score in zip(texts, rec_scores):
                    lines.append(str(text))
                    scores.append(float(score))

    return lines, scores


def ocr_image_array(image: np.ndarray) -> tuple[list[str], list[float]]:
    """Run PaddleOCR on an in-memory BGR image array and return ordered lines + scores."""
    if image.ndim == 2:
        image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
    result = get_ocr().predict(image)
    return extract_lines_from_ocr_result(result)


def _amounts_match(a: float, b: float) -> bool:
    return abs(a - b) <= max(1.0, max(abs(a), abs(b)) * 0.005)


def _select_best_fields(
    sub_candidates: list[dict],
    tax_candidates: list[dict],
    tot_candidates: list[dict],
    discount_val: float | None,
    service_val: float | None,
    rounding_val: float | None,
) -> tuple[dict | None, dict | None, dict | None]:
    """Choose the best (subtotal, tax, total) using priority + arithmetic consistency."""
    best_sub = max(sub_candidates, key=lambda c: (c["score"], c["index"])) if sub_candidates else None
    best_tax = max(tax_candidates, key=lambda c: (c["score"], c["index"])) if tax_candidates else None
    best_tot = (
        max(tot_candidates, key=lambda c: (c["priority"], c["index"], c["score"]))
        if tot_candidates
        else None
    )

    if not tot_candidates or not sub_candidates:
        return best_sub, best_tax, best_tot

    disc = abs(discount_val) if discount_val is not None else 0.0
    svc = service_val if service_val is not None else 0.0
    rnd = rounding_val if rounding_val is not None else 0.0

    # Check if any candidate triple reconciles mathematically.
    best_combo = None
    best_rank = (-1.0, -1.0, -1.0)
    tax_options: list[dict | None] = list(tax_candidates) if tax_candidates else [None]

    for sc in sub_candidates:
        for tc in tax_options:
            tax_amt = tc["value"] if tc is not None else 0.0
            for totc in tot_candidates:
                sv, tv = sc["value"], totc["value"]
                matched = (
                    _amounts_match(sv + tax_amt + svc + rnd - disc, tv)
                    or _amounts_match(sv + tax_amt + svc + rnd, tv)
                    or _amounts_match(sv + tax_amt, tv)
                    or (tc is None and _amounts_match(sv - disc, tv))
                    or (tc is None and _amounts_match(sv, tv))
                )
                if not matched:
                    continue
                score_sum = sc["score"] + totc["score"] + (tc["score"] if tc else 0.0)
                rank = (totc["priority"], float(totc["is_grand"]), score_sum)
                if rank > best_rank:
                    best_rank = rank
                    best_combo = (sc, tc, totc)

    if best_combo is not None:
        return best_combo
    return best_sub, best_tax, best_tot


def parse_receipt_fields(lines: list[str], scores: list[float]) -> dict:
    """Extract subtotal, tax, total, and average confidence from ordered text lines."""
    sub_candidates: list[dict] = []
    tax_candidates: list[dict] = []
    discount_val: float | None = None
    service_val: float | None = None
    rounding_val: float | None = None

    # SUBTOTAL
    for i, line in enumerate(lines):

        if is_subtotal(line):

            amount, confidence = find_field_amount(
                lines,
                scores,
                i,
                "subtotal"
            )

            if amount is not None:
                subtotal = amount
                field_confidences["subtotal"] = confidence

    for i, line in enumerate(lines):
        if is_tax(line):

            amount, confidence = find_field_amount(
                lines,
                scores,
                i,
                "tax"
            )

            if amount is not None:
                tax = amount
                field_confidences["tax"] = confidence

    total, confidence = find_total(lines, scores)
    field_confidences["total"] = confidence

    valid = [v for v in field_confidences.values() if v is not None]
    average_confidence = mean(valid) if valid else None

    return ExtractionResult(
        source_type="image",
        source_file=image_path,
        raw_text=fields["raw_text"],
        input_format=normalized_input_format(path_obj),
        subtotal=fields["subtotal"],
        tax=fields["tax"],
        total=fields["total"],
        confidence=fields["confidence"],
    )


# ============================================================
# BATCH TEST
# ============================================================

if __name__ == "__main__":

    folder = Path("data/receipts/raw")
    files = sorted(
        path for path in folder.iterdir() if path.is_file() and path.suffix.lower() in supported
    )

    print(f"Found {len(files)} images")
    success = 0
    partial = 0
    failed = 0

    for path in files:

        print("\n" + "=" * 50)
        print("Processing:", path.name)
        print("=" * 50)

        try:

            result = extract_image(str(path))
            print("Subtotal:", result.subtotal)
            print("Tax:", result.tax)
            print("Total:", result.total)
            print("Confidence:", result.confidence)

            if all(
                value is not None
                for value in (
                    result.subtotal,
                    result.tax,
                    result.total
                )
            ):
                success += 1
                print("SUCCESS")

            else:
                partial += 1
                print("PARTIAL")

        except Exception as exc:

            failed += 1
            print("FAILED:", exc)

        finally:
            gc.collect()

    print("\n========== SUMMARY ==========")
    print("Total:", len(files))
    print("Successful:", success)
    print("Partial:", partial)
    print("Failed:", failed)
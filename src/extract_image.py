
import re
import cv2
import gc

from pathlib import Path
from statistics import mean
from paddleocr import PaddleOCR
from schemas import ExtractionResult


MAX_IMAGE_SIDE = 3000

ocr = PaddleOCR(
    use_textline_orientation=True,
    lang="en",
    enable_mkldnn=False
)


# ============================================================
# AMOUNT PARSING
# ============================================================

def parse_amount(text: str) -> float | None:

    text = text.strip()

    # Remove currency symbols
    text = re.sub(r"(?i)Rp\.?", "", text)
    text = re.sub(r"[$€£]", "", text)
    text = text.strip()

    # Ignore percentages
    if "%" in text:
        return None

    # Extract numeric candidates
    matches = re.findall(
        r"(?<![A-Za-z])[-+]?\d[\d.,]*",
        text
    )

    for amount in matches:

        amount = amount.strip()

        # Ignore small standalone integers (usually quantities)
        if amount.isdigit() and len(amount) < 3:
            continue

        negative = amount.startswith("-")
        amount = amount.lstrip("+-")

        if not amount:
            continue

        if "," in amount and "." in amount:

            if amount.rfind(",") > amount.rfind("."):
                amount = (
                    amount.replace(".", "")
                    .replace(",", ".")
                )
            else:
                amount = amount.replace(",", "")

        elif "," in amount:

            parts = amount.split(",")

            if len(parts[-1]) == 3:
                amount = "".join(parts)
            else:
                amount = (
                    "".join(parts[:-1])
                    + "."
                    + parts[-1]
                )

        elif "." in amount:

            parts = amount.split(".")

            # Indonesian thousands separator
            if len(parts[-1]) == 3:
                amount = "".join(parts)

            elif len(parts[-1]) in (1, 2):
                amount = (
                    "".join(parts[:-1])
                    + "."
                    + parts[-1]
                )

        try:
            value = float(amount)
            return -value if negative else value

        except ValueError:
            continue

    return None


# ============================================================
# LABEL DETECTION
# ============================================================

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
        "SUBT0TAL"
    )

    if any(pattern in value for pattern in patterns):
        return True

    # Handle split OCR labels
    return bool(
        re.search(r"SUB.*T[O0]T", text.upper())
    )


def is_tax(text: str) -> bool:

    upper = text.upper()

    if re.search(
        r"\b(TAX|GST|CGST|SGST|IGST)\b",
        upper
    ):
        return True

    if re.search(r"PB\s*[-.]?\s*1", upper):
        return True

    return False


def is_total(text: str) -> bool:

    upper = text.upper()

    # Do not confuse total discount with actual total
    if re.search(
        r"TOTAL\s*(DISC|DISCOUNT)",
        upper
    ):
        return False

    if re.search(
        r"TOTAL\s*(ITEMS|QTY|QUANTITY|KEMBALIAN)",
        upper
    ):
        return False

    return bool(
        re.search(
            r"\b(GRAND\s*TOTAL|TOTAL\s*SALES|TOTAL)\b",
            upper
        )
    )


def is_payment(text: str) -> bool:

    upper = text.upper()

    return bool(
        re.search(
            r"\b(CASH|CARD|PAYMENT|TUNAI|CHANGE|"
            r"KEMBALIAN|VISA|EDC|COUPON)\b",
            upper
        )
    )


# ============================================================
# AMOUNT EXTRACTION
# ============================================================

def extract_amount_from_line(
    line: str,
    field: str
) -> float | None:

    cleaned = line.upper()

    # Remove field label
    if field == "subtotal":

        cleaned = re.sub(
            r"SUB[\s-]*T[O0]T[A4]I?",
            " ",
            cleaned
        )

    elif field == "tax":

        cleaned = re.sub(
            r"PB\s*[-.]?\s*1",
            " ",
            cleaned
        )

        cleaned = re.sub(
            r"\b(TAX|GST|CGST|SGST|IGST)\b",
            " ",
            cleaned
        )

    elif field == "total":

        cleaned = re.sub(
            r"GRAND\s*TOTAL|TOTAL\s*SALES|TOTAL",
            " ",
            cleaned
        )

    # Ignore quantities and percentages in parentheses
    cleaned = re.sub(
        r"\([^)]*\)",
        " ",
        cleaned
    )

    cleaned = re.sub(
        r"\d+(?:[.,]\d+)?\s*%",
        " ",
        cleaned
    )

    # Remove text identifiers and item quantities
    return parse_amount(cleaned)


def find_field_amount(
    lines: list[str],
    scores: list[float],
    index: int,
    field: str,
    lookahead: int = 3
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

        # Stop at another field
        if (
            is_subtotal(current)
            or is_tax(current)
            or is_total(current)
            or is_payment(current)
        ):
            break

        amount = parse_amount(current)

        if amount is not None and amount >= 0:
            return amount, scores[j]

    return None, None


# ============================================================
# TOTAL EXTRACTION
# ============================================================

def find_total(
    lines: list[str],
    scores: list[float]
):

    for i, line in enumerate(lines):

        if not is_total(line):
            continue

        # Special case: amount before TOTAL
        # Example:
        # 63.000
        # TOTAL
        # CASH
        #
        # The amount before TOTAL is the bill total.

        if i > 0:

            previous = lines[i - 1].strip()

            previous_amount = parse_amount(previous)

            if (
                previous_amount is not None
                and previous_amount >= 0
                and not is_payment(previous)
            ):
                return previous_amount, scores[i - 1]

        # Search after TOTAL
        for j in range(
            i + 1,
            min(i + 6, len(lines))
        ):

            current = lines[j].strip()

            # Never cross payment or another field
            if is_payment(current):
                break

            if (
                is_subtotal(current)
                or is_tax(current)
                or is_total(current)
            ):
                break

            amount = parse_amount(current)

            if amount is not None and amount >= 0:
                return amount, scores[j]

    return None, None


# ============================================================
# IMAGE PREPROCESSING
# ============================================================

def preprocess_image(image_path: str):

    img = cv2.imread(str(image_path))

    if img is None:
        raise ValueError(
            f"Unable to load image: {image_path}"
        )

    height, width = img.shape[:2]

    if max(height, width) > MAX_IMAGE_SIDE:

        scale = MAX_IMAGE_SIDE / max(height, width)

        img = cv2.resize(
            img,
            (
                int(width * scale),
                int(height * scale)
            ),
            interpolation=cv2.INTER_AREA
        )

    return img


# ============================================================
# MAIN EXTRACTION
# ============================================================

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

            for text, score in zip(
                data["rec_texts"],
                data["rec_scores"]
            ):

                lines.append(str(text))
                scores.append(float(score))

    raw_text = "\n".join(lines)

    subtotal = None
    tax = None
    total = None

    field_confidences = {
        "subtotal": None,
        "tax": None,
        "total": None
    }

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

    # TAX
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

    # TOTAL
    total, confidence = find_total(lines, scores)

    field_confidences["total"] = confidence

    valid = [
        value
        for value in field_confidences.values()
        if value is not None
    ]

    average_confidence = (
        mean(valid) if valid else None
    )

    return ExtractionResult(
        source_type="image",
        source_file=image_path,
        raw_text=raw_text,
        subtotal=subtotal,
        tax=tax,
        total=total,
        confidence=average_confidence
    )


# ============================================================
# BATCH TEST
# ============================================================

if __name__ == "__main__":

    folder = Path("data/receipts/raw")

    files = sorted(
        list(folder.glob("*.jpg"))
        + list(folder.glob("*.jpeg"))
        + list(folder.glob("*.png"))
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


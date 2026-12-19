
import re
from pathlib import Path
from statistics import mean

from paddleocr import PaddleOCR
from schemas import ExtractionResult


# Initialize PaddleOCR
ocr = PaddleOCR(
    use_textline_orientation=True,
    lang="en",
    enable_mkldnn=False
)


def extract_image(image_path: str) -> ExtractionResult:
    """
    Extract receipt information from an image using PaddleOCR.

    Args:
        image_path: Path to the receipt image.

    Returns:
        ExtractionResult containing OCR text, subtotal, tax,
        total and confidence.
    """

    image_path = str(image_path)

    # Check whether image exists
    if not Path(image_path).is_file():
        raise FileNotFoundError(f"Image not found: {image_path}")

    # 1. Run PaddleOCR
    result = ocr.predict(image_path)

    # 2. Initialize storage
    extracted_lines = []
    confidence_scores = []

    # 3. Extract detected text and confidence scores
    if result:
        for page in result:

            data = page.json["res"]

            texts = data["rec_texts"]
            scores = data["rec_scores"]

            for text, score in zip(texts, scores):

                extracted_lines.append(str(text))
                confidence_scores.append(float(score))

    # Combine all detected text
    raw_text = "\n".join(extracted_lines)

    # 4. Regex pattern for monetary amounts
    amount_pattern = r"[-+]?\s*(?:₹|Rs\.?\s*)?\s*\d[\d,]*(?:\.\d{1,2})?"

    subtotal = None
    tax = None
    total = None

    field_confidences = {
        "subtotal": None,
        "tax": None,
        "total": None
    }

    # 5. Extract subtotal, tax and total

    amount_pattern = r"[-+]?\d[\d,]*(?:\.\d{1,3})?"

    for i, line in enumerate(extracted_lines):

        upper_line = line.upper().strip()

        # Get amount from the same line or the next line
        amount_text = line

        if i + 1 < len(extracted_lines):
            amount_text += " " + extracted_lines[i + 1]

        # --------------------------------
        # Extract SUBTOTAL
        # --------------------------------

        if re.search(r"\bSUB[\s-]?TOTAL\b", upper_line):

            match = re.search(amount_pattern, amount_text)

            if match:
                subtotal = float(match.group().replace(",", ""))
                field_confidences["subtotal"] = confidence_scores[i]

        # --------------------------------
        # Extract TAX
        # --------------------------------

        elif re.search(r"\b(TAX|GST|CGST|SGST|IGST)\b", upper_line):

            match = re.search(amount_pattern, amount_text)

            if match:
                tax = float(match.group().replace(",", ""))
                field_confidences["tax"] = confidence_scores[i]

        # --------------------------------
        # Extract TOTAL
        # --------------------------------

        elif re.search(r"\b(GRAND\s+TOTAL|TOTAL)\b", upper_line):

            # Ignore discount-related totals
            if re.search(r"\b(DISC|DISCOUNT)\b", upper_line):
                continue

            quantity_line_found = False

            # Search the next few OCR lines for the actual total
            for j in range(i + 1, min(i + 7, len(extracted_lines))):

                next_line = extracted_lines[j].strip()
                next_line_upper = next_line.upper()

                # If this line contains QTY or QUANTITY,
                # the following numeric line is likely the quantity.
                if re.search(r"\b(QTY|QUANTITY)\b", next_line_upper):
                    quantity_line_found = True
                    continue

                # Skip the numeric quantity immediately after QTY
                if quantity_line_found:
                    quantity_line_found = False
                    continue

                match = re.search(amount_pattern, next_line)

                if match:

                    amount = float(match.group().replace(",", ""))

                    # Avoid negative discount amounts
                    if amount >= 0:
                        total = amount
                        field_confidences["total"] = confidence_scores[j]
                        break

    # 6. Calculate mean confidence across extracted fields
    valid_confidences = [
        score for score in field_confidences.values()
        if score is not None
    ]

    average_confidence = (
        mean(valid_confidences)
        if valid_confidences
        else None
    )

    # 7. Return structured ExtractionResult
    return ExtractionResult(
        source_type="image",
        source_file=image_path,
        raw_text=raw_text,
        subtotal=subtotal,
        tax=tax,
        total=total,
        confidence=average_confidence
    )


# Test the extractor
if __name__ == "__main__":

    image_path = "data/receipts/raw/receipt_01.jpg"

    extraction = extract_image(image_path)

    print("\n========== OCR EXTRACTION RESULT ==========")

    print("Source:", extraction.source_file)
    print("Raw Text:\n", extraction.raw_text)
    print("Subtotal:", extraction.subtotal)
    print("Tax:", extraction.tax)
    print("Total:", extraction.total)
    print("Confidence:", extraction.confidence)

    print("===========================================")

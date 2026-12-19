
import re
import cv2
from pathlib import Path
from statistics import mean
import gc
from paddleocr import PaddleOCR
from schemas import ExtractionResult


# Image preprocessing configuration
MAX_IMAGE_SIDE = 3000


# Initialize PaddleOCR
ocr = PaddleOCR(
    use_textline_orientation=True,
    lang="en",
    enable_mkldnn=False
)


def preprocess_image(image_path: str):
    """
    Load and resize an image if its largest dimension
    exceeds MAX_IMAGE_SIDE.

    Preserves aspect ratio and does not modify original files.
    """

    img = cv2.imread(str(image_path))

    if img is None:
        raise ValueError(f"Unable to load image: {image_path}")

    height, width = img.shape[:2]
    original_shape = (height, width)

    largest_side = max(height, width)

    if largest_side > MAX_IMAGE_SIDE:

        scale = MAX_IMAGE_SIDE / largest_side

        new_width = int(width * scale)
        new_height = int(height * scale)

        img = cv2.resize(
            img,
            (new_width, new_height),
            interpolation=cv2.INTER_AREA
        )

        print(
            f"Resized: {original_shape} -> {img.shape[:2]}"
        )

    else:
        print(f"No resizing needed: {original_shape}")

    return img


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

    # 1. Load and preprocess image
    processed_image = preprocess_image(image_path)

    # 2. Run PaddleOCR
    result = ocr.predict(processed_image)

    # 3. Initialize storage
    extracted_lines = []
    confidence_scores = []

    # 4. Extract detected text and confidence scores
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

    # 5. Regex pattern for monetary amounts
    amount_pattern = r"[-+]?\d[\d,]*(?:\.\d{1,3})?"

    subtotal = None
    tax = None
    total = None

    field_confidences = {
        "subtotal": None,
        "tax": None,
        "total": None
    }

    # 6. Extract subtotal, tax and total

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

                    if amount >= 0:
                        total = amount
                        field_confidences["total"] = confidence_scores[j]
                        break

    # 7. Calculate mean confidence across extracted fields
    valid_confidences = [
        score for score in field_confidences.values()
        if score is not None
    ]

    average_confidence = (
        mean(valid_confidences)
        if valid_confidences
        else None
    )

    # 8. Return structured ExtractionResult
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

    # Find all receipt images
    image_folder = Path("data/receipts/raw")

    image_files = sorted(
        list(image_folder.glob("*.jpg")) +
        list(image_folder.glob("*.jpeg")) +
        list(image_folder.glob("*.png"))
    )

    print(f"\nFound {len(image_files)} receipt images")

    success_count = 0
    partial_count = 0
    failed_count = 0

    # Process every image
    for image_path in image_files:

        print("\n" + "=" * 50)
        print("Processing:", image_path.name)
        print("=" * 50)

        try:
            extraction = extract_image(str(image_path))

            print("Subtotal:", extraction.subtotal)
            print("Tax:", extraction.tax)
            print("Total:", extraction.total)
            print("Confidence:", extraction.confidence)

            if (
                extraction.subtotal is not None
                and extraction.tax is not None
                and extraction.total is not None
            ):
                print("Status: SUCCESS")
                success_count += 1

            else:
                print("Status: PARTIAL EXTRACTION")
                partial_count += 1

        except Exception as e:
            print("Status: FAILED")
            print("Error:", e)
            failed_count += 1
            
        finally:
            gc.collect()

    print("\n========== BATCH TEST SUMMARY ==========")
    print("Total images:", len(image_files))
    print("Successful:", success_count)
    print("Partial:", partial_count)
    print("Failed:", failed_count)
    print("========================================")

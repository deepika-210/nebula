from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np


def detect_text_angle(image: np.ndarray) -> float:
    """Estimate receipt tilt from the text contours."""
    _, binary = cv2.threshold(
        image, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU
    )

    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(
        binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )

    image_area = image.shape[0] * image.shape[1]
    minimum_area = max(20.0, image_area * 0.00005)
    points = [
        contour
        for contour in contours
        if cv2.contourArea(contour) >= minimum_area
    ]
    if not points:
        return 0.0

    coordinates = np.vstack(points)
    angle = float(cv2.minAreaRect(coordinates)[-1])

    # Convert OpenCV's rectangle angle to an upright-angle in [-45, 45].
    if angle < -45:
        angle += 90
    elif angle > 45:
        angle -= 90
    return angle


def rotate_image(image: np.ndarray, angle: float) -> np.ndarray:
    """Rotate an image to upright while expanding the canvas when needed."""
    height, width = image.shape[:2]
    center = (width / 2.0, height / 2.0)
    matrix = cv2.getRotationMatrix2D(center, -angle, 1.0)

    radians = np.deg2rad(abs(angle))
    new_width = int(round(width * np.cos(radians) + height * np.sin(radians)))
    new_height = int(round(height * np.cos(radians) + width * np.sin(radians)))
    matrix[0, 2] += (new_width - width) / 2.0
    matrix[1, 2] += (new_height - height) / 2.0

    return cv2.warpAffine(
        image,
        matrix,
        (new_width, new_height),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=255,
    )


def preprocess_image(input_path: str | Path) -> tuple[np.ndarray, float]:
    image = cv2.imread(str(input_path))
    if image is None:
        raise ValueError(f"Could not read image: {input_path}")

    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    denoised = cv2.fastNlMeansDenoising(
        gray,
        h=10,
        templateWindowSize=7,
        searchWindowSize=21,
    )

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(denoised)

    angle = detect_text_angle(enhanced)
    deskewed = rotate_image(enhanced, angle)
    return deskewed, angle


def process_path(input_path: Path, output_dir: Path) -> list[tuple[Path, float]]:
    output_dir.mkdir(parents=True, exist_ok=True)

    if input_path.is_file():
        input_files = [input_path]
    elif input_path.is_dir():
        input_files = sorted(
            path
            for path in input_path.iterdir()
            if path.is_file()
            and path.suffix.lower() in {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff"}
        )
    else:
        raise FileNotFoundError(f"Input path does not exist: {input_path}")

    results = []
    for image_path in input_files:
        processed, angle = preprocess_image(image_path)
        output_path = output_dir / image_path.name
        if not cv2.imwrite(str(output_path), processed):
            raise OSError(f"Could not write output image: {output_path}")
        results.append((output_path, angle))
    return results


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Grayscale, denoise, enhance, and deskew receipt images."
    )
    parser.add_argument(
        "input",
        nargs="?",
        default="data/receipts/raw",
        help="Input image or directory (default: data/receipts/raw)",
    )
    parser.add_argument(
        "-o",
        "--output",
        default="data/processed/images",
        help="Output directory (default: data/processed/images)",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    results = process_path(Path(args.input), Path(args.output))
    for output_path, angle in results:
        print(f"{output_path} (detected angle: {angle:.2f} degrees)")


if __name__ == "__main__":
    main()
# NEBULA

NEBULA provides audio and receipt-image processing pipelines for preprocessing media and extracting useful information.

## Prerequisites

- Python 3.10 or later
- A virtual environment is recommended

## Installation

From the repository root, create and activate a virtual environment:

```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

## Speech and Audio Pipeline

Resample and preprocess audio with the configured noise-reduction settings:

```powershell
python src/preprocess_audio.py
```

Evaluate Word Error Rate (WER) against the raw or preprocessed audio:

```powershell
# Evaluate raw audio
python src/evaluate_wer.py --mode raw

# Evaluate preprocessed audio
python src/evaluate_wer.py --mode clean
```

Evaluation output is written under `results/`.

## Receipt & Document Pipeline

The Receipt & Document Pipeline accepts:

- **Standard images**: `.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`, `.tif`, `.tiff`
- **HEIC / HEIF photos**: `.heic`, `.heif` (decoded and converted to standard RGB `.png` via `pillow-heif`)
- **Scanned receipt & camera-captured images**: automatic EXIF orientation correction, alpha-to-white compositing, safe high-resolution downscaling, grayscale/denoising, CLAHE contrast enhancement, and deskewing
- **PDF documents**: `.pdf` — supports **text-based** PDFs (direct embedded text extraction), **scanned** PDFs (page rendering + preprocessing + OCR), and **hybrid** multi-page PDFs

Run the pipeline with preprocessing enabled:

```powershell
python src/pipeline.py --input path\to\receipt.jpg --preprocess true
python src/pipeline.py --input path\to\photo.heic --preprocess true
python src/pipeline.py --input path\to\receipt.webp --preprocess true
python src/pipeline.py --input path\to\invoice.pdf --preprocess true
```

Run extraction without preprocessing:

```powershell
python src/pipeline.py --input path\to\receipt.jpg --preprocess false
```

The pipeline rejects missing, empty, unsupported, unreadable, and invalid image/PDF inputs with a concise error message.

## Testing

Run the test suite from the repository root:

```powershell
python -m pytest -v
```

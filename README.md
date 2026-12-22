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

## Receipt Pipeline

The Receipt Pipeline accepts `.jpg`, `.jpeg`, and `.png` files and runs ingestion, optional preprocessing, and receipt-field extraction.

Run the pipeline with preprocessing enabled:

```powershell
python src/pipeline.py --input path\to\receipt.jpg --preprocess true
```

Run receipt extraction without preprocessing:

```powershell
python src/pipeline.py --input path\to\receipt.jpg --preprocess false
```

The pipeline rejects missing, empty, unsupported, unreadable, and invalid image inputs with a concise error message.

## Testing

Run the test suite from the repository root:

```powershell
python -m pytest -v
```

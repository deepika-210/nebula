# NEXORA (`nebula`)

NEXORA provides a unified dual-track AI pipeline (Receipts/PDFs + Speech/Audio) with preprocessing, multimodal extraction, and independent Week 2 verification.

## Prerequisites

- **Node.js 20+** and `npm` (for the Next.js web workspace in `frontend/`)
- **Python 3.10+** (optional, for the CLI reference scripts in `src/`)
- **MongoDB Atlas** database URI (`MONGODB_URI`)
- **Google Gemini API key** (`GEMINI_API_KEY`)
- **Google OAuth 2.0 credentials** (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`)

## Week 2 Web App Setup & Run (`frontend/`)

1. Install dependencies:

```powershell
npm --prefix frontend install
```

2. Create `frontend/.env.local` (never commit this file):

```env
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=...
GEMINI_API_KEY=...
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<db>?retryWrites=true&w=majority
```

3. Run lint, production build, or local dev server:

```powershell
npm --prefix frontend run dev
npm --prefix frontend run lint
npm --prefix frontend run build
```

## Week 2 Independent Verification Modules

All verification runs deterministically in TypeScript — the LLM never grades itself:

- **`frontend/lib/verification/normalizers.ts`** — US/EU/Indian/currency/credit number parsing, calendar date validation (flags impossible & ambiguous dates), English/Indian amount-in-words parsing, and binary PDF guards (0-byte, `%PDF-` magic bytes, `/Encrypt`, `%%EOF` corruption checks).
- **`frontend/lib/verification/validator.ts`** — Schema & type checks, non-negative amount guards, mathematical checks (`sum(line_items) === total`, `subtotal + tax - discount === total`, `qty * unit_price === amount`, `amount_paid - total === change`), logical date checks (`issue_date <= due_date`), and strict `null` handling for missing/unreadable fields.
- **`frontend/lib/verification/conflictDetector.ts`** — Cross-pass, cross-source, cross-page, and numeric-vs-words conflict detection preserving both conflicting values, explanations, and `evidence` (`source_text` + `page`).
- **`frontend/lib/verification/confidence.ts`** — Documented weighted formula strictly independent of `validation.status`:
  `0.40 * model_confidence + 0.25 * format_regex_match + 0.20 * input_quality + 0.15 * multi_pass_agreement`

Every extraction API route (`/api/analyze`, `/api/analyze-audio`, `/api/analyze-pdf`) returns:

- `fields` — sanitized key-value map (`null` for missing/unreadable)
- `confidence` — `{ score, score_pct, formula, weights, signals }`
- `validation` — `{ status: "PASSED" | "FAILED", failed_rules, missing_fields }`
- `conflicts` — array of detected conflicts with `evidence`
- `evidence` — `{ sources, by_field?, page_count? }`

All Gemini calls route through `frontend/lib/geminiClient.ts` with automatic HTTP `503` / `UNAVAILABLE` retry (1.5s, 3s delays) and model fallback (`gemini-2.5-flash` → `gemini-2.0-flash`). `GET /api/records` enforces dynamic server rendering (`await connection()`) and `Cache-Control: no-store`.

## Python Reference Pipelines (`src/`)

From the repository root, create and activate a virtual environment:

```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

### Speech and Audio Pipeline

```powershell
python src/preprocess_audio.py
python src/evaluate_wer.py --mode raw
python src/evaluate_wer.py --mode clean
```

### Receipt & Document Pipeline

Accepts standard images (`.jpg`, `.jpeg`, `.png`, `.webp`, `.bmp`, `.tif`, `.tiff`), `.heic`/`.heif`, camera scans, and `.pdf` (text-based, scanned, and hybrid):

```powershell
python src/pipeline.py --input path\to\receipt.jpg --preprocess true
python src/pipeline.py --input path\to\invoice.pdf --preprocess true
python src/pipeline.py --input path\to\receipt.jpg --preprocess false
```

### Testing

```powershell
python -m pytest -v
```

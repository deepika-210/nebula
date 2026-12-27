from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field


class LineItem(BaseModel):
    name: str
    quantity: float = Field(default=1.0, gt=0)
    unit_price: Optional[float] = Field(default=None, ge=0)
    total_price: float = Field(ge=0)


class ExtractionResult(BaseModel):
    source_type: Literal["image", "audio", "pdf"]
    source_file: str
    raw_text: str = Field(description="OCR output for images/scanned PDFs, embedded text for text PDFs, or ASR transcript for audio")
    input_format: Optional[str] = None
    pdf_type: Optional[Literal["text", "scanned", "hybrid"]] = None
    page_count: Optional[int] = Field(default=None, ge=1)
    merchant: Optional[str] = None
    transaction_date: Optional[str] = None
    currency: str = "INR"
    items: list[LineItem] = Field(default_factory=list)
    subtotal: Optional[float] = Field(default=None, ge=0)
    tax: Optional[float] = Field(default=None, ge=0)
    total: Optional[float] = Field(default=None, ge=0)
    confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    processed_at: datetime = Field(default_factory=datetime.utcnow)
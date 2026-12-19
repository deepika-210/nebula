
# ==========================================================
# NEBULA - DAY 2
# MEMBER A: CORD-v2 + CUSTOM RECEIPT DATASET
# ==========================================================

import os
import json
from PIL import Image, ImageDraw, ImageFont
from datasets import load_dataset


# ----------------------------------------------------------
# 1. CONFIGURATION
# ----------------------------------------------------------

# Increase Hugging Face download timeout
os.environ["HF_HUB_DOWNLOAD_TIMEOUT"] = "120"
os.environ["HF_HUB_ETAG_TIMEOUT"] = "30"

RAW_DIR = "data/receipts/raw"
CUSTOM_PRINT_DIR = "data/receipts/custom_print"
GROUND_TRUTH_FILE = "data/receipts/ground_truth.json"

os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(CUSTOM_PRINT_DIR, exist_ok=True)


# ----------------------------------------------------------
# 2. HELPER FUNCTION: EXTRACT ANNOTATION VALUES
# ----------------------------------------------------------

def extract_values(gt_parse):

    subtotal_data = gt_parse.get("sub_total", {}) or {}
    total_data = gt_parse.get("total", {}) or {}

    subtotal = subtotal_data.get("subtotal_price")
    tax = subtotal_data.get("tax_price")
    total = total_data.get("total_price")

    return {
        "subtotal": subtotal,
        "tax": tax,
        "total": total
    }


# ----------------------------------------------------------
# 3. LOAD CORD-v2 TEST DATASET
# ----------------------------------------------------------

print("\nLoading CORD-v2 test dataset...")

ds = load_dataset(
    "naver-clova-ix/cord-v2",
    split="test",
    streaming=True
)

print("Dataset loaded successfully!")


# ----------------------------------------------------------
# 4. DOWNLOAD 17 RECEIPT IMAGES
# ----------------------------------------------------------

ground_truth_data = {}

for index, sample in enumerate(ds):

    if index >= 17:
        break

    filename = f"receipt_{index + 1:02d}.jpg"
    image_path = os.path.join(RAW_DIR, filename)

    print(f"\nProcessing {filename}...")

    # Get and save image
    image = sample["image"].convert("RGB")

    if not os.path.exists(image_path):
        image.save(image_path, format="JPEG", quality=95)

    print("Image saved:", image_path)
    print("Image dimensions:", image.size)

    # Convert annotation JSON string into dictionary
    annotation = json.loads(sample["ground_truth"])

    gt_parse = annotation["gt_parse"]

    # Extract financial information
    values = extract_values(gt_parse)

    ground_truth_data[filename] = {
        **values,
        "verified": False,
        "verification_notes": ""
    }

    print("Extracted values:", values)

    print("-" * 45)


# ----------------------------------------------------------
# 5. DEFINE THREE FICTIONAL CUSTOM RECEIPTS
# ----------------------------------------------------------

custom_receipts = [

    {
        "filename": "custom_01.jpg",
        "store": "FRESHMART GROCERY",
        "items": [
            ("Milk", 60.00),
            ("Bread", 40.00),
            ("Rice", 150.00)
        ],
        "subtotal": 250.00,
        "tax": 12.50,
        "total": 262.50
    },

    {
        "filename": "custom_02.jpg",
        "store": "DAILY NEEDS STORE",
        "items": [
            ("Soap", 80.00),
            ("Shampoo", 120.00),
            ("Toothpaste", 100.00)
        ],
        "subtotal": 300.00,
        "tax": 15.00,
        "total": 315.00
    },

    {
        "filename": "custom_03.jpg",
        "store": "TECHZONE ELECTRONICS",
        "items": [
            ("USB Cable", 200.00),
            ("Mouse", 350.00),
            ("Keyboard", 650.00)
        ],
        "subtotal": 1200.00,
        "tax": 60.00,
        "total": 1260.00
    }
]


# ----------------------------------------------------------
# 6. CREATE PRINTABLE CUSTOM RECEIPT IMAGES
# ----------------------------------------------------------

def create_receipt(receipt):

    width = 700
    height = 900

    img = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(img)

    try:
        font = ImageFont.truetype(
            "arial.ttf", 27
        )
        title_font = ImageFont.truetype(
            "arial.ttf", 34
        )
    except OSError:
        font = ImageFont.load_default()
        title_font = font

    y = 40

    def write_line(text, current_font=font):
        nonlocal y
        draw.text(
            (40, y),
            text,
            fill="black",
            font=current_font
        )
        y += 45

    write_line(receipt["store"], title_font)
    write_line("--------------------------------")

    for item, price in receipt["items"]:
        write_line(f"{item:<20} Rs. {price:.2f}")

    write_line("--------------------------------")
    write_line(
        f"Subtotal: Rs. {receipt['subtotal']:.2f}"
    )
    write_line(
        f"Tax:      Rs. {receipt['tax']:.2f}"
    )
    write_line("--------------------------------")
    write_line(
        f"TOTAL:    Rs. {receipt['total']:.2f}",
        title_font
    )

    write_line("--------------------------------")
    write_line("       THANK YOU!")
    write_line("      VISIT AGAIN")

    output_path = os.path.join(
        CUSTOM_PRINT_DIR,
        receipt["filename"].replace(".jpg", ".png")
    )

    img.save(output_path)

    print("Printable receipt created:", output_path)


# ----------------------------------------------------------
# 7. CREATE PRINTABLES AND ADD CUSTOM GROUND TRUTH
# ----------------------------------------------------------

for receipt in custom_receipts:

    create_receipt(receipt)

    ground_truth_data[receipt["filename"]] = {
        "subtotal": f"{receipt['subtotal']:.2f}",
        "tax": f"{receipt['tax']:.2f}",
        "total": f"{receipt['total']:.2f}",
        "verified": False,
        "verification_notes": "Verify against photographed receipt."
    }


# ----------------------------------------------------------
# 8. SAVE GROUND TRUTH JSON
# ----------------------------------------------------------

with open(
    GROUND_TRUTH_FILE,
    "w",
    encoding="utf-8"
) as file:

    json.dump(
        ground_truth_data,
        file,
        indent=4,
        ensure_ascii=False
    )


# ----------------------------------------------------------
# 9. FINAL SUMMARY
# ----------------------------------------------------------

print("\n======================================")
print("NEBULA DAY 2 DATASET PREPARATION")
print("======================================")

print("CORD receipts:", sum(
    name.startswith("receipt_")
    for name in ground_truth_data
))

print("Custom receipts:", sum(
    name.startswith("custom_")
    for name in ground_truth_data
))

print("Total ground truth entries:", len(ground_truth_data))

print("Raw image directory:", RAW_DIR)
print("Custom print directory:", CUSTOM_PRINT_DIR)
print("Ground truth:", GROUND_TRUTH_FILE)

print("\nNext: Photograph the 3 custom receipts,")
print("verify all 20 images and update verified status.")

"""Run the 500-document batch benchmark (1 worker, 4 workers, and resume proof)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "src"
for p in (str(ROOT_DIR), str(SRC_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from batch import run_batch
from batch_store import get_failed_jobs, init_db


def _remove_db(db_path: Path) -> None:
    for ext in ("", "-wal", "-shm"):
        candidate = Path(f"{db_path}{ext}")
        if candidate.exists():
            candidate.unlink()


def main() -> int:
    folder = ROOT_DIR / "data" / "batch_500"
    if not folder.is_dir():
        raise FileNotFoundError(
            f"{folder} not found. Run: python scripts/generate_500_docs.py --out data/batch_500"
        )

    seq_db = ROOT_DIR / "data" / "batch_500_seq.db"
    w4_db = ROOT_DIR / "data" / "batch_500_w4.db"
    rec_db = ROOT_DIR / "data" / "batch_500_resume.db"
    for p in (seq_db, w4_db, rec_db):
        _remove_db(p)

    seq = run_batch(folder, db_path=seq_db, workers=1, quiet=True)
    w4 = run_batch(folder, db_path=w4_db, workers=4, quiet=True)

    part1 = run_batch(folder, db_path=rec_db, workers=4, max_files=200, quiet=True)
    part2 = run_batch(folder, db_path=rec_db, workers=4, quiet=True)
    part3 = run_batch(folder, db_path=rec_db, workers=4, quiet=True)

    conn = init_db(w4_db)
    try:
        failed_samples = get_failed_jobs(conn, w4["batch_id"], limit=20)
    finally:
        conn.close()

    report = {
        "dataset_dir": "data/batch_500",
        "total_documents": seq["total_discovered"],
        "sequential_1_worker": seq,
        "concurrent_4_workers": w4,
        "failures_recorded": failed_samples,
        "recovery_proof": {
            "run_1_stopped_after_200": {
                "processed_this_run": part1["processed_this_run"],
                "remaining_queued": part1["db_totals"]["queued"],
                "total_time_seconds": part1["total_time_seconds"],
            },
            "run_2_resumed_remaining": {
                "processed_this_run": part2["processed_this_run"],
                "skipped_done": part2["skipped_done"],
                "skipped_failed": part2["skipped_failed"],
                "remaining_queued": part2["db_totals"]["queued"],
                "total_time_seconds": part2["total_time_seconds"],
            },
            "run_3_idempotent_rerun": {
                "processed_this_run": part3["processed_this_run"],
                "skipped_done": part3["skipped_done"],
                "skipped_failed": part3["skipped_failed"],
                "remaining_queued": part3["db_totals"]["queued"],
            },
        },
    }

    out = ROOT_DIR / "results" / "batch_500_report.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(
        f"1 worker : accepted={seq['accepted']} review={seq['sent_to_review']} "
        f"failed={seq['failed']} dup={seq['duplicates_skipped']} "
        f"time={seq['total_time_seconds']}s ({seq['throughput_docs_per_sec']} docs/s)"
    )
    print(
        f"4 workers: accepted={w4['accepted']} review={w4['sent_to_review']} "
        f"failed={w4['failed']} dup={w4['duplicates_skipped']} "
        f"time={w4['total_time_seconds']}s ({w4['throughput_docs_per_sec']} docs/s)"
    )
    print("Recovery proof:", json.dumps(report["recovery_proof"], indent=2))
    print(f"Saved report to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""CLI batch processor for NEXORA documents.

Usage:
    python batch.py samples/
    python batch.py samples/ --workers 4
    python batch.py samples/ --retry-failed
    python batch.py samples/ --db data/batch_state.db --json-summary

Tracks ``batch_status`` (QUEUED, DONE, FAILED) separately from ``route``
(AUTO_ACCEPT, NEEDS_HUMAN_REVIEW, DUPLICATE_SKIPPED, FAILED) in SQLite.
Resume-safe: re-running continues only from unfinished (QUEUED) files,
skipping DONE files and FAILED files (unless ``--retry-failed`` is set).
Uses a single dedicated SQLite writer thread when running with 2-4 workers.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

SRC_DIR = Path(__file__).resolve().parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from batch_store import (
    SingleSQLiteWriter,
    get_completed_hashes,
    get_pending_jobs,
    get_status_counts,
    init_db,
    register_files,
)
from process_record import compute_sha256, process_record


def _str_to_bool(value: str) -> bool:
    v = value.strip().lower()
    if v in ("true", "1", "yes", "y"):
        return True
    if v in ("false", "0", "no", "n"):
        return False
    raise argparse.ArgumentTypeError(f"Expected 'true' or 'false', got '{value}'")


def discover_files(folder: Path, *, recursive: bool = False) -> list[Path]:
    """Return all candidate files in deterministic sorted order."""
    if not folder.exists() or not folder.is_dir():
        raise FileNotFoundError(f"Input directory not found: {folder}")
    iterator = folder.rglob("*") if recursive else folder.iterdir()
    return sorted(
        (p for p in iterator if p.is_file() and not p.name.startswith(".")),
        key=lambda p: str(p).lower(),
    )


def _process_one_safe(
    file_path: str,
    *,
    processor: Callable[..., dict[str, Any]],
    seen_hashes: set[str],
    hash_lock: threading.Lock,
    do_preprocess: bool,
) -> dict[str, Any]:
    """Process one file with thread-safe duplicate checking and error isolation."""
    path = Path(file_path)
    file_hash: str | None = None
    is_dup = False

    try:
        if path.is_file() and path.stat().st_size > 0:
            file_hash = compute_sha256(path)
            with hash_lock:
                if file_hash in seen_hashes:
                    is_dup = True
                else:
                    seen_hashes.add(file_hash)
    except OSError:
        # Let process_record() capture the structured ingestion failure.
        file_hash = None

    if is_dup and file_hash is not None:
        return processor(
            path,
            content_hash=file_hash,
            existing_hashes={file_hash},
            do_preprocess=do_preprocess,
        )

    try:
        result = processor(
            path,
            content_hash=file_hash,
            existing_hashes=None,
            do_preprocess=do_preprocess,
        )
    except Exception as exc:
        if file_hash is not None:
            with hash_lock:
                seen_hashes.discard(file_hash)
        return {
            "file_path": str(path),
            "filename": path.name,
            "content_hash": file_hash,
            "batch_status": "FAILED",
            "route": "FAILED",
            "is_duplicate": False,
            "confidence": 0.0,
            "validation": {
                "status": "FAILED",
                "failed_rules": [{"rule": "PROCESSOR_EXCEPTION", "field": "file", "message": str(exc)}],
                "warnings": [],
                "high_confidence_failure": False,
            },
            "template": None,
            "fields": {},
            "reasons": [str(exc)],
            "error_reason": str(exc),
        }

    # If the file failed ingestion/processing after reserving its hash, release the hash
    # so a valid copy or future retry is not wrongly skipped as a duplicate.
    if result.get("batch_status") == "FAILED" and file_hash is not None:
        with hash_lock:
            seen_hashes.discard(file_hash)
    return result


def run_batch(
    input_dir: str | Path,
    *,
    db_path: str | Path = "data/batch_state.db",
    workers: int = 1,
    retry_failed: bool = False,
    max_files: int | None = None,
    recursive: bool = False,
    do_preprocess: bool = True,
    batch_id: str | None = None,
    quiet: bool = False,
    processor: Callable[..., dict[str, Any]] = process_record,
) -> dict[str, Any]:
    """Run or resume a batch over ``input_dir`` and return the summary dictionary."""
    if workers < 1 or workers > 4:
        raise ValueError(f"workers must be between 1 and 4, got {workers}")

    folder = Path(input_dir).resolve()
    files = discover_files(folder, recursive=recursive)
    resolved_batch_id = batch_id or str(folder)

    start_time = time.perf_counter()

    conn = init_db(db_path)
    try:
        newly_queued = register_files(conn, resolved_batch_id, files)
        before_counts = get_status_counts(conn, resolved_batch_id)
        pending_jobs = get_pending_jobs(conn, resolved_batch_id, retry_failed=retry_failed)
        seen_hashes = get_completed_hashes(conn, resolved_batch_id)
    finally:
        conn.close()

    total_pending = len(pending_jobs)
    if max_files is not None and max_files >= 0:
        pending_jobs = pending_jobs[:max_files]

    skipped_done = before_counts["DONE"]
    skipped_failed = 0 if retry_failed else before_counts["FAILED"]

    run_accepted = 0
    run_review = 0
    run_failed = 0
    run_duplicates = 0
    processed_this_run = 0
    interrupted = False

    hash_lock = threading.Lock()

    def _record_counters(result: dict[str, Any]) -> None:
        nonlocal run_accepted, run_review, run_failed, run_duplicates, processed_this_run
        processed_this_run += 1
        route = result.get("route")
        if result.get("batch_status") == "FAILED" or route == "FAILED":
            run_failed += 1
        elif result.get("is_duplicate") or route == "DUPLICATE_SKIPPED":
            run_duplicates += 1
        elif route == "AUTO_ACCEPT":
            run_accepted += 1
        else:
            run_review += 1

    with SingleSQLiteWriter(db_path) as writer:
        if workers == 1:
            try:
                for job in pending_jobs:
                    result = _process_one_safe(
                        job["file_path"],
                        processor=processor,
                        seen_hashes=seen_hashes,
                        hash_lock=hash_lock,
                        do_preprocess=do_preprocess,
                    )
                    writer.enqueue(resolved_batch_id, job["file_path"], result)
                    _record_counters(result)
                    if not quiet and processed_this_run % 50 == 0:
                        print(f"  Processed {processed_this_run}/{len(pending_jobs)}...")
            except KeyboardInterrupt:
                interrupted = True
                if not quiet:
                    print("\nInterrupted! Saving completed records; remaining files stay QUEUED.")
        else:
            executor = concurrent.futures.ThreadPoolExecutor(max_workers=workers)
            futures: dict[concurrent.futures.Future[dict[str, Any]], dict[str, Any]] = {}
            try:
                for job in pending_jobs:
                    fut = executor.submit(
                        _process_one_safe,
                        job["file_path"],
                        processor=processor,
                        seen_hashes=seen_hashes,
                        hash_lock=hash_lock,
                        do_preprocess=do_preprocess,
                    )
                    futures[fut] = job

                for fut in concurrent.futures.as_completed(futures):
                    job = futures[fut]
                    result = fut.result()
                    writer.enqueue(resolved_batch_id, job["file_path"], result)
                    _record_counters(result)
                    if not quiet and processed_this_run % 50 == 0:
                        print(f"  Processed {processed_this_run}/{len(pending_jobs)}...")
            except KeyboardInterrupt:
                interrupted = True
                if not quiet:
                    print("\nInterrupted! Cancelling pending tasks; unfinished files stay QUEUED.")
                for fut in futures:
                    fut.cancel()
            finally:
                executor.shutdown(wait=True, cancel_futures=interrupted)

    elapsed = time.perf_counter() - start_time

    conn = init_db(db_path)
    try:
        after_counts = get_status_counts(conn, resolved_batch_id)
    finally:
        conn.close()

    summary: dict[str, Any] = {
        "batch_id": resolved_batch_id,
        "input_dir": str(folder),
        "db_path": str(Path(db_path).resolve()),
        "workers": workers,
        "retry_failed": retry_failed,
        "interrupted": interrupted,
        "total_discovered": len(files),
        "newly_queued": newly_queued,
        "total_pending_before_limit": total_pending,
        "processed_this_run": processed_this_run,
        "skipped_done": skipped_done,
        "skipped_failed": skipped_failed,
        "accepted": run_accepted,
        "sent_to_review": run_review,
        "failed": run_failed,
        "duplicates_skipped": run_duplicates,
        "total_time_seconds": round(elapsed, 4),
        "throughput_docs_per_sec": round(processed_this_run / elapsed, 2) if elapsed > 0 else 0.0,
        "db_totals": {
            "queued": after_counts["QUEUED"],
            "done": after_counts["DONE"],
            "failed": after_counts["FAILED"],
            "auto_accept": after_counts["AUTO_ACCEPT"],
            "needs_human_review": after_counts["NEEDS_HUMAN_REVIEW"],
            "duplicate_skipped": after_counts["DUPLICATE_SKIPPED"],
        },
    }
    return summary


def print_summary(summary: dict[str, Any]) -> None:
    """Print a concise human-readable batch summary."""
    print("\n" + "=" * 56)
    print(" NEXORA BATCH SUMMARY")
    print("=" * 56)
    print(f"Folder:              {summary['input_dir']}")
    print(f"Workers:             {summary['workers']}")
    print(f"Discovered:          {summary['total_discovered']}")
    print(f"Processed this run:  {summary['processed_this_run']}")
    print(f"Skipped (DONE):      {summary['skipped_done']}")
    print(f"Skipped (FAILED):    {summary['skipped_failed']}")
    print("-" * 56)
    print(f"Accepted:            {summary['accepted']}")
    print(f"Sent to review:      {summary['sent_to_review']}")
    print(f"Failed:              {summary['failed']}")
    print(f"Duplicates skipped:  {summary['duplicates_skipped']}")
    print(f"Total time:          {summary['total_time_seconds']:.3f} s")
    print(f"Throughput:          {summary['throughput_docs_per_sec']:.1f} docs/s")
    print("-" * 56)
    totals = summary["db_totals"]
    print(
        f"DB state -> QUEUED: {totals['queued']} | "
        f"DONE: {totals['done']} | FAILED: {totals['failed']}"
    )
    if summary["interrupted"]:
        print("Status:              INTERRUPTED (resume-safe)")
    print("=" * 56)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Process a folder of documents through process_record() with resume-safe SQLite state."
    )
    parser.add_argument("input_dir", help="Path to folder containing documents to process")
    parser.add_argument(
        "--db",
        default="data/batch_state.db",
        help="SQLite database path for batch job tracking (default: data/batch_state.db)",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=1,
        choices=[1, 2, 3, 4],
        help="Number of concurrent workers (1 sequential, 2-4 concurrent with single SQLite writer)",
    )
    parser.add_argument(
        "--retry-failed",
        action="store_true",
        help="Retry files previously marked FAILED",
    )
    parser.add_argument(
        "--max-files",
        type=int,
        default=None,
        help="Optional cap on number of pending files to process in this run",
    )
    parser.add_argument(
        "--recursive",
        action="store_true",
        help="Recursively discover files inside subdirectories",
    )
    parser.add_argument(
        "--preprocess",
        type=_str_to_bool,
        default=True,
        help="Enable preprocessing for image/audio fallback pipeline (true/false)",
    )
    parser.add_argument(
        "--batch-id",
        default=None,
        help="Custom batch identifier (defaults to resolved input folder path)",
    )
    parser.add_argument(
        "--quiet",
        action="store_true",
        help="Suppress progress output",
    )
    parser.add_argument(
        "--json-summary",
        action="store_true",
        help="Print final summary as JSON",
    )
    args = parser.parse_args(argv)

    summary = run_batch(
        args.input_dir,
        db_path=args.db,
        workers=args.workers,
        retry_failed=args.retry_failed,
        max_files=args.max_files,
        recursive=args.recursive,
        do_preprocess=args.preprocess,
        batch_id=args.batch_id,
        quiet=args.quiet or args.json_summary,
    )
    if args.json_summary:
        print(json.dumps(summary, indent=2))
    else:
        print_summary(summary)
    return 130 if summary["interrupted"] else 0


if __name__ == "__main__":
    raise SystemExit(main())

from __future__ import annotations

import hashlib
import shutil
import tarfile
import time
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import requests
from tqdm import tqdm

from src.utils.resources import ResourceGuard


class AcquisitionError(RuntimeError):
    """Raised when dataset acquisition fails or violates safety checks."""


class LargeDownloadApprovalRequired(AcquisitionError):
    """Raised when a dataset requires explicit approval before downloading."""


class UnsafeArchiveError(AcquisitionError):
    """Raised when an archive contains path-traversal or invalid members."""


@dataclass
class AcquisitionReport:
    dataset_id: str
    dry_run: bool
    status: str
    downloaded_files: list[str] = field(default_factory=list)
    skipped_files: list[str] = field(default_factory=list)
    missing_manual_files: list[str] = field(default_factory=list)
    planned_operations: list[dict[str, Any]] = field(default_factory=list)
    checksums: dict[str, str] = field(default_factory=dict)
    total_bytes: int = 0
    errors: list[str] = field(default_factory=list)


def compute_checksum(
    file_path: Path, algorithm: str = "sha256", chunk_size: int = 1024 * 1024
) -> str:
    algo = algorithm.lower().strip()
    if algo not in {"sha256", "sha1", "md5"}:
        raise ValueError(f"Unsupported checksum algorithm: {algorithm}")
    digest = hashlib.new(algo)
    with Path(file_path).open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def compute_sha256(file_path: Path, chunk_size: int = 1024 * 1024) -> str:
    return compute_checksum(file_path, algorithm="sha256", chunk_size=chunk_size)


def verify_checksum(file_path: Path, expected_spec: str | None) -> bool:
    if not expected_spec:
        return True
    raw = expected_spec.strip()
    if ":" in raw:
        algo, expected_hex = raw.split(":", 1)
    else:
        algo, expected_hex = "sha256", raw
    actual = compute_checksum(file_path, algorithm=algo)
    return actual.lower() == expected_hex.strip().lower()


def _resolve_safe_member(dest_root: Path, member_name: str) -> Path:
    dest_resolved = dest_root.resolve()
    # Normalize backslashes/posix separators cleanly and forbid absolute paths.
    clean_name = member_name.replace("\\", "/")
    if clean_name.startswith("/") or (len(clean_name) > 1 and clean_name[1] == ":"):
        raise UnsafeArchiveError(f"Blocked absolute archive path: {member_name}")
    target = (dest_resolved / clean_name).resolve()
    if not target.is_relative_to(dest_resolved):
        raise UnsafeArchiveError(f"Blocked path traversal in archive: {member_name}")
    return target


def safe_extract_archive(archive_path: Path, dest_dir: Path) -> list[Path]:
    archive_path = Path(archive_path)
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted: list[Path] = []

    lower_name = archive_path.name.lower()
    if lower_name.endswith(".zip"):
        with zipfile.ZipFile(archive_path, "r") as zf:
            bad = zf.testzip()
            if bad is not None:
                raise AcquisitionError(f"Corrupted ZIP archive member: {bad}")
            for info in zf.infolist():
                target = _resolve_safe_member(dest_dir, info.filename)
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
                extracted.append(target)
        return extracted

    if lower_name.endswith((".tar.gz", ".tgz", ".tar")):
        mode = "r:gz" if lower_name.endswith((".tar.gz", ".tgz")) else "r:"
        with tarfile.open(archive_path, mode) as tf:
            members = tf.getmembers()
            for member in members:
                if member.issym() or member.islnk():
                    raise UnsafeArchiveError(
                        f"Blocked symlink/hardlink archive entry: {member.name}"
                    )
                _resolve_safe_member(dest_dir, member.name)
            for member in members:
                target = _resolve_safe_member(dest_dir, member.name)
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                if member.isfile():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    src = tf.extractfile(member)
                    if src is None:
                        continue
                    with src, target.open("wb") as dst:
                        shutil.copyfileobj(src, dst)
                    extracted.append(target)
        return extracted

    raise AcquisitionError(f"Unsupported archive format: {archive_path.name}")


def _stream_download_with_resume(
    url: str,
    dest: Path,
    timeout_seconds: int = 20,
    max_retries: int = 3,
    retry_backoff_seconds: float = 1.5,
    chunk_size_bytes: int = 65536,
    show_progress: bool = False,
) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part_path = dest.with_suffix(dest.suffix + ".part")

    last_error: Exception | None = None
    for attempt in range(1, max(1, max_retries) + 1):
        try:
            existing_bytes = part_path.stat().st_size if part_path.exists() else 0
            headers = {"Range": f"bytes={existing_bytes}-"} if existing_bytes > 0 else {}
            with requests.get(
                url,
                stream=True,
                timeout=timeout_seconds,
                headers=headers,
            ) as response:
                if response.status_code == 416 and existing_bytes > 0:
                    part_path.replace(dest)
                    return dest
                response.raise_for_status()

                is_resumed = response.status_code == 206 and existing_bytes > 0
                mode = "ab" if is_resumed else "wb"
                total = int(response.headers.get("Content-Length") or 0)
                if is_resumed:
                    total += existing_bytes

                bar = tqdm(
                    total=total or None,
                    initial=existing_bytes if is_resumed else 0,
                    unit="B",
                    unit_scale=True,
                    desc=dest.name,
                    disable=not show_progress,
                )
                with part_path.open(mode) as out_handle, bar:
                    for chunk in response.iter_content(chunk_size=chunk_size_bytes):
                        if chunk:
                            out_handle.write(chunk)
                            bar.update(len(chunk))

            part_path.replace(dest)
            return dest
        except (requests.RequestException, OSError) as exc:
            last_error = exc
            if attempt < max_retries:
                time.sleep(retry_backoff_seconds * (2 ** (attempt - 1)))

    raise AcquisitionError(
        f"Failed downloading {url} after {max_retries} attempts: {last_error}"
    )


def acquire_dataset(
    dataset_cfg: dict[str, Any],
    storage_dir: Path,
    guard: ResourceGuard,
    *,
    dry_run: bool = False,
    approve_large: bool = False,
    large_threshold_mb: float = 50.0,
    timeout_seconds: int = 20,
    max_retries: int = 3,
    retry_backoff_seconds: float = 1.5,
    chunk_size_bytes: int = 65536,
    show_progress: bool = False,
) -> AcquisitionReport:
    dataset_id = dataset_cfg["dataset_id"]
    method = dataset_cfg.get("download_method", "manual")
    estimated_mb = float(dataset_cfg.get("estimated_download_mb") or 0.0)
    requires_approval = bool(
        dataset_cfg.get("requires_large_download_approval", False)
        or estimated_mb > large_threshold_mb
    )
    checksums = dataset_cfg.get("checksums") or {}
    download_files = dataset_cfg.get("download_files") or []
    expected_structure = dataset_cfg.get("expected_directory_structure") or []

    planned: list[dict[str, Any]] = []
    if method == "http":
        for item in download_files:
            rel = item["relative_path"]
            target = (storage_dir / rel).resolve()
            if not target.is_relative_to(storage_dir.resolve()):
                raise UnsafeArchiveError(f"Blocked unsafe target path: {rel}")
            planned.append(
                {
                    "action": "skip_existing" if target.exists() else "download",
                    "url": item["url"],
                    "target": str(target),
                    "expected_size_bytes": int(item.get("expected_size_bytes") or 0),
                    "extract": bool(item.get("extract", False)),
                }
            )
    else:
        for rel in expected_structure:
            target = (storage_dir / rel).resolve()
            planned.append(
                {
                    "action": "present" if target.exists() else "manual_or_local_missing",
                    "target": str(target),
                }
            )

    if dry_run:
        return AcquisitionReport(
            dataset_id=dataset_id,
            dry_run=True,
            status="dry_run_requires_approval" if requires_approval else "dry_run_ready",
            planned_operations=planned,
            total_bytes=sum(op.get("expected_size_bytes", 0) for op in planned),
        )

    if requires_approval and not approve_large and method == "http":
        raise LargeDownloadApprovalRequired(
            f"Dataset '{dataset_id}' (~{estimated_mb:.1f} MB) requires explicit approval (--approve-large-download)."
        )

    if method == "manual":
        missing = [
            rel for rel in expected_structure if not (storage_dir / rel).exists()
        ]
        if requires_approval and not approve_large and missing:
            raise LargeDownloadApprovalRequired(
                f"Dataset '{dataset_id}' (~{estimated_mb:.1f} MB) is a large manual/external dataset and requires explicit approval before acquisition."
            )
        status = "ready" if not missing else "missing_manual_files"
        return AcquisitionReport(
            dataset_id=dataset_id,
            dry_run=False,
            status=status,
            missing_manual_files=missing,
            planned_operations=planned,
        )

    if method == "local":
        missing = [
            rel for rel in expected_structure if not (storage_dir / rel).exists()
        ]
        out_checksums: dict[str, str] = {}
        total_bytes = 0
        for rel in expected_structure:
            fpath = storage_dir / rel
            if fpath.is_file():
                out_checksums[rel] = compute_sha256(fpath)
                total_bytes += fpath.stat().st_size
        return AcquisitionReport(
            dataset_id=dataset_id,
            dry_run=False,
            status="ready" if not missing else "missing_local_files",
            skipped_files=[rel for rel in expected_structure if (storage_dir / rel).exists()],
            missing_manual_files=missing,
            checksums=out_checksums,
            total_bytes=total_bytes,
            planned_operations=planned,
        )

    if method == "http":
        storage_dir.mkdir(parents=True, exist_ok=True)
        required_bytes = sum(
            int(item.get("expected_size_bytes") or 0)
            for item in download_files
            if not (storage_dir / item["relative_path"]).exists()
        )
        guard.check_disk(required_bytes=required_bytes)

        downloaded: list[str] = []
        skipped: list[str] = []
        out_checksums = {}
        total_bytes = 0

        for item in download_files:
            rel = item["relative_path"]
            url = item["url"]
            target = (storage_dir / rel).resolve()
            if not target.is_relative_to(storage_dir.resolve()):
                raise UnsafeArchiveError(f"Blocked unsafe target path: {rel}")

            expected_spec = checksums.get(rel) or item.get("checksum") or item.get("sha256")
            if target.exists() and verify_checksum(target, expected_spec):
                skipped.append(rel)
                out_checksums[rel] = compute_sha256(target)
                total_bytes += target.stat().st_size
            else:
                _stream_download_with_resume(
                    url=url,
                    dest=target,
                    timeout_seconds=timeout_seconds,
                    max_retries=max_retries,
                    retry_backoff_seconds=retry_backoff_seconds,
                    chunk_size_bytes=chunk_size_bytes,
                    show_progress=show_progress,
                )
                if not verify_checksum(target, expected_spec):
                    raise AcquisitionError(f"Checksum mismatch after downloading {rel}")

                downloaded.append(rel)
                out_checksums[rel] = compute_sha256(target)
                total_bytes += target.stat().st_size

            if item.get("extract"):
                marker = target.parent / f".extracted_{target.name}.done"
                if not marker.exists():
                    archive_bytes = max(
                        target.stat().st_size,
                        int(item.get("expected_size_bytes") or 0),
                    )
                    guard.check_disk(required_bytes=archive_bytes * 2)
                    extracted = safe_extract_archive(target, storage_dir)
                    marker.write_text(f"extracted_files={len(extracted)}\n", encoding="utf-8")

        return AcquisitionReport(
            dataset_id=dataset_id,
            dry_run=False,
            status="acquired",
            downloaded_files=downloaded,
            skipped_files=skipped,
            checksums=out_checksums,
            total_bytes=total_bytes,
            planned_operations=planned,
        )

    raise AcquisitionError(f"Unsupported download method '{method}' for dataset '{dataset_id}'")

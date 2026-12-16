from __future__ import annotations

import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import pytest

from src.acquisition.downloader import (
    AcquisitionError,
    LargeDownloadApprovalRequired,
    UnsafeArchiveError,
    acquire_dataset,
    compute_sha256,
    safe_extract_archive,
)
from src.utils.resources import HardwareLimits, ResourceGuard, ResourceLimitExceeded


def test_dry_run_and_large_download_approval_guard(tmp_path: Path) -> None:
    guard = ResourceGuard(limits=HardwareLimits(min_free_disk_gb=0.1), target_path=tmp_path)
    large_cfg = {
        "dataset_id": "deam",
        "download_method": "http",
        "requires_large_download_approval": True,
        "estimated_download_mb": 1750.0,
        "download_files": [
            {
                "url": "https://example.invalid/deam.zip",
                "relative_path": "deam.zip",
                "expected_size_bytes": 1000,
            }
        ],
    }

    dry = acquire_dataset(large_cfg, tmp_path / "raw", guard, dry_run=True)
    assert dry.dry_run is True
    assert dry.status == "dry_run_requires_approval"
    assert not (tmp_path / "raw").exists()

    with pytest.raises(LargeDownloadApprovalRequired):
        acquire_dataset(large_cfg, tmp_path / "raw", guard, dry_run=False, approve_large=False)


def test_http_download_checksum_verification_and_existing_file_skip(tmp_path: Path) -> None:
    payload = b"track_id\tpath\n1\t01/1.mp3\n"
    expected_sha = __import__("hashlib").sha256(payload).hexdigest()

    cfg = {
        "dataset_id": "tiny_http",
        "download_method": "http",
        "requires_large_download_approval": False,
        "estimated_download_mb": 0.01,
        "checksums": {"meta.tsv": expected_sha},
        "download_files": [
            {
                "url": "https://example.invalid/meta.tsv",
                "relative_path": "meta.tsv",
                "expected_size_bytes": len(payload),
            }
        ],
    }
    guard = ResourceGuard(limits=HardwareLimits(min_free_disk_gb=0.1), target_path=tmp_path)

    fake_resp = Mock()
    fake_resp.status_code = 200
    fake_resp.headers = {"Content-Length": str(len(payload))}
    fake_resp.iter_content.return_value = [payload]
    fake_resp.raise_for_status = Mock()
    fake_resp.__enter__ = Mock(return_value=fake_resp)
    fake_resp.__exit__ = Mock(return_value=False)

    dest_dir = tmp_path / "tiny"
    with patch("src.acquisition.downloader.requests.get", return_value=fake_resp) as mock_get:
        first = acquire_dataset(cfg, dest_dir, guard)
        assert first.downloaded_files == ["meta.tsv"]
        assert compute_sha256(dest_dir / "meta.tsv") == expected_sha
        assert mock_get.call_count == 1

        # Second run detects verified existing file and skips network call.
        second = acquire_dataset(cfg, dest_dir, guard)
        assert second.skipped_files == ["meta.tsv"]
        assert second.downloaded_files == []
        assert mock_get.call_count == 1

    # Corrupt checksum raises AcquisitionError.
    bad_cfg = {**cfg, "checksums": {"meta.tsv": "0" * 64}}
    with patch("src.acquisition.downloader.requests.get", return_value=fake_resp):
        with pytest.raises(AcquisitionError, match="Checksum mismatch"):
            acquire_dataset(bad_cfg, dest_dir, guard)

    # Algorithm-prefixed sha1 + automatic safe extraction marker idempotency.
    zip_bytes_buf = __import__("io").BytesIO()
    with zipfile.ZipFile(zip_bytes_buf, "w") as zf:
        zf.writestr("inner/track.csv", "song_id\n1\n")
    zip_payload = zip_bytes_buf.getvalue()
    zip_sha1 = "sha1:" + __import__("hashlib").sha1(zip_payload).hexdigest()
    zip_cfg = {
        "dataset_id": "zip_extract_test",
        "download_method": "http",
        "requires_large_download_approval": False,
        "estimated_download_mb": 0.01,
        "download_files": [
            {
                "url": "https://example.invalid/bundle.zip",
                "relative_path": "bundle.zip",
                "expected_size_bytes": len(zip_payload),
                "checksum": zip_sha1,
                "extract": True,
            }
        ],
    }
    zip_resp = Mock()
    zip_resp.status_code = 200
    zip_resp.headers = {"Content-Length": str(len(zip_payload))}
    zip_resp.iter_content.return_value = [zip_payload]
    zip_resp.raise_for_status = Mock()
    zip_resp.__enter__ = Mock(return_value=zip_resp)
    zip_resp.__exit__ = Mock(return_value=False)

    extract_dir = tmp_path / "zip_dest"
    with patch("src.acquisition.downloader.requests.get", return_value=zip_resp):
        res_zip = acquire_dataset(zip_cfg, extract_dir, guard)
    assert res_zip.downloaded_files == ["bundle.zip"]
    assert (extract_dir / "inner" / "track.csv").exists()
    assert (extract_dir / ".extracted_bundle.zip.done").exists()


def test_safe_extract_blocks_zip_slip_and_disk_guard_blocks_low_space(tmp_path: Path) -> None:
    good_zip = tmp_path / "good.zip"
    with zipfile.ZipFile(good_zip, "w") as zf:
        zf.writestr("sub/ok.txt", "safe")
    extracted = safe_extract_archive(good_zip, tmp_path / "out")
    assert (tmp_path / "out" / "sub" / "ok.txt").read_text() == "safe"
    assert len(extracted) == 1

    evil_zip = tmp_path / "evil.zip"
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("../../outside.txt", "pwned")
    with pytest.raises(UnsafeArchiveError, match="path traversal"):
        safe_extract_archive(evil_zip, tmp_path / "out")
    assert not (tmp_path / "outside.txt").exists()

    low_disk_guard = ResourceGuard(limits=HardwareLimits(min_free_disk_gb=999_999.0), target_path=tmp_path)
    cfg = {
        "dataset_id": "tiny",
        "download_method": "http",
        "requires_large_download_approval": False,
        "estimated_download_mb": 0.1,
        "download_files": [{"url": "https://example.invalid/a.tsv", "relative_path": "a.tsv", "expected_size_bytes": 10}],
    }
    with pytest.raises(ResourceLimitExceeded):
        acquire_dataset(cfg, tmp_path / "blocked", low_disk_guard)

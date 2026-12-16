# VYBE Research Pipeline (Phase 4)

Independent CPU-only Python 3.12 data engineering pipeline for VYBE Music. No ML model training, feature extraction service, or copyrighted audio extraction is included in Phase 4. Read [../docs/research/DATASET_RESEARCH.md](../docs/research/DATASET_RESEARCH.md), [../docs/research/PREPROCESSING_PIPELINE.md](../docs/research/PREPROCESSING_PIPELINE.md), and [../docs/research/PHASE_5_READINESS.md](../docs/research/PHASE_5_READINESS.md) before running downloads or downstream stages.

## Isolated Python Environment Setup (Windows)

```powershell
cd research
C:\Users\nihar\AppData\Local\Python\pythoncore-3.12-64\python.exe -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## CLI Pipeline Commands

Run inside `research/` using the isolated virtual environment (`PipelineLock` prevents concurrent runs):

```powershell
# 1. Inspect host RAM/disk & registered dataset status
.\.venv\Scripts\python.exe -m src.cli inspect

# 2. Preview planned HTTP downloads without writing files
.\.venv\Scripts\python.exe -m src.cli acquire --dataset deam --dry-run
.\.venv\Scripts\python.exe -m src.cli acquire --dataset fma_small --dry-run
.\.venv\Scripts\python.exe -m src.cli acquire --dataset saraga_hindustani --dry-run

# 3. Acquire approved datasets (large archives require explicit --approve-large-download)
.\.venv\Scripts\python.exe -m src.cli acquire --dataset mtg_jamendo_moodtheme
.\.venv\Scripts\python.exe -m src.cli acquire --dataset deam --approve-large-download --no-progress
.\.venv\Scripts\python.exe -m src.cli acquire --dataset fma_small --approve-large-download --no-progress

# 4. Validate and incrementally preprocess (with --resume checkpoint support)
.\.venv\Scripts\python.exe -m src.cli preprocess --dataset deam --workers 1 --batch-size 100
.\.venv\Scripts\python.exe -m src.cli preprocess --dataset fma_small --workers 1 --batch-size 100 --resume
.\.venv\Scripts\python.exe -m src.cli preprocess --dataset mtg_jamendo_moodtheme --limit 100 --batch-size 50 --workers 1
.\.venv\Scripts\python.exe -m src.cli preprocess --dataset local_cc0_audio --workers 1

# 5. Unified integration, track-weighted leakage-checked splitting (seed=42), and EDA + Phase 5 contract
.\.venv\Scripts\python.exe -m src.cli merge --datasets deam,fma_small,mtg_jamendo_moodtheme,local_cc0_audio
.\.venv\Scripts\python.exe -m src.cli split --seed 42
.\.venv\Scripts\python.exe -m src.cli report --label "phase4_final_validated_dataset"
```

## Validated Phase 4 Corpus & Deferred Saraga Scope

- **Completed & Integrated (`9,900` valid records / `6` corrupt FMA audio rejected / `129,995` 2-Hz dynamic rows):**
  - `deam`: `1,802` valid audio tracks + `129,995` aligned dynamic V/A rows (`static V/A` `1..9` -> `[-1, 1]`).
  - `fma_small`: `7,994` valid 30s MP3 clips (`6` upstream corrupt/missing IDs safely rejected: `98565`, `98567`, `98569`, `99134`, `108925`, `133297`).
  - `mtg_jamendo_moodtheme`: `100` metadata-only pilot tracks (`audio_available: false`; full audio archive deferred).
  - `local_cc0_audio`: `4` local CC0 synthetic test WAVs.
- **Saraga Hindustani (`deferred_for_cross_cultural_phase`):** By owner-approved Phase 4 scope update, download was paused cleanly after **801,112,064 bytes (~764.00 MiB, 19.50%)** due to slow upstream Zenodo transfer rate. Both `data/raw/saraga_hindustani/saraga1.5_hindustani.zip.part` and `data/raw/saraga_hindustani/resume_state.json` remain preserved on disk. Resume when ready for cross-cultural evaluation via:
  ```powershell
  .\.venv\Scripts\python.exe -m src.cli acquire --dataset saraga_hindustani --approve-large-download
  ```

## Hardware Safety Limits (`configs/preprocessing.yaml`)

- Host capacity: ~15.25 GB physical RAM Windows host, 12 logical cores; pipeline caps: **4.0 GB process-tree RSS**, **2.0 GB minimum available system RAM**, **5.0 GB minimum free disk headroom**, numerical thread caps `= 1`, and **maximum 2 workers** (`1` default).
- Checkpoints (`data/interim/<dataset>/checkpoint.json`) preserve completed batches on interruption or threshold trips; `--resume` continues safely from the last committed batch.

## Testing

```powershell
cd research
.\.venv\Scripts\python.exe -m pytest -v
```

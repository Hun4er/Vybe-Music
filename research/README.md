# VYBE Research Pipeline (Phases 4–5)

Independent CPU-only Python 3.12 data engineering and audio feature extraction pipeline for VYBE Music. No ML model training, recommendation ranking, serving microservice, or copyrighted audio extraction is included in Phases 4–5. Read [../docs/research/AUDIO_FEATURE_EXTRACTION.md](../docs/research/AUDIO_FEATURE_EXTRACTION.md), [../docs/research/PHASE_5_BENCHMARKS.md](../docs/research/PHASE_5_BENCHMARKS.md), and [../docs/research/PHASE_6_READINESS.md](../docs/research/PHASE_6_READINESS.md).

## Isolated Python Environment Setup (Windows)

```powershell
cd research
C:\Users\nihar\AppData\Local\Python\pythoncore-3.12-64\python.exe -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## Phase 5 Feature Extraction CLI Commands

Run inside `research/` (`PipelineLock` prevents concurrent runs; `OMP_NUM_THREADS=1` / `NUMBA_NUM_THREADS=1` enforced automatically):

```powershell
# 1. Inspect Phase 4 inputs, host RAM/disk, checkpoint progress, and feature tables
.\.venv\Scripts\python.exe -m src.cli features inspect

# 2. Run Stage B 100-track stratified real-audio benchmark (30 DEAM + 70 FMA Small)
.\.venv\Scripts\python.exe -m src.cli features benchmark --limit 100 --workers 1

# 3. Extract approved progressive milestones with atomic 50-track checkpoints & --resume
.\.venv\Scripts\python.exe -m src.cli features extract --dataset deam --limit 500 --batch-size 50 --workers 1 --resume
.\.venv\Scripts\python.exe -m src.cli features extract --dataset deam --limit 1000 --batch-size 50 --workers 1 --resume
.\.venv\Scripts\python.exe -m src.cli features extract --dataset deam --batch-size 50 --workers 1 --resume
.\.venv\Scripts\python.exe -m src.cli features extract --dataset fma_small --limit 500 --batch-size 50 --workers 1 --resume
.\.venv\Scripts\python.exe -m src.cli features extract --dataset fma_small --limit 1000 --batch-size 50 --workers 1 --resume

# 4. Fit train-only normalization + PCA-32 baseline, validate, run EDA, and export Phase 6 contract
.\.venv\Scripts\python.exe -m src.cli features normalize
.\.venv\Scripts\python.exe -m src.cli features validate
.\.venv\Scripts\python.exe -m src.cli features report --label "phase5_final_approved_cohort"
.\.venv\Scripts\python.exe -m src.cli features export
```

## Phase 4 Dataset Commands

```powershell
.\.venv\Scripts\python.exe -m src.cli inspect
.\.venv\Scripts\python.exe -m src.cli merge --datasets deam,fma_small,mtg_jamendo_moodtheme,local_cc0_audio
.\.venv\Scripts\python.exe -m src.cli split --seed 42
.\.venv\Scripts\python.exe -m src.cli report --label "phase4_final_validated_dataset"
```

## Validated Corpus & Approved Phase 5 Scope

- **Phase 4 Corpus (`9,900` records):** `deam` (`1,802` audio + `129,995` 2 Hz dynamic rows), `fma_small` (`7,994` audio + `6` upstream corrupt rejected), `mtg_jamendo_moodtheme` (`100` metadata-only), `local_cc0_audio` (`4` CC0 WAVs). `saraga_hindustani` paused at `801,112,064` B (`resume_state.json`) and deferred.
- **Phase 5 Extracted Feature Store (`2,802` approved real tracks, `0` failed, `163.91 MiB`):** Complete `deam` (`1,802`) + `1,000` `fma_small`, `212` raw & train-normalized acoustic dimensions, `PCA-32` (`engineered_pca_v1`, `74.9102%` train variance explained), `47,365` temporal windows, `129,995` causal aligned 2 Hz emotion windows, and unified `phase6_feature_inputs.parquet` (`2,802 × 492`). Heavy neural embedding models (`MERT-v1-95M`, `OpenL3`, `YAMNet`) and remaining `6,994` FMA Small tracks are explicitly deferred by owner approval.

## Testing

```powershell
cd research
.\.venv\Scripts\python.exe -m pytest -v
```

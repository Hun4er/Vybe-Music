# VYBE Research Pipeline (Phases 4–6)

Independent CPU-only Python 3.12 research pipeline covering dataset engineering (Phase 4), audio feature extraction (Phase 5), and offline emotion ML & hybrid recommendation intelligence (Phase 6). No serving microservice or Stay in the Vibe / Go Deeper UI policies are active yet. See [../docs/research/RECOMMENDATION_ENGINE.md](../docs/research/RECOMMENDATION_ENGINE.md) and [../docs/research/PHASE_7_READINESS.md](../docs/research/PHASE_7_READINESS.md).

## Phase 6 CLI Commands (Emotion Models & Hybrid Recommendation Engine)

Run inside `research/`:

```powershell
# Static & dynamic DEAM emotion models, corpus inference (with OOD/uncertainty)
.\.venv\Scripts\python.exe -m src.cli models inspect
.\.venv\Scripts\python.exe -m src.cli models train-static
.\.venv\Scripts\python.exe -m src.cli models train-dynamic
.\.venv\Scripts\python.exe -m src.cli models evaluate
.\.venv\Scripts\python.exe -m src.cli models predict

# Candidate index, explainable queries, ablation evaluation, benchmarks & Phase 7 export
.\.venv\Scripts\python.exe -m src.cli recommend inspect
.\.venv\Scripts\python.exe -m src.cli recommend build-index
.\.venv\Scripts\python.exe -m src.cli recommend query --seed deam:2005 --top-k 10 --compare-acoustic --format text
.\.venv\Scripts\python.exe -m src.cli recommend compare --seed deam:2005 --candidate fma_small:10
.\.venv\Scripts\python.exe -m src.cli recommend evaluate
.\.venv\Scripts\python.exe -m src.cli recommend benchmark
.\.venv\Scripts\python.exe -m src.cli recommend export
```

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

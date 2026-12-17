from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score


def concordance_correlation_coefficient(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Lin's Concordance Correlation Coefficient (CCC) between true and predicted continuous arrays."""
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    if yt.size < 2:
        return 0.0
    var_t = float(np.var(yt))
    var_p = float(np.var(yp))
    mean_t = float(np.mean(yt))
    mean_p = float(np.mean(yp))
    if var_t < 1e-12 and var_p < 1e-12:
        return 1.0 if abs(mean_t - mean_p) < 1e-9 else 0.0
    cov = float(np.mean((yt - mean_t) * (yp - mean_p)))
    denom = var_t + var_p + (mean_t - mean_p) ** 2
    if denom < 1e-12:
        return 0.0
    return float((2.0 * cov) / denom)


def safe_pearsonr(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    if yt.size < 2 or float(np.std(yt)) < 1e-12 or float(np.std(yp)) < 1e-12:
        return 0.0
    r = float(np.corrcoef(yt, yp)[0, 1])
    return r if np.isfinite(r) else 0.0


def compute_regression_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    *,
    low_bound: float = -1.0,
    high_bound: float = 1.0,
) -> dict[str, Any]:
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    if yt.size == 0:
        return {
            "count": 0,
            "mae": None,
            "rmse": None,
            "r2": None,
            "pearson_r": None,
            "ccc": None,
            "pred_min": None,
            "pred_max": None,
            "out_of_range_count": 0,
        }
    mae = float(mean_absolute_error(yt, yp))
    rmse = float(np.sqrt(mean_squared_error(yt, yp)))
    r2 = float(r2_score(yt, yp)) if float(np.var(yt)) > 1e-12 and yt.size >= 2 else 0.0
    pearson = safe_pearsonr(yt, yp)
    ccc = concordance_correlation_coefficient(yt, yp)
    out_of_range = int(np.sum((yp < low_bound - 1e-9) | (yp > high_bound + 1e-9)))
    residuals = yp - yt
    return {
        "count": int(yt.size),
        "mae": round(mae, 5),
        "rmse": round(rmse, 5),
        "r2": round(r2, 5),
        "pearson_r": round(pearson, 5),
        "ccc": round(ccc, 5),
        "pred_min": round(float(np.min(yp)), 5),
        "pred_max": round(float(np.max(yp)), 5),
        "residual_std": round(float(np.std(residuals)), 5),
        "residual_abs_p90": round(float(np.percentile(np.abs(residuals), 90)), 5),
        "out_of_range_count": out_of_range,
    }


def recording_bootstrap_confidence_intervals(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    *,
    n_resamples: int = 500,
    seed: int = 42,
) -> dict[str, list[float]]:
    """
    Recording-level bootstrap 95% confidence intervals for MAE, RMSE, Pearson r, and CCC.
    Each index represents one independent recording.
    """
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    n = yt.size
    if n < 5 or n_resamples < 10:
        return {}
    rng = np.random.default_rng(seed)
    maes, rmses, pearsons, cccs = [], [], [], []
    for _ in range(n_resamples):
        idx = rng.integers(0, n, size=n)
        bs_t = yt[idx]
        bs_p = yp[idx]
        maes.append(float(np.mean(np.abs(bs_p - bs_t))))
        rmses.append(float(np.sqrt(np.mean((bs_p - bs_t) ** 2))))
        pearsons.append(safe_pearsonr(bs_t, bs_p))
        cccs.append(concordance_correlation_coefficient(bs_t, bs_p))
    return {
        "mae_95ci": [round(float(np.percentile(maes, 2.5)), 5), round(float(np.percentile(maes, 97.5)), 5)],
        "rmse_95ci": [round(float(np.percentile(rmses, 2.5)), 5), round(float(np.percentile(rmses, 97.5)), 5)],
        "pearson_95ci": [round(float(np.percentile(pearsons, 2.5)), 5), round(float(np.percentile(pearsons, 97.5)), 5)],
        "ccc_95ci": [round(float(np.percentile(cccs, 2.5)), 5), round(float(np.percentile(cccs, 97.5)), 5)],
    }

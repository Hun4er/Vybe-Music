from __future__ import annotations

import numpy as np
from sklearn.base import BaseEstimator, RegressorMixin


class MeanEmotionBaseline(BaseEstimator, RegressorMixin):
    """Reference baseline predicting the training-split arithmetic mean."""

    def fit(self, X: np.ndarray, y: np.ndarray) -> "MeanEmotionBaseline":
        arr = np.asarray(y, dtype=np.float64)
        self.mean_ = float(np.mean(arr)) if arr.size else 0.0
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        n = np.asarray(X).shape[0]
        return np.full(n, self.mean_, dtype=np.float64)

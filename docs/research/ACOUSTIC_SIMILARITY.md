# Acoustic, Harmonic & Rhythmic Similarity Engine

Module: [acoustic_similarity.py](../../research/src/recommendation/acoustic_similarity.py)  
Configuration: [similarity.yaml](../../research/configs/similarity.yaml)

## 1. Feature-Group Balance (`212` Dimensions Across `5` Groups)

Rather than letting the `122` spectral/timbral features outweigh rhythm (`10`), temporal (`15`), dynamics (`21`), and harmony (`44`) in a flat Euclidean vector, similarity is computed per feature group and combined via configurable group weights (`spectral_timbral: 0.30`, `dynamics: 0.20`, `harmonic: 0.20`, `rhythm: 0.15`, `temporal: 0.15`):

$$\text{sim}_{\text{group}}(a, b) = 0.45 \cdot \frac{\cos(a, b) + 1}{2} + 0.55 \cdot \exp\!\left(-\gamma \sqrt{\frac{1}{d}\|a - b\|_2^2}\right)$$

where $\gamma = 0.75$ and RMS-scaled distance keeps magnitudes comparable across unequal group dimensions $d$.

## 2. Circular Harmonic & Metric-Aware Rhythmic Compatibility

- **Harmonic:** Blends 12-bin chroma cosine (`0.55`), Tonnetz RMS-Euclidean (`0.25`), and **circular circle-of-fifths + relative major/minor compatibility** (`0.20` scaled by $\min(1.0, \min(c_a, c_b) / 0.25)$). Pitch classes wrap modulo `12` via `(k * 7) % 12` (never linear `|k_a - k_b|`). Assumes 12-tone equal-temperament approximations and does not capture Indian classical rāga microtones or tonic relativity natively.
- **Rhythmic:** Evaluates octave/half-time/double-time BPM similarity ($\min(|b_1-b_2|, |b_1-2b_2|+0.04, |2b_1-b_2|+0.04)$) alongside beat regularity CV stability and normalized onset strength distance. Similar BPM alone does not guarantee groove compatibility.

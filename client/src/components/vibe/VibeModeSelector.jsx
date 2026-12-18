import { CheckCircle2, ArrowDown, Loader2 } from 'lucide-react';
import { useSessionStore } from '../../store/sessionStore.js';

const DEEPER_DIRECTIONS = [
  ['acoustic_immersion', 'Acoustic Immersion', 'Rich acoustic continuation'],
  ['calmer', 'Calmer', 'Softer, lower arousal'],
  ['energetic', 'Energetic', 'Higher energy build'],
  ['uplifting', 'Uplifting', 'Brighter valence lift'],
  ['reflective', 'Reflective', 'More introspective'],
];

const STRENGTHS = [
  ['gentle', 'Gentle'],
  ['moderate', 'Moderate'],
  ['strong', 'Strong'],
];

export function VibeModeSelector() {
  const {
    mode,
    selectMode,
    setProgressionDirection,
    setProgressionStrength,
    progressionDirection,
    progressionStrength,
    isSupportedSeed,
    intelligenceLevel,
    supportedModes,
    recommendationStatus,
    status,
    busy,
  } = useSessionStore();

  const loading = recommendationStatus === 'loading';
  const deeperDisallowed =
    intelligenceLevel === 'LEVEL_2_PARTIAL_FEATURES' ||
    intelligenceLevel === 'LEVEL_3_METADATA' ||
    (Array.isArray(supportedModes) &&
      supportedModes.length > 0 &&
      !supportedModes.includes('deeper'));
  const showDeeperControls =
    mode === 'deeper' && isSupportedSeed && !deeperDisallowed;

  return (
    <div className="mode-selector-wrap">
      <div
        className="mode-selector"
        role="group"
        aria-label="Recommendation mode"
      >
        {[
          ['stay', 'Stay in the Vibe', 'Keep this atmosphere'],
          [
            'deeper',
            'Go Deeper',
            deeperDisallowed
              ? 'Requires full acoustic analysis (Level 1)'
              : 'Become more immersed, at your own pace',
          ],
        ].map(([value, label, description]) => {
          const isDeeperBlocked = value === 'deeper' && deeperDisallowed;
          return (
            <button
              key={value}
              type="button"
              disabled={busy || status === 'ended' || isDeeperBlocked}
              aria-disabled={isDeeperBlocked ? 'true' : undefined}
              className={mode === value ? 'selected' : ''}
              aria-pressed={mode === value}
              onClick={() => void selectMode(value)}
            >
              <span>
                {label}
                {loading && mode === value ? (
                  <Loader2 size={18} className="vybe-spin" aria-hidden="true" />
                ) : mode === value ? (
                  <CheckCircle2 size={18} />
                ) : (
                  <ArrowDown size={18} />
                )}
              </span>
              <small>{description}</small>
            </button>
          );
        })}
      </div>

      {showDeeperControls && (
        <div
          className="deeper-progression-controls"
          aria-label="Go Deeper progression settings"
        >
          <div
            className="deeper-direction-pills"
            role="group"
            aria-label="Progression direction"
          >
            {DEEPER_DIRECTIONS.map(([key, label, hint]) => {
              const activeDir = progressionDirection || 'acoustic_immersion';
              const selected = activeDir === key;
              return (
                <button
                  key={key}
                  type="button"
                  title={hint}
                  aria-pressed={selected}
                  disabled={status === 'ended'}
                  className={`pill-control ${selected ? 'is-active' : ''}`}
                  onClick={() => void setProgressionDirection(key)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div
            className="deeper-strength-pills"
            role="group"
            aria-label="Progression strength"
          >
            <span className="caption">Pace:</span>
            {STRENGTHS.map(([key, label]) => {
              const selected = (progressionStrength || 'moderate') === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  disabled={status === 'ended'}
                  className={`pill-control pill-compact ${selected ? 'is-active' : ''}`}
                  onClick={() => void setProgressionStrength(key)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

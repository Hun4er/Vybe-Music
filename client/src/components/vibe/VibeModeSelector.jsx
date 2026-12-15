import { CheckCircle2, ArrowDown } from 'lucide-react';
import { useSessionStore } from '../../store/sessionStore.js';
export function VibeModeSelector() {
  const { mode, selectMode, status, busy } = useSessionStore();
  return (
    <div
      className="mode-selector"
      role="group"
      aria-label="Recommendation mode"
    >
      {[
        ['stay', 'Stay in the Vibe', 'Keep this atmosphere'],
        ['deeper', 'Go Deeper', 'Become more immersed, at your own pace'],
      ].map(([value, label, description]) => (
        <button
          key={value}
          disabled={busy || status === 'ended'}
          className={mode === value ? 'selected' : ''}
          aria-pressed={mode === value}
          onClick={() => selectMode(value)}
        >
          <span>
            {label}
            {mode === value ? (
              <CheckCircle2 size={18} />
            ) : (
              <ArrowDown size={18} />
            )}
          </span>
          <small>{description}</small>
        </button>
      ))}
    </div>
  );
}

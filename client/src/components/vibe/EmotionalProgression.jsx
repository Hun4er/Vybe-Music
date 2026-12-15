import { ArrowRight, Sparkles } from 'lucide-react';
import { Fragment } from 'react';
import { useSessionStore } from '../../store/sessionStore.js';
export function EmotionalProgression() {
  const current = useSessionStore((state) => state.progression);
  return (
    <ol className="progression" aria-label="Illustrative emotional progression">
      {['Settling in', 'Warm flow', 'Immersed'].map((step, index) => (
        <Fragment key={step}>
          {index > 0 && (
            <li aria-hidden="true" className="progress-arrow">
              <ArrowRight size={14} />
            </li>
          )}
          <li
            className={step === current ? 'active' : ''}
            aria-current={step === current ? 'step' : undefined}
          >
            {step === current && <Sparkles size={12} />} {step}
          </li>
        </Fragment>
      ))}
    </ol>
  );
}

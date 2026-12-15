import { Play } from 'lucide-react';
import { useStartSession } from '../../hooks/useStartSession.js';
export function SectionHeader({ title, description, action }) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
export function SongCard({ track }) {
  const start = useStartSession();
  return (
    <button
      className="song-card group"
      onClick={() => start(track)}
      aria-label={`Start demo session with ${track.title}`}
    >
      <div className="artwork-wrap">
        <img src={track.artwork} alt="" loading="lazy" />
        <span className="artwork-play">
          <Play fill="currentColor" size={20} />
        </span>
      </div>
      <h3>{track.title}</h3>
      <p>{track.artist}</p>
    </button>
  );
}
export function SongRow({ track }) {
  const start = useStartSession();
  return (
    <button className="song-row" onClick={() => start(track)}>
      <img src={track.artwork} alt="" loading="lazy" />
      <div>
        <h3>
          {track.title} <span>— {track.artist}</span>
        </h3>
        <p>{track.reason}</p>
      </div>
      <Play size={18} aria-hidden="true" />
    </button>
  );
}

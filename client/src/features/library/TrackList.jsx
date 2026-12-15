import {
  getTrackCreator,
  hasAuthorizedAudio,
  isTrackPlayable,
  isYouTubeTrack,
  normalizeClientTrack,
} from '../../utils/track.js';

export function TrackList({ items, actions }) {
  return (
    <ul className="library-tracks">
      {items.map((item) => {
        const raw = item.trackId;
        const normalized = raw ? normalizeClientTrack(raw) : null;
        const hasAudio = hasAuthorizedAudio(normalized);
        const yt = isYouTubeTrack(normalized);
        const playable = isTrackPlayable(normalized);
        const label = hasAudio
          ? 'Authorized local audio · CC0'
          : yt
            ? playable
              ? 'YouTube · Official metadata'
              : 'YouTube · Unavailable for embedded playback'
            : 'Development fixture · No audio';
        return (
          <li key={item._id}>
            <img src={normalized?.artworkUrl || '/artwork/home-6.jpg'} alt="" />
            <div className="track-description">
              <h3>{normalized?.title || 'Track unavailable'}</h3>
              <p>
                {normalized ? getTrackCreator(normalized) : 'Unknown creator'}
              </p>
              <small>{label}</small>
            </div>
            <div className="track-actions">{actions?.(item, normalized)}</div>
          </li>
        );
      })}
    </ul>
  );
}

export function TrackList({ items, actions }) {
  return (
    <ul className="library-tracks">
      {items.map((item) => {
        const track = item.trackId;
        return (
          <li key={item._id}>
            <img src={track?.artworkUrl || '/artwork/home-6.jpg'} alt="" />
            <div className="track-description">
              <h3>{track?.title || 'Track unavailable'}</h3>
              <p>{track?.artists?.join(', ') || 'Unknown artist'}</p>
              <small>Development fixture · No audio</small>
            </div>
            <div className="track-actions">{actions?.(item)}</div>
          </li>
        );
      })}
    </ul>
  );
}

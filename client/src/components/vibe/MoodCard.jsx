export function MoodCard({ mood, selected, onSelect }) {
  return (
    <button
      className={`mood-card ${selected ? 'selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <img src={mood.image} alt="" loading="lazy" />
      <div>
        <h3>{mood.name}</h3>
        <p>{mood.description}</p>
      </div>
    </button>
  );
}

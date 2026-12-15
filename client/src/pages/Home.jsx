import { useState } from 'react';
import { Moon, Play, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../components/common/Button.jsx';
import {
  SectionHeader,
  SongCard,
  SongRow,
} from '../components/music/MusicCards.jsx';
import { MoodCard } from '../components/vibe/MoodCard.jsx';
import { tracks, moods, recentTracks } from '../data/mockMusic.js';
import { useStartSession } from '../hooks/useStartSession.js';
export function Home() {
  const [mood, setMood] = useState('Late Night');
  const start = useStartSession();
  return (
    <div className="home-page">
      <section className="hero">
        <img
          className="hero-image"
          src="/artwork/home-1.jpg"
          alt="A cinematic listening room with warm synthesizer lights"
        />
        <div className="hero-overlay" />
        <div className="hero-copy">
          <span className="eyebrow">
            <Moon size={13} fill="currentColor" />
            Late-Night Discovery
          </span>
          <h1>Continue the feeling</h1>
          <p>
            Step into an intimate, mood-first listening space shaped by
            atmosphere, texture, and emotional momentum rather than rigid
            genres.
          </p>
          <div className="hero-actions">
            <Button variant="primary" onClick={() => start()}>
              <Play size={16} fill="currentColor" />
              Start a Vibe Session
            </Button>
            <span>A little room for your current mood</span>
          </div>
        </div>
      </section>
      <section>
        <SectionHeader
          title="Explore by feeling"
          description="Select an atmosphere to shift the room."
        />
        <div className="mood-grid">
          {moods.map((item) => (
            <MoodCard
              key={item.name}
              mood={item}
              selected={item.name === mood}
              onSelect={() => setMood(item.name)}
            />
          ))}
        </div>
        <p className="caption mood-note" role="status">
          {mood} selected · Illustrative categories; demo recommendations stay
          unchanged.
        </p>
      </section>
      <section>
        <SectionHeader
          title="For your current feeling"
          description="Illustrative session · Sample recommendations"
          action={
            <Link className="text-link" to="/session">
              Open session <ArrowUpRight size={16} />
            </Link>
          }
        />
        <div className="recommendation-grid">
          {tracks.map((track) => (
            <SongRow key={track.id} track={track} />
          ))}
        </div>
      </section>
      <section>
        <SectionHeader
          title="Recently played"
          description="Sample listening history"
        />
        <div className="recent-grid">
          {recentTracks.map((track) => (
            <SongCard key={track.id} track={track} />
          ))}
        </div>
      </section>
      <p className="page-note">
        A research listening space. Recommendations and playback are
        illustrative in this prototype.
      </p>
    </div>
  );
}

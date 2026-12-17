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
import { authorizedAudioTracks } from '../data/authorizedAudio.js';
import { useStartSession } from '../hooks/useStartSession.js';
import { useTrackActions } from '../features/music/useTrackActions.js';
import { TrackContextMenu } from '../features/music/TrackContextMenu.jsx';
import { AddToPlaylistModal } from '../features/music/AddToPlaylistModal.jsx';
import { canSwitchToVideo, normalizeClientTrack } from '../utils/track.js';
import { formatTime } from '../utils/time.js';
export function Home() {
  const [mood, setMood] = useState('Late Night');
  const start = useStartSession();
  const {
    playTrack,
    playNext,
    addToQueue,
    saveTrack,
    openAddToPlaylist,
    startVibeSession,
    savedIds,
    playlistModalTrack,
    closePlaylistModal,
    ensureResolvedTrackId,
  } = useTrackActions();
  const audioTracks = authorizedAudioTracks.map(normalizeClientTrack);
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
      <section aria-label="Audio-first listening">
        <SectionHeader
          title="Audio-first listening"
          description="Authorized local CC0 development audio · Plays in background across routes"
          action={
            <div className="hero-actions">
              <Link className="text-link" to="/search?tab=supported">
                Browse 2,797 supported CC tracks <ArrowUpRight size={16} />
              </Link>
              <Link className="text-link" to="/search">
                Search YouTube <ArrowUpRight size={16} />
              </Link>
            </div>
          }
        />
        <ul className="search-track-list">
          {audioTracks.map((track) => (
            <li key={track.id} className="search-track-row">
              <button
                type="button"
                className="search-row-main"
                aria-label={`Play ${track.title}`}
                onClick={() =>
                  playTrack(track, {
                    queue: audioTracks,
                    source: {
                      type: 'audio',
                      label: 'Audio-first listening',
                    },
                  })
                }
              >
                <img src={track.artwork} alt="" loading="lazy" />
                <div className="search-row-text">
                  <strong>{track.title}</strong>
                  <span>
                    {track.artist} · Authorized CC0 Audio
                    {canSwitchToVideo(track) ? ' · Video available' : ''}
                  </span>
                </div>
              </button>
              <span className="search-row-duration caption">
                {formatTime(track.durationSeconds)}
              </span>
              <div className="search-row-actions">
                <TrackContextMenu
                  track={track}
                  isSaved={savedIds.has(track.id)}
                  onPlayNow={() =>
                    playTrack(track, {
                      queue: audioTracks,
                      source: {
                        type: 'audio',
                        label: 'Audio-first listening',
                      },
                    })
                  }
                  onPlayNext={playNext}
                  onAddToQueue={addToQueue}
                  onSaveTrack={saveTrack}
                  onAddToPlaylist={openAddToPlaylist}
                  onStartSession={startVibeSession}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>
      <p className="page-note">
        A research listening space. Recommendations are illustrative; local CC0
        audio and official YouTube video playback are active.
      </p>
      {playlistModalTrack && (
        <AddToPlaylistModal
          track={playlistModalTrack}
          resolveTrackId={ensureResolvedTrackId}
          onClose={closePlaylistModal}
        />
      )}
    </div>
  );
}

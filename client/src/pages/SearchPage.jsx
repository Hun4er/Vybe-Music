import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  X,
  Play,
  Bookmark,
  ListPlus,
  AudioLines,
  Clock,
  RotateCcw,
} from 'lucide-react';
import { musicService } from '../services/music.service.js';
import { recommendationApi } from '../services/recommendationApi.js';
import { useTrackActions } from '../features/music/useTrackActions.js';
import { TrackContextMenu } from '../features/music/TrackContextMenu.jsx';
import { AddToPlaylistModal } from '../features/music/AddToPlaylistModal.jsx';
import { Button } from '../components/common/Button.jsx';
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
} from '../components/common/States.jsx';
import { Feedback } from '../features/common/AccountUI.jsx';
import { formatTime } from '../utils/time.js';
import {
  canSwitchToVideo,
  getTrackCreator,
  isTrackPlayable,
  normalizeClientTrack,
} from '../utils/track.js';
import { authorizedAudioTracks } from '../data/authorizedAudio.js';

const RECENT_SEARCHES_KEY = 'vybe_recent_searches';
const MAX_RECENT = 8;

function readRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === 'string' && item.trim())
      : [];
  } catch {
    return [];
  }
}

function writeRecentSearches(items) {
  try {
    if (!items.length) localStorage.removeItem(RECENT_SEARCHES_KEY);
    else localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items));
  } catch {
    /* Ignore restricted browser storage. */
  }
}

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') || '';
  const activeTab =
    searchParams.get('tab') === 'supported' ? 'supported' : 'youtube';
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  const [input, setInput] = useState(urlQuery);
  const [activeQuery, setActiveQuery] = useState(urlQuery.trim());
  const [results, setResults] = useState([]);
  const [nextPageToken, setNextPageToken] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState(null);
  const [recentSearches, setRecentSearches] = useState(readRecentSearches);
  const [supportedQuery, setSupportedQuery] = useState('');
  const [supportedDataset, setSupportedDataset] = useState('');
  const [supportedTracks, setSupportedTracks] = useState([]);
  const [supportedCoverage, setSupportedCoverage] = useState(null);
  const [supportedLoading, setSupportedLoading] = useState(false);
  const [supportedError, setSupportedError] = useState('');
  const requestSeq = useRef(0);
  const abortRef = useRef(null);

  const {
    playTrack,
    playNext,
    addToQueue,
    saveTrack,
    openAddToPlaylist,
    startVibeSession,
    savedIds,
    busyId,
    playlistModalTrack,
    closePlaylistModal,
    ensureResolvedTrackId,
    notice,
    error: actionError,
  } = useTrackActions();

  const executeSearch = useCallback(async (rawQuery, pageToken = '') => {
    const clean = rawQuery.trim();
    if (!clean) {
      setErrorState({
        code: 'INVALID_QUERY',
        message: 'Enter a song title, artist, or keyword to search YouTube.',
        retryable: false,
      });
      return;
    }
    if (clean.length > 120) {
      setErrorState({
        code: 'INVALID_QUERY',
        message: 'Search query must be 120 characters or fewer.',
        retryable: false,
      });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeq.current;

    if (pageToken) setLoadingMore(true);
    else {
      setLoading(true);
      setErrorState(null);
      setActiveQuery(clean);
      setRecentSearches((prev) => {
        const next = [
          clean,
          ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
        ].slice(0, MAX_RECENT);
        writeRecentSearches(next);
        return next;
      });
    }

    try {
      const data = await musicService.search({
        q: clean,
        pageToken,
        signal: controller.signal,
      });
      if (seq !== requestSeq.current) return;
      const normalized = (data.items || [])
        .map(normalizeClientTrack)
        .filter(Boolean);
      setResults((prev) => (pageToken ? [...prev, ...normalized] : normalized));
      setNextPageToken(data.nextPageToken || null);
      setErrorState(null);
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'ERR_CANCELED') return;
      if (seq !== requestSeq.current) return;
      const code = err?.response?.data?.error?.code || 'NETWORK_ERROR';
      const message =
        err?.response?.data?.error?.message ||
        'Unable to reach VYBE search right now. Check your connection and try again.';
      const retryable = ![
        'PROVIDER_QUOTA_EXCEEDED',
        'PROVIDER_NOT_CONFIGURED',
        'PROVIDER_INVALID_KEY',
        'VALIDATION_ERROR',
      ].includes(code);
      if (!pageToken) setResults([]);
      setErrorState({ code, message, retryable });
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  if (urlQuery !== prevUrlQuery) {
    setPrevUrlQuery(urlQuery);
    setInput(urlQuery);
    if (!urlQuery.trim()) {
      setActiveQuery('');
      setResults([]);
      setNextPageToken(null);
      setErrorState(null);
    }
  }

  useEffect(() => {
    if (!urlQuery.trim()) return () => abortRef.current?.abort();
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void executeSearch(urlQuery);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [urlQuery, executeSearch]);

  const loadSupportedCatalog = useCallback(async (q = '', dataset = '') => {
    setSupportedLoading(true);
    setSupportedError('');
    try {
      const data = await recommendationApi.getSupportedTracks({
        q,
        dataset,
        limit: 24,
      });
      setSupportedTracks((data.items || []).map(normalizeClientTrack));
      setSupportedCoverage(data.coverage || null);
    } catch (err) {
      setSupportedError(
        err?.response?.data?.error?.message ||
          'Unable to load VYBE Supported Tracks right now.',
      );
    } finally {
      setSupportedLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'supported') return;
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled)
        void loadSupportedCatalog(supportedQuery, supportedDataset);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, supportedQuery, supportedDataset, loadSupportedCatalog]);

  function handleSubmit(event) {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) {
      setErrorState({
        code: 'INVALID_QUERY',
        message: 'Enter a song title, artist, or keyword to search YouTube.',
        retryable: false,
      });
      return;
    }
    if (trimmed === (searchParams.get('q') || '').trim()) {
      void executeSearch(trimmed);
    } else {
      setSearchParams({ q: trimmed });
    }
  }

  function clearSearch() {
    abortRef.current?.abort();
    setInput('');
    setActiveQuery('');
    setResults([]);
    setNextPageToken(null);
    setErrorState(null);
    setSearchParams({});
  }

  function clearRecent() {
    setRecentSearches([]);
    writeRecentSearches([]);
  }

  const playableResults = results.filter(isTrackPlayable);
  const topResult = playableResults[0] || results[0] || null;

  return (
    <div className="search-page">
      <header className="search-page-header">
        <div>
          <h1>Search</h1>
          <p className="secondary">
            Official YouTube music discovery and VYBE’s 2,797 supported Creative
            Commons research recordings.
          </p>
          <div
            className="search-tab-bar"
            role="tablist"
            aria-label="Discovery catalog source"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'youtube'}
              className={`pill-control ${activeTab === 'youtube' ? 'is-active' : ''}`}
              onClick={() =>
                setSearchParams(activeQuery ? { q: activeQuery } : {})
              }
            >
              YouTube Discovery
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'supported'}
              className={`pill-control ${activeTab === 'supported' ? 'is-active' : ''}`}
              onClick={() => setSearchParams({ tab: 'supported' })}
            >
              VYBE Supported Tracks
            </button>
          </div>
        </div>

        <form
          className="search-page-form"
          role="search"
          onSubmit={handleSubmit}
        >
          <div className="search-field-shell">
            <Search size={18} aria-hidden="true" />
            <input
              aria-label="Search YouTube music"
              placeholder="Search songs, Hindi or English tracks, live sessions…"
              value={input}
              maxLength={120}
              onChange={(event) => setInput(event.target.value)}
            />
            {input && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear search query"
                onClick={clearSearch}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <Button type="submit" variant="primary" disabled={loading}>
            Search
          </Button>
        </form>
      </header>

      <Feedback error={actionError} notice={notice} />

      {activeTab === 'supported' && (
        <section
          className="search-tracks-section supported-catalog-panel"
          aria-label="VYBE Supported Tracks catalog"
        >
          <div className="section-heading">
            <div>
              <h2>VYBE Supported Tracks</h2>
              <p>
                {supportedCoverage
                  ? `${supportedCoverage.playableCount} playable Creative Commons tracks (${supportedCoverage.restrictedCount} restricted Sampling Plus excluded)`
                  : 'Playable DEAM & FMA Small Creative Commons tracks indexed for Stay in the Vibe and Go Deeper.'}
              </p>
            </div>
            <div className="supported-filter-controls">
              <input
                aria-label="Filter supported research tracks"
                placeholder="Filter by title, artist, or genre…"
                value={supportedQuery}
                onChange={(e) => setSupportedQuery(e.target.value)}
              />
              <select
                aria-label="Filter by dataset"
                value={supportedDataset}
                onChange={(e) => setSupportedDataset(e.target.value)}
              >
                <option value="">All datasets</option>
                <option value="deam">DEAM (Emotional corpus)</option>
                <option value="fma_small">FMA Small (Genre diverse)</option>
              </select>
            </div>
          </div>

          {supportedLoading && (
            <div className="search-skeletons">
              <LoadingSkeleton />
              <LoadingSkeleton />
            </div>
          )}

          {!supportedLoading && supportedError && (
            <ErrorState
              message={supportedError}
              onRetry={() =>
                loadSupportedCatalog(supportedQuery, supportedDataset)
              }
            />
          )}

          {!supportedLoading && !supportedError && (
            <ul
              className="search-track-list"
              data-testid="supported-tracks-list"
            >
              {supportedTracks.map((track) => {
                const saved = savedIds.has(track.id);
                return (
                  <li key={track.id} className="search-track-row">
                    <button
                      type="button"
                      className="search-row-main"
                      aria-label={`Play ${track.title}`}
                      onClick={() =>
                        playTrack(track, {
                          queue: supportedTracks,
                          source: {
                            type: 'audio',
                            label: 'VYBE Supported Tracks',
                          },
                        })
                      }
                    >
                      <img src={track.artwork} alt="" loading="lazy" />
                      <div className="search-row-text">
                        <strong>{track.title}</strong>
                        <span>
                          {getTrackCreator(track)} ·{' '}
                          {(
                            track.researchDatasetId || 'research'
                          ).toUpperCase()}{' '}
                          · {track.licenseName || 'CC'}
                        </span>
                      </div>
                    </button>
                    <span className="search-row-duration caption">
                      {formatTime(track.durationSeconds || track.duration || 0)}
                    </span>
                    <div className="search-row-actions">
                      <Button onClick={() => startVibeSession(track)}>
                        <AudioLines size={14} />
                        Start Vibe
                      </Button>
                      <TrackContextMenu
                        track={track}
                        isSaved={saved}
                        onPlayNow={() =>
                          playTrack(track, {
                            queue: supportedTracks,
                            source: {
                              type: 'audio',
                              label: 'VYBE Supported Tracks',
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
                );
              })}
            </ul>
          )}
        </section>
      )}

      {activeTab === 'youtube' && recentSearches.length > 0 && !loading && (
        <section className="recent-searches" aria-label="Recent searches">
          <div className="recent-searches-head">
            <h2>
              <Clock size={16} aria-hidden="true" />
              Recent searches
            </h2>
            <button type="button" className="text-link" onClick={clearRecent}>
              Clear history
            </button>
          </div>
          <div className="preference-chips">
            {recentSearches.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setInput(term);
                  setSearchParams({ q: term });
                }}
              >
                {term}
              </button>
            ))}
          </div>
        </section>
      )}

      {loading && (
        <div className="search-skeletons" aria-label="Loading search results">
          <LoadingSkeleton />
          <LoadingSkeleton />
          <LoadingSkeleton />
        </div>
      )}

      {!loading && errorState && (
        <ErrorState
          message={errorState.message}
          onRetry={
            errorState.retryable && activeQuery
              ? () => executeSearch(activeQuery)
              : undefined
          }
        />
      )}

      {activeTab === 'youtube' && !loading && !errorState && !activeQuery && (
        <>
          <EmptyState
            title="Discover music across languages and moods"
            message="Search YouTube for official music videos or start listening right away with the authorized local CC0 audio tracks below."
          />
          <section
            className="search-tracks-section"
            aria-label="Authorized audio tracks"
          >
            <div className="section-heading">
              <div>
                <h2>Authorized audio-first tracks</h2>
                <p>
                  CC0 local development audio · Plays seamlessly across routes
                </p>
              </div>
            </div>
            <ul className="search-track-list">
              {authorizedAudioTracks.map((raw) => {
                const track = normalizeClientTrack(raw);
                const queue = authorizedAudioTracks.map(normalizeClientTrack);
                return (
                  <li key={track.id} className="search-track-row">
                    <button
                      type="button"
                      className="search-row-main"
                      aria-label={`Play ${track.title}`}
                      onClick={() =>
                        playTrack(track, {
                          queue,
                          source: {
                            type: 'audio',
                            label: 'Authorized Audio',
                          },
                        })
                      }
                    >
                      <img src={track.artwork} alt="" loading="lazy" />
                      <div className="search-row-text">
                        <strong>{track.title}</strong>
                        <span>
                          {getTrackCreator(track)} · Authorized CC0 Audio
                          {canSwitchToVideo(track) ? ' · Video available' : ''}
                        </span>
                      </div>
                    </button>
                    <span className="search-row-duration caption">
                      {formatTime(track.duration || 0)}
                    </span>
                    <div className="search-row-actions">
                      <TrackContextMenu
                        track={track}
                        isSaved={savedIds.has(track.id)}
                        onPlayNow={() =>
                          playTrack(track, {
                            queue,
                            source: {
                              type: 'audio',
                              label: 'Authorized Audio',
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
                );
              })}
            </ul>
          </section>
        </>
      )}

      {!loading && !errorState && activeQuery && results.length === 0 && (
        <EmptyState
          title={`No results for “${activeQuery}”`}
          message="Try another song title, channel name, or check your spelling."
          action={
            <Button onClick={clearSearch}>
              <RotateCcw size={15} />
              Reset search
            </Button>
          }
        />
      )}

      {!loading && results.length > 0 && (
        <div className="search-results-layout">
          {topResult && (
            <section className="top-result-section" aria-label="Top result">
              <h2>Top result</h2>
              <article className="top-result-card">
                <img src={topResult.artwork} alt="" loading="lazy" />
                <div className="top-result-meta">
                  <span className="eyebrow">YouTube · Official result</span>
                  <h3>{topResult.title}</h3>
                  <p className="secondary">
                    {getTrackCreator(topResult)} ·{' '}
                    {formatTime(topResult.duration || 0)}
                  </p>
                  {!isTrackPlayable(topResult) && (
                    <p className="caption">
                      Embedding disabled by the uploader on YouTube.
                    </p>
                  )}
                  <div className="top-result-actions">
                    <Button
                      variant="primary"
                      disabled={!isTrackPlayable(topResult)}
                      onClick={() =>
                        playTrack(topResult, {
                          queue: playableResults.length
                            ? playableResults
                            : results,
                          source: {
                            type: 'search',
                            label: `Search: "${activeQuery}"`,
                          },
                        })
                      }
                    >
                      <Play size={16} fill="currentColor" />
                      Play
                    </Button>
                    <Button onClick={() => startVibeSession(topResult)}>
                      <AudioLines size={16} />
                      Start Vibe Session
                    </Button>
                  </div>
                </div>
              </article>
            </section>
          )}

          <section className="search-tracks-section" aria-label="Track results">
            <div className="section-heading">
              <div>
                <h2>Tracks</h2>
                <p>
                  Showing {results.length} results for “{activeQuery}”
                </p>
              </div>
            </div>
            <ul className="search-track-list">
              {results.map((track) => {
                const playable = isTrackPlayable(track);
                const saved = savedIds.has(track.id);
                return (
                  <li
                    key={track.externalId || track.id}
                    className="search-track-row"
                  >
                    <button
                      type="button"
                      className="search-row-main"
                      disabled={!playable}
                      aria-label={`Play ${track.title}`}
                      onClick={() =>
                        playTrack(track, {
                          queue: playableResults.length
                            ? playableResults
                            : results,
                          source: {
                            type: 'search',
                            label: `Search: "${activeQuery}"`,
                          },
                        })
                      }
                    >
                      <img src={track.artwork} alt="" loading="lazy" />
                      <div className="search-row-text">
                        <strong>{track.title}</strong>
                        <span>
                          {getTrackCreator(track)} · YouTube
                          {!playable ? ' · Unavailable in embedded player' : ''}
                        </span>
                      </div>
                    </button>
                    <span className="search-row-duration caption">
                      {formatTime(track.duration || 0)}
                    </span>
                    <div className="search-row-actions">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Add ${track.title} to queue`}
                        disabled={!playable}
                        onClick={() => addToQueue(track)}
                      >
                        <ListPlus size={17} />
                      </button>
                      <button
                        type="button"
                        className={`icon-button ${saved ? 'active-toggle' : ''}`}
                        aria-label={`Save ${track.title}`}
                        disabled={busyId === track.id}
                        onClick={() => saveTrack(track)}
                      >
                        <Bookmark
                          size={17}
                          fill={saved ? 'currentColor' : 'none'}
                        />
                      </button>
                      <TrackContextMenu
                        track={track}
                        isSaved={saved}
                        onPlayNow={() =>
                          playTrack(track, {
                            queue: playableResults.length
                              ? playableResults
                              : results,
                            source: {
                              type: 'search',
                              label: `Search: "${activeQuery}"`,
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
                );
              })}
            </ul>

            {nextPageToken && (
              <div className="search-load-more">
                <Button
                  disabled={loadingMore}
                  onClick={() => executeSearch(activeQuery, nextPageToken)}
                >
                  {loadingMore ? 'Loading more…' : 'Load more results'}
                </Button>
              </div>
            )}
          </section>
        </div>
      )}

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

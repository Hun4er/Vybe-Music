import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { VibeModeSelector } from '../components/vibe/VibeModeSelector.jsx';
import { RecommendationQueue } from '../components/music/RecommendationQueue.jsx';
import { Session } from '../pages/Session.jsx';
import { usePlayerStore } from '../store/playerStore.js';
import { useSessionStore } from '../store/sessionStore.js';
import { useAuthStore } from '../store/auth.store.js';
import { recommendationApi } from '../services/recommendationApi.js';

vi.mock('../services/recommendationApi.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    recommendationApi: {
      getSupportedTracks: vi.fn(),
      getCoverage: vi.fn(),
      preview: vi.fn(),
      routed: vi.fn(),
      resolveIntelligence: vi.fn(),
      startSession: vi.fn(),
      getSession: vi.fn(),
      queryRecommendations: vi.fn(),
      changeMode: vi.fn(),
      reseedSession: vi.fn(),
      recordEvent: vi.fn(),
    },
  };
});

const supportedSeed = {
  _id: '65f000000000000000000001',
  id: 'deam:2',
  sourceProvider: 'research-audio',
  externalId: 'deam:2',
  researchRecordingId: 'deam:2',
  title: 'DEAM Track 2',
  artists: ['The New Mystikal Troubadours'],
  artworkUrl: '/artwork/home-2.jpg',
  durationSeconds: 45,
  metadataSource: 'verified-research-audio',
  availabilityStatus: 'available',
  audioSource: {
    provider: 'research-audio',
    externalId: 'deam:2',
    streamUrl: 'http://localhost:5000/api/v1/recommendations/audio/deam%3A2',
    availabilityStatus: 'available',
    license: 'CC BY-NC',
  },
};

function makeCandidate(id, title, mode = 'stay', score = 0.85) {
  return {
    id,
    sourceProvider: 'research-audio',
    externalId: id,
    researchRecordingId: id,
    title,
    artists: ['Research Artist'],
    artworkUrl: '/artwork/home-3.jpg',
    durationSeconds: 45,
    metadataSource: 'verified-research-audio',
    availabilityStatus: 'available',
    audioSource: {
      provider: 'research-audio',
      externalId: id,
      streamUrl: `http://localhost:5000/api/v1/recommendations/audio/${encodeURIComponent(id)}`,
      availabilityStatus: 'available',
      license: 'CC BY-NC',
    },
    recommendationMeta: {
      mode,
      rank: 1,
      modeCompatibilityScore: score,
      predictionUncertainty: 'high',
      explanation: `Ranked by ${mode === 'deeper' ? 'Go Deeper' : 'Stay in the Vibe'}.`,
    },
    reason: `Ranked by ${mode === 'deeper' ? 'Go Deeper' : 'Stay in the Vibe'}.`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({
    user: {
      id: 'user-1',
      displayName: 'Tester',
      preferences: { defaultMode: 'stay' },
    },
    accessToken: 'tok-1',
    initialized: true,
  });
  usePlayerStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('Phase 8 Frontend Recommendation Flows', () => {
  it('calls real backend changeMode when clicking Stay / Go Deeper, updates recommendationQueue, and preserves manualQueue', async () => {
    recommendationApi.startSession.mockResolvedValue({
      supported: true,
      session: {
        _id: 'sess-100',
        name: 'DEAM Track 2',
        seedTrackId: supportedSeed,
        recommendationMode: 'stay',
        progressionDirection: null,
        progressionStrength: 'moderate',
        stateRevision: 0,
        isSupportedSeed: true,
        progressionStepCount: 0,
        status: 'active',
        anchorState: {
          seed_recording_id: 'deam:2',
          predicted_valence: 0.12,
          predicted_arousal: 0.08,
          reliability_tier: 'high',
        },
      },
      recommendations: {
        requestId: 'req-stay-1',
        selectedMode: 'stay',
        stateRevision: 0,
        progressionStatus: 'maintaining_anchor',
        versions: { algorithmVersion: '0.7.0' },
      },
      queueTracks: [
        makeCandidate('deam:3', 'Stay Candidate 1', 'stay', 0.88),
        makeCandidate('deam:4', 'Stay Candidate 2', 'stay', 0.84),
      ],
    });

    await act(async () => {
      await useSessionStore.getState().startSupportedSession(supportedSeed, {
        autoplay: false,
      });
    });

    // User manually queues a track via Add to queue
    act(() => {
      usePlayerStore.getState().addToQueue({
        sourceProvider: 'local-audio',
        externalId: 'warm-static',
        title: 'User Manual Track',
        artists: ['Manual Artist'],
        durationSeconds: 12,
        audioSource: {
          provider: 'local-audio',
          externalId: 'warm-static',
          streamUrl: '/audio/warm-static.wav',
          availabilityStatus: 'available',
        },
      });
    });

    recommendationApi.changeMode.mockResolvedValue({
      supported: true,
      session: {
        _id: 'sess-100',
        name: 'DEAM Track 2',
        seedTrackId: supportedSeed,
        recommendationMode: 'deeper',
        progressionDirection: 'acoustic_immersion',
        progressionStrength: 'moderate',
        stateRevision: 1,
        isSupportedSeed: true,
        progressionStepCount: 0,
        status: 'active',
      },
      recommendations: {
        requestId: 'req-deep-1',
        selectedMode: 'deeper',
        stateRevision: 1,
        progressionStatus: 'acoustic_exploration',
        proposedProgressionTarget: { direction: 'acoustic_immersion' },
      },
      queueTracks: [
        makeCandidate('deam:7', 'Deeper Acoustic 1', 'deeper', 0.91),
        makeCandidate('deam:8', 'Deeper Acoustic 2', 'deeper', 0.87),
      ],
    });

    render(
      <MemoryRouter>
        <VibeModeSelector />
        <RecommendationQueue />
      </MemoryRouter>,
    );

    expect(screen.getByText('Stay Candidate 1')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Go Deeper/ }));

    expect(recommendationApi.changeMode).toHaveBeenCalledWith(
      'sess-100',
      expect.objectContaining({
        mode: 'deeper',
        progressionDirection: 'acoustic_immersion',
        expectedStateRevision: 0,
      }),
      expect.any(Object),
    );

    await waitFor(() => {
      expect(screen.getByText('Deeper Acoustic 1')).toBeVisible();
    });
    // Stay candidates replaced; Manual track preserved before algorithm queue!
    expect(screen.queryByText('Stay Candidate 1')).not.toBeInTheDocument();
    expect(screen.getByText('User Manual Track')).toBeVisible();
    expect(usePlayerStore.getState().manualQueue).toHaveLength(1);
    expect(usePlayerStore.getState().recommendationQueue).toHaveLength(2);
    // Direction pills visible after switching to Go Deeper
    expect(screen.getByRole('button', { name: 'Calmer' })).toBeVisible();
  });

  it('cancels stale rapid mode-switch responses and only applies the latest mode', async () => {
    useSessionStore.setState({
      id: 'sess-race',
      persisted: true,
      isSupportedSeed: true,
      seedTrackId: 'deam:2',
      seedTrack: supportedSeed,
      mode: 'stay',
      stateRevision: 0,
    });
    usePlayerStore
      .getState()
      .loadQueue([supportedSeed], 0, { autoplay: false });

    let resolveSlow;
    recommendationApi.changeMode
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlow = resolve;
          }),
      )
      .mockResolvedValueOnce({
        supported: true,
        session: {
          _id: 'sess-race',
          recommendationMode: 'stay',
          stateRevision: 2,
          isSupportedSeed: true,
          status: 'active',
        },
        recommendations: { selectedMode: 'stay', stateRevision: 2 },
        queueTracks: [makeCandidate('deam:20', 'Latest Stay Winner', 'stay')],
      });

    render(
      <MemoryRouter>
        <VibeModeSelector />
        <RecommendationQueue />
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole('button', { name: /Go Deeper/ }));
    await userEvent.click(
      screen.getByRole('button', { name: /Stay in the Vibe/ }),
    );

    // Resolve earlier slow response AFTER the newer response completed
    await act(async () => {
      resolveSlow?.({
        supported: true,
        session: {
          _id: 'sess-race',
          recommendationMode: 'deeper',
          stateRevision: 1,
          isSupportedSeed: true,
          status: 'active',
        },
        recommendations: { selectedMode: 'deeper', stateRevision: 1 },
        queueTracks: [makeCandidate('deam:99', 'Stale Deeper Loser', 'deeper')],
      });
    });

    await waitFor(() => {
      expect(screen.getByText('Latest Stay Winner')).toBeVisible();
    });
    expect(screen.queryByText('Stale Deeper Loser')).not.toBeInTheDocument();
  });

  it('refills recommendationQueue automatically when dropping to threshold <= 3 and handles degraded engine / unsupported tracks', async () => {
    useSessionStore.setState({
      id: 'sess-refill',
      persisted: true,
      isSupportedSeed: true,
      seedTrackId: 'deam:2',
      seedTrack: supportedSeed,
      mode: 'stay',
      stateRevision: 0,
    });
    usePlayerStore.getState().loadQueue([supportedSeed], 0, {
      autoplay: false,
      recommendationTracks: [
        makeCandidate('deam:10', 'Rec 10'),
        makeCandidate('deam:11', 'Rec 11'),
        makeCandidate('deam:12', 'Rec 12'),
        makeCandidate('deam:13', 'Rec 13'),
      ],
    });

    recommendationApi.queryRecommendations.mockResolvedValue({
      supported: true,
      queueTracks: [
        makeCandidate('deam:14', 'Refill Rec 14'),
        makeCandidate('deam:15', 'Refill Rec 15'),
      ],
    });

    // Remove 1 recommendation track -> remaining drops to 3 -> triggers low-water refill!
    const toRemove =
      usePlayerStore.getState().recommendationQueue[0].queueItemId;
    await act(async () => {
      usePlayerStore.getState().removeFromQueue(toRemove);
    });

    await waitFor(() => {
      expect(recommendationApi.queryRecommendations).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(usePlayerStore.getState().recommendationQueue).toHaveLength(5);
    });

    // Verify unsupported track shows honest unsupported notice & degraded engine renders retry
    act(() => {
      useSessionStore.setState({
        isSupportedSeed: false,
        unsupportedReason: 'YouTube track is not indexed in corpus.',
      });
      usePlayerStore.getState().loadQueue([
        {
          sourceProvider: 'youtube',
          externalId: 'dQw4w9WgXcQ',
          title: 'External YouTube Song',
          channelTitle: 'YT Channel',
          embeddable: true,
        },
      ]);
    });

    render(
      <MemoryRouter>
        <Session />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        /Algorithmic recommendations unavailable for this source/i,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: /Browse supported CC tracks/i }),
    ).toBeVisible();
  });

  it('routes external YouTube tracks through multi-level Level 2 Stay-in-the-Vibe, preserves manualQueue, and disables Go Deeper honestly', async () => {
    const ytSeed = {
      id: 'yt_hoshwalon',
      sourceProvider: 'youtube',
      externalId: 'yt_hoshwalon',
      title: 'Hoshwalon Ko Khabar Kya',
      artists: ['Jagjit Singh'],
      channelTitle: 'Ishtar Music',
      durationSeconds: 306,
      embeddable: true,
      availabilityStatus: 'available',
      videoSource: {
        provider: 'youtube',
        externalId: 'yt_hoshwalon',
        availabilityStatus: 'available',
        embeddable: true,
      },
    };

    recommendationApi.routed.mockResolvedValue({
      canonicalRecordingId: 'mb:c768ffb7-5058-4ae5-98bf-441bcb1da2a9',
      intelligenceLevel: 'LEVEL_2_PARTIAL_FEATURES',
      recommendationMethod: 'vybe_level2_partial_acousticbrainz_v1',
      recommendationMethodLabel:
        'Recommendations based on limited musical features',
      evidenceGroupsUsed: ['timbre', 'spectral', 'rhythm', 'dynamics', 'tonal'],
      evidenceCoverage: 1,
      supportedModes: ['stay'],
      supportedProgressionDirections: [],
      explanations: [
        'Ranked 1 candidates using AcousticBrainz CC0 partial descriptors; Go Deeper progression disabled.',
      ],
      rankedCandidates: [
        {
          rank: 1,
          canonicalRecordingId: 'mbid:0bbcaa30-cec6-4baa-b7d5-8971c9850ab6',
          title: 'Shlok - Hey Gobind Hey Gopal',
          artists: ['Jagjit Singh'],
          modeCompatibilityScore: 0.6728,
          humanReadableExplanation:
            'Partial musical similarity across 5/5 core groups.',
          playback: {
            playbackEligible: true,
            provider: 'youtube',
            engine: 'youtube-iframe',
            externalId: 'hPF4xm67hhs',
            title: 'Shlok - Hey Gobind Hey Gopal | Jagjit Singh',
            durationSeconds: 315,
          },
        },
      ],
    });

    await act(async () => {
      await useSessionStore
        .getState()
        .startRoutedExternalSession(ytSeed, { autoplay: false });
    });

    act(() => {
      usePlayerStore.getState().addToQueue({
        sourceProvider: 'local-audio',
        externalId: 'warm-static',
        title: 'Pinned Manual Song',
        artists: ['Manual'],
        durationSeconds: 10,
        audioSource: {
          provider: 'local-audio',
          externalId: 'warm-static',
          streamUrl: '/audio/warm-static.wav',
          availabilityStatus: 'available',
        },
      });
    });

    render(
      <MemoryRouter>
        <VibeModeSelector />
        <RecommendationQueue />
      </MemoryRouter>,
    );

    expect(recommendationApi.routed).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'youtube',
        title: 'Hoshwalon Ko Khabar Kya',
        mode: 'stay',
        playableOnly: true,
      }),
      expect.any(Object),
    );
    expect(screen.getByText('Shlok - Hey Gobind Hey Gopal')).toBeVisible();
    expect(screen.getByText('Pinned Manual Song')).toBeVisible();
    expect(screen.getByRole('button', { name: /Go Deeper/i })).toBeDisabled();
    expect(
      screen.getByText(/Requires full acoustic analysis \(Level 1\)/i),
    ).toBeVisible();
  });
});

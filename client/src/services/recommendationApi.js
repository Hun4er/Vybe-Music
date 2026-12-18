import { api } from './api.js';

const unwrap = (response) => response.data.data;

export function getApiOrigin() {
  const base = api.defaults.baseURL || 'http://localhost:5000/api/v1';
  try {
    return new URL(base, window.location.origin).origin;
  } catch {
    return '';
  }
}

export function resolveRecommendationAudioUrl(streamUrl) {
  if (!streamUrl) return null;
  if (/^https?:\/\//i.test(streamUrl)) return streamUrl;
  if (streamUrl.startsWith('/api/')) {
    const origin = getApiOrigin();
    return origin ? `${origin}${streamUrl}` : streamUrl;
  }
  return streamUrl;
}

export const recommendationApi = {
  getSupportedTracks({
    q = '',
    dataset = '',
    page = 1,
    limit = 24,
    signal,
  } = {}) {
    return api
      .get('/recommendations/supported-tracks', {
        params: {
          ...(q ? { q } : {}),
          ...(dataset ? { dataset } : {}),
          page,
          limit,
          playableOnly: 'true',
        },
        signal,
      })
      .then(unwrap);
  },

  getCoverage({ signal } = {}) {
    return api.get('/recommendations/coverage', { signal }).then(unwrap);
  },

  preview(payload, { signal } = {}) {
    return api
      .post('/recommendations/preview', payload, { signal })
      .then(unwrap);
  },

  routed(payload, { signal } = {}) {
    return api
      .post('/recommendations/routed', payload, { signal })
      .then(unwrap);
  },

  resolveIntelligence(payload, { signal } = {}) {
    return api
      .post('/music-intelligence/resolve', payload, { signal })
      .then(unwrap);
  },

  startSession(payload, { signal } = {}) {
    return api.post('/vibe-sessions/start', payload, { signal }).then(unwrap);
  },

  getSession(sessionId, { signal } = {}) {
    return api.get(`/vibe-sessions/${sessionId}`, { signal }).then(unwrap);
  },

  queryRecommendations(sessionId, payload = {}, { signal } = {}) {
    return api
      .post(`/vibe-sessions/${sessionId}/recommendations`, payload, { signal })
      .then(unwrap);
  },

  changeMode(sessionId, payload, { signal } = {}) {
    return api
      .post(`/vibe-sessions/${sessionId}/mode`, payload, { signal })
      .then(unwrap);
  },

  reseedSession(sessionId, payload, { signal } = {}) {
    return api
      .post(`/vibe-sessions/${sessionId}/reseed`, payload, { signal })
      .then(unwrap);
  },

  recordEvent(sessionId, payload, { signal } = {}) {
    return api
      .post(`/vibe-sessions/${sessionId}/events`, payload, { signal })
      .then(unwrap);
  },
};

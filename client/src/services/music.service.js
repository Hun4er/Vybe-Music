import { api } from './api.js';

const unwrap = (response) => response.data.data;

export const musicService = {
  search: ({ q, pageToken, maxResults, signal } = {}) =>
    api
      .get('/music/search', {
        params: {
          q,
          ...(pageToken ? { pageToken } : {}),
          ...(maxResults ? { maxResults } : {}),
        },
        signal,
      })
      .then(unwrap),

  getTrack: (provider, externalId) =>
    api.get(`/music/tracks/${provider}/${externalId}`).then(unwrap),

  resolveTrack: (externalId, sourceProvider = 'youtube') =>
    api
      .post('/music/tracks/resolve', {
        sourceProvider,
        externalId,
      })
      .then(unwrap),

  recordListeningEvent: (payload) =>
    api.post('/history/events', payload).then(unwrap),
};

import { api } from './api.js';
const data = (response) => response.data.data;
export const libraryService = {
  list: (params) => api.get('/library/saved-tracks', { params }).then(data),
  save: (trackId) => api.post('/library/saved-tracks', { trackId }).then(data),
  remove: (trackId) => api.delete('/library/saved-tracks/' + trackId),
  history: (params) => api.get('/history', { params }).then(data),
  clearHistory: () => api.delete('/history'),
};

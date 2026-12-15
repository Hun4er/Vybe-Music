import { api } from './api.js';
const data = (response) => response.data.data;
export const playlistService = {
  list: (params) => api.get('/playlists', { params }).then(data),
  get: (id, params) => api.get('/playlists/' + id, { params }).then(data),
  create: (body) => api.post('/playlists', body).then(data),
  update: (id, body) => api.patch('/playlists/' + id, body).then(data),
  remove: (id) => api.delete('/playlists/' + id),
  addTrack: (id, trackId) =>
    api.post('/playlists/' + id + '/tracks', { trackId }).then(data),
  removeTrack: (id, itemId) =>
    api.delete('/playlists/' + id + '/tracks/' + itemId),
  reorder: (id, itemId, position, revision) =>
    api
      .patch('/playlists/' + id + '/tracks/reorder', {
        itemId,
        position,
        revision,
      })
      .then(data),
};

import { api } from './api.js';
const data = (response) => response.data.data;
export const sessionService = {
  list: (params) => api.get('/sessions', { params }).then(data),
  get: (id) => api.get('/sessions/' + id).then(data),
  create: (body) => api.post('/sessions', body).then(data),
  update: (id, body) => api.patch('/sessions/' + id, body).then(data),
  save: (id) => api.post('/sessions/' + id + '/save', {}).then(data),
  resume: (id) => api.post('/sessions/' + id + '/resume', {}).then(data),
  end: (id) => api.post('/sessions/' + id + '/end', {}).then(data),
  remove: (id) => api.delete('/sessions/' + id),
};

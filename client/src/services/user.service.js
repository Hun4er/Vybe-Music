import { api } from './api.js';
const data = (response) => response.data.data;
export const userService = {
  get: () => api.get('/users/me').then(data),
  update: (body) => api.patch('/users/me', body).then(data),
  preferences: () => api.get('/users/me/preferences').then(data),
  updatePreferences: (body) =>
    api.patch('/users/me/preferences', body).then(data),
  changePassword: (body) => api.patch('/users/me/password', body),
};

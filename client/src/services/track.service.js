import { api } from './api.js';
export const trackService = {
  fixture: (externalId) =>
    api
      .post('/tracks/fixtures', { externalId })
      .then((response) => response.data.data),
};

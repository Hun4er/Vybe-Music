import axios from 'axios';
import { useAuthStore } from '../store/auth.store.js';
// Only public configuration belongs in VITE_ variables. No credentials in the client.
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1',
  timeout: 8000,
  withCredentials: true,
});
const authTransport = axios.create({
  baseURL: api.defaults.baseURL,
  timeout: 8000,
  withCredentials: true,
});
let csrfFlight;
let csrfToken;
let refreshFlight;
let generation = 0;
let hasRefreshCookie;

export const apiMessage = (error) =>
  error.response?.data?.error?.message ||
  'Unable to reach VYBE. Please try again.';
async function getCsrf() {
  if (csrfToken) return csrfToken;
  if (!csrfFlight)
    csrfFlight = authTransport
      .get('/auth/csrf')
      .then(({ data }) => {
        csrfToken = data.data.csrfToken;
        hasRefreshCookie = data.data.hasRefreshCookie;
        return csrfToken;
      })
      .finally(() => {
        csrfFlight = null;
      });
  return csrfFlight;
}
export async function authRequest(path, body = {}, token) {
  const headers = { 'X-CSRF-Token': await getCsrf() };
  if (token) headers.Authorization = 'Bearer ' + token;
  try {
    return await authTransport.post(path, body, { headers });
  } catch (error) {
    if (error.response?.data?.error?.code === 'CSRF_FAILED')
      csrfToken = undefined;
    throw error;
  }
}
export function clearAuthentication() {
  generation++;
  csrfToken = undefined;
  useAuthStore.getState().clear();
}
export async function hasStoredSession() {
  await getCsrf();
  return hasRefreshCookie !== false;
}
export function refreshAuthentication() {
  if (!refreshFlight) {
    const started = generation;
    refreshFlight = authRequest('/auth/refresh')
      .then(({ data }) => {
        if (started !== generation) throw new Error('Authentication changed');
        useAuthStore.getState().accept(data.data);
        return data.data.accessToken;
      })
      .catch((error) => {
        if (started === generation) clearAuthentication();
        throw error;
      })
      .finally(() => {
        refreshFlight = null;
      });
  }
  return refreshFlight;
}
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) config.headers.Authorization = 'Bearer ' + token;
  return config;
});
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (
      error.response?.status !== 401 ||
      !original ||
      original._retried ||
      original.url.startsWith('/auth/') ||
      !useAuthStore.getState().accessToken
    )
      throw error;
    original._retried = true;
    const token = await refreshAuthentication();
    original.headers.Authorization = 'Bearer ' + token;
    return api(original);
  },
);
export const getHealth = () =>
  api.get('/health').then((response) => response.data);
export const getReadiness = () =>
  api.get('/ready').then((response) => response.data);

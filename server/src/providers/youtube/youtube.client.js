import {
  YouTubeProviderError,
  mapYouTubeHttpError,
  providerNotConfiguredError,
} from './youtube.errors.js';

const ALLOWED_ENDPOINTS = new Set(['search', 'videos']);

/**
 * Low-level HTTP client for allowlisted YouTube Data API v3 endpoints.
 * Keeps YOUTUBE_API_KEY strictly internal and enforces request timeouts.
 */
export function createYouTubeClient({
  apiKey = '',
  baseUrl = 'https://www.googleapis.com/youtube/v3',
  timeoutMs = 10_000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedBase = baseUrl.replace(/\/+$/, '');

  function isConfigured() {
    return Boolean(apiKey && apiKey.trim());
  }

  async function request(endpoint, params = {}) {
    if (!isConfigured()) throw providerNotConfiguredError();
    if (!ALLOWED_ENDPOINTS.has(endpoint)) {
      throw new YouTubeProviderError(
        400,
        'PROVIDER_BAD_REQUEST',
        'Unsupported provider endpoint',
      );
    }

    const url = new URL(`${normalizedBase}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
    url.searchParams.set('key', apiKey.trim());

    let response;
    try {
      response = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new YouTubeProviderError(
          504,
          'PROVIDER_TIMEOUT',
          'YouTube API request timed out. Please try again.',
          { retryable: true },
        );
      }
      throw new YouTubeProviderError(
        502,
        'PROVIDER_UNAVAILABLE',
        'Unable to reach YouTube API. Check network connectivity and try again.',
        { retryable: true },
      );
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw mapYouTubeHttpError(response.status, payload);
    }

    if (!payload || typeof payload !== 'object') {
      throw new YouTubeProviderError(
        502,
        'PROVIDER_INVALID_RESPONSE',
        'Received an unexpected response from YouTube.',
      );
    }

    return payload;
  }

  return {
    isConfigured,
    searchList: (params) => request('search', params),
    videosList: (params) => request('videos', params),
  };
}

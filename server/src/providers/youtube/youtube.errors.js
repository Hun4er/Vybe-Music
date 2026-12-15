import { ApiError } from '../../utils/ApiError.js';

/**
 * Domain error for external YouTube Data API v3 failures.
 * Never embeds API keys or raw Google error payloads in public messages.
 */
export class YouTubeProviderError extends ApiError {
  constructor(status, code, message, { retryable = false } = {}) {
    super(status, code, message);
    this.retryable = retryable;
  }
}

export function providerNotConfiguredError() {
  return new YouTubeProviderError(
    503,
    'PROVIDER_NOT_CONFIGURED',
    'YouTube search is not configured on this server yet. Add YOUTUBE_API_KEY in server/.env to enable live discovery.',
  );
}

export function quotaExhaustedError() {
  return new YouTubeProviderError(
    429,
    'PROVIDER_QUOTA_EXCEEDED',
    'Daily YouTube API search quota has been reached. Try again later or play tracks already in your library.',
  );
}

export function mapYouTubeHttpError(status, payload) {
  const reasons = (payload?.error?.errors ?? [])
    .map((entry) => entry?.reason)
    .filter(Boolean);
  const msg = String(payload?.error?.message ?? '').toLowerCase();

  if (
    reasons.some((r) =>
      [
        'quotaExceeded',
        'dailyLimitExceeded',
        'rateLimitExceeded',
        'userRateLimitExceeded',
      ].includes(r),
    ) ||
    msg.includes('quota')
  ) {
    return quotaExhaustedError();
  }

  if (
    reasons.some((r) =>
      [
        'keyInvalid',
        'keyExpired',
        'ipRefererBlocked',
        'accessNotConfigured',
      ].includes(r),
    ) ||
    msg.includes('api key')
  ) {
    return new YouTubeProviderError(
      503,
      'PROVIDER_INVALID_KEY',
      'The configured YouTube API key is invalid or restricted for this server.',
    );
  }

  if (status === 404 || reasons.includes('videoNotFound')) {
    return new YouTubeProviderError(
      404,
      'TRACK_NOT_FOUND',
      'This YouTube track could not be found.',
    );
  }

  if (status === 400) {
    return new YouTubeProviderError(
      400,
      'PROVIDER_BAD_REQUEST',
      'Invalid music discovery request.',
    );
  }

  return new YouTubeProviderError(
    502,
    'PROVIDER_UNAVAILABLE',
    'YouTube music discovery is temporarily unavailable. Please try again shortly.',
    { retryable: status >= 500 },
  );
}

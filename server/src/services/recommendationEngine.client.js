import { randomUUID } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';

function mapPythonError(status, payload) {
  const detail = payload?.detail;
  const code = typeof detail === 'object' && detail?.code ? detail.code : null;
  const message =
    typeof detail === 'object' && detail?.message
      ? detail.message
      : typeof detail === 'string'
        ? detail
        : 'Recommendation service returned an error';

  if (status === 401 || status === 403) {
    return new ApiError(
      502,
      'RECOMMENDATION_AUTH_ERROR',
      'Internal recommendation service authentication failed',
    );
  }
  if (status === 409 || code === 'STATE_REVISION_CONFLICT') {
    return new ApiError(409, 'STATE_REVISION_CONFLICT', message);
  }
  if (
    status === 422 ||
    code === 'UNSUPPORTED_SEED_RECORDING' ||
    code === 'UNSUPPORTED_RECORDING'
  ) {
    return new ApiError(422, 'UNSUPPORTED_SEED_RECORDING', message);
  }
  if (status === 400) {
    return new ApiError(400, code || 'INVALID_RECOMMENDATION_REQUEST', message);
  }
  if (status === 503) {
    return new ApiError(
      503,
      'RECOMMENDATION_ENGINE_UNAVAILABLE',
      'Recommendation engine is temporarily unavailable',
    );
  }
  return new ApiError(502, code || 'RECOMMENDATION_ENGINE_ERROR', message);
}

/**
 * Bounded, authenticated HTTP client for the internal Python FastAPI recommendation service.
 * Only read-only requests are eligible for a single transient retry; mutating state advances never retry blindly.
 */
export function createRecommendationEngineClient(config) {
  const baseUrl = config?.RECOMMENDATION_SERVICE_URL || 'http://127.0.0.1:8001';
  const internalToken =
    config?.RECOMMENDATION_INTERNAL_TOKEN ||
    'vybe-dev-internal-token-change-in-production';
  const connectTimeoutMs = config?.RECOMMENDATION_CONNECT_TIMEOUT_MS || 1000;
  const queryTimeoutMs = config?.RECOMMENDATION_QUERY_TIMEOUT_MS || 3000;
  const sequenceTimeoutMs = config?.RECOMMENDATION_SEQUENCE_TIMEOUT_MS || 5000;

  async function requestOnce(
    path,
    {
      method = 'GET',
      body,
      timeoutMs,
      correlationId,
      authenticated = true,
    } = {},
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = {
      Accept: 'application/json',
      'X-Correlation-Id': correlationId || randomUUID(),
    };
    if (authenticated) {
      headers['X-VYBE-Internal-Token'] = internalToken;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let json = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = { detail: text };
        }
      }

      if (!response.ok) {
        throw mapPythonError(response.status, json);
      }
      return json;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.name === 'AbortError') {
        throw new ApiError(
          504,
          'RECOMMENDATION_ENGINE_TIMEOUT',
          'Recommendation service timed out before responding',
        );
      }
      throw new ApiError(
        503,
        'RECOMMENDATION_ENGINE_UNAVAILABLE',
        'Recommendation service is unreachable right now',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function request(path, options = {}) {
    const { readOnly = false } = options;
    try {
      return await requestOnce(path, options);
    } catch (error) {
      const transient =
        readOnly &&
        error instanceof ApiError &&
        (error.status === 503 || error.status === 504);
      if (!transient) throw error;
      return requestOnce(path, options);
    }
  }

  return {
    healthReady(opts = {}) {
      return request('/health/ready', {
        method: 'GET',
        timeoutMs: connectTimeoutMs,
        authenticated: false,
        readOnly: true,
        ...opts,
      });
    },
    getEngineInfo(opts = {}) {
      return request('/internal/v1/engine/info', {
        method: 'GET',
        timeoutMs: connectTimeoutMs,
        readOnly: true,
        ...opts,
      });
    },
    getCatalog(params = {}, opts = {}) {
      const qs = new URLSearchParams();
      if (params.q) qs.set('q', params.q);
      if (params.dataset) qs.set('dataset', params.dataset);
      if (params.playableOnly !== undefined) {
        qs.set('playable_only', String(Boolean(params.playableOnly)));
      }
      if (params.byIds?.length) qs.set('by_ids', params.byIds.join(','));
      if (params.page) qs.set('page', String(params.page));
      if (params.limit) qs.set('limit', String(params.limit));
      const query = qs.toString();
      return request(
        `/internal/v1/catalog/recordings${query ? `?${query}` : ''}`,
        {
          method: 'GET',
          timeoutMs: queryTimeoutMs,
          readOnly: true,
          ...opts,
        },
      );
    },
    validateRecordings(recordingIds, opts = {}) {
      return request('/internal/v1/recordings/validate', {
        method: 'POST',
        body: { recording_ids: recordingIds },
        timeoutMs: queryTimeoutMs,
        readOnly: true,
        ...opts,
      });
    },
    initializeSession(payload, opts = {}) {
      return request('/internal/v1/session/initialize', {
        method: 'POST',
        body: payload,
        timeoutMs: queryTimeoutMs,
        readOnly: false,
        ...opts,
      });
    },
    advanceSession(payload, opts = {}) {
      return request('/internal/v1/session/advance', {
        method: 'POST',
        body: payload,
        timeoutMs: queryTimeoutMs,
        readOnly: false,
        ...opts,
      });
    },
    changeMode(payload, opts = {}) {
      return request('/internal/v1/session/change-mode', {
        method: 'POST',
        body: payload,
        timeoutMs: queryTimeoutMs,
        readOnly: false,
        ...opts,
      });
    },
    reseedSession(payload, opts = {}) {
      return request('/internal/v1/session/reseed', {
        method: 'POST',
        body: payload,
        timeoutMs: queryTimeoutMs,
        readOnly: false,
        ...opts,
      });
    },
    queryRecommendations(payload, opts = {}) {
      const horizon = payload?.planning_horizon ?? 3;
      const includeSeq = payload?.include_sequence !== false && horizon > 0;
      return request('/internal/v1/recommendations/query', {
        method: 'POST',
        body: payload,
        timeoutMs: includeSeq ? sequenceTimeoutMs : queryTimeoutMs,
        readOnly: true,
        ...opts,
      });
    },
    planSequence(payload, opts = {}) {
      return request('/internal/v1/recommendations/sequence', {
        method: 'POST',
        body: payload,
        timeoutMs: sequenceTimeoutMs,
        readOnly: true,
        ...opts,
      });
    },
    ingestDynamicRecording(payload, opts = {}) {
      return request('/internal/v1/catalog/ingest', {
        method: 'POST',
        body: payload,
        timeoutMs: opts.timeoutMs ?? 60_000,
        readOnly: false,
        ...opts,
      });
    },
    ingestDynamicRecordingsBatch(payload, opts = {}) {
      return request('/internal/v1/catalog/ingest-batch', {
        method: 'POST',
        body: payload,
        timeoutMs: opts.timeoutMs ?? 120_000,
        readOnly: false,
        ...opts,
      });
    },
    refreshCatalog(opts = {}) {
      return request('/internal/v1/catalog/refresh', {
        method: 'POST',
        body: {},
        timeoutMs: opts.timeoutMs ?? 15_000,
        readOnly: false,
        ...opts,
      });
    },
    revokeDynamicRecording(payload, opts = {}) {
      return request('/internal/v1/catalog/revoke', {
        method: 'POST',
        body: payload,
        timeoutMs: opts.timeoutMs ?? 15_000,
        readOnly: false,
        ...opts,
      });
    },
    rollbackCatalog(payload, opts = {}) {
      return request('/internal/v1/catalog/rollback', {
        method: 'POST',
        body: payload,
        timeoutMs: opts.timeoutMs ?? 15_000,
        readOnly: false,
        ...opts,
      });
    },
  };
}

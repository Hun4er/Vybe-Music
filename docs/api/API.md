# API v1

Base URL: http://localhost:5000/api/v1. REST JSON responses.

## Implemented: GET /health

Process liveness only. No request body. 200:

```json
{ "success": true, "data": { "status": "ok", "service": "vybe-api" } }
```

## Implemented: GET /ready

Checks Mongoose connected state plus an actual MongoDB ping. 200:

```json
{
  "success": true,
  "data": { "status": "ready", "dependencies": { "mongodb": "connected" } }
}
```

503 when missing, disconnected, or failing ping:

```json
{
  "success": false,
  "data": {
    "status": "not_ready",
    "dependencies": { "mongodb": "unavailable" }
  }
}
```

## Error envelope

```json
{
  "success": false,
  "error": { "code": "NOT_FOUND", "message": "Endpoint not found" }
}
```

Codes/status: NOT_FOUND 404; INVALID_JSON 400; ORIGIN_NOT_ALLOWED 403; PAYLOAD_TOO_LARGE 413; RATE_LIMITED 429; INTERNAL_ERROR 500. Every request receives X-Request-Id. Responses never include stack traces or connection strings.

API limit: 120 requests/minute/IP. JSON body limit: 16KB. Only CLIENT_URL is allowed as a browser origin; non-browser requests without Origin remain permitted. CORS is not authentication.

## Planned, not implemented

YouTube search, playback metadata, authentication, session persistence and recommendation endpoints. The research contract is a proposal in ../research/RECOMMENDATION_ENGINE.md, not an available endpoint.

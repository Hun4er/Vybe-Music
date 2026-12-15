# Phase 2 database architecture

Backend models and resource APIs are implemented and connected to the approved React screens. No production data migration or destructive schema operation is included.

All models use Mongoose timestamps and strict schemas. IDs are MongoDB ObjectIds, validated as 24 hexadecimal characters at the HTTP boundary. References are checked by services; MongoDB does not enforce foreign keys. Owner IDs come exclusively from validated access tokens. User preferences are bounded embedded structures; growing lists use separate collections.

| Collection      | Required fields                                                                                                     | Optional/default fields                                                                                                                                                                                                            | Main indexes                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| users           | displayName String(80), email String(254), passwordHash String                                                      | role=user, accountStatus=active, preferences, lastLoginAt Date                                                                                                                                                                     | unique email                                                  |
| refreshsessions | userId ObjectId, tokenHash String, tokenFamilyId String, expiresAt Date                                             | revokedAt, lastUsedAt, rotation Number=0                                                                                                                                                                                           | unique family, user+revokedAt, TTL expiresAt                  |
| tracks          | sourceProvider (`fixture` \| `youtube` \| `local-audio`), externalId String(128), title String(300), metadataSource | artists bounded array, channelTitle, album, durationSeconds >=0, artworkUrl, language, audioSource, videoSource, verifiedRecordingMatch, availabilityStatus, publishedAt, embeddable, categoryId, regionRestricted, lastVerifiedAt | unique provider+externalId                                    |
| vibesessions    | userId, name String(100)                                                                                            | optional seedTrackId, selectedMood String(50), mode=stay, status=active, startedAt, endedAt, savedAt                                                                                                                               | user+createdAt+id, user+savedAt+id                            |
| listeningevents | userId, trackId, eventType, clientEventId String(100), occurredAt Date                                              | sessionId, playbackInstanceId, position/duration 0..86400, source (`development-fixture` \| `youtube-iframe-player` \| `html5-audio-player`)                                                                                       | unique user+clientEventId, user+occurredAt+id, user+sessionId |
| playlists       | userId, name String(100)                                                                                            | description String(1000), artworkUrl, visibility=private, revision=0                                                                                                                                                               | user+createdAt+id                                             |
| playlistitems   | playlistId, trackId, position Number>=0                                                                             | timestamps                                                                                                                                                                                                                         | unique playlist+track, playlist+position+id                   |
| savedtracks     | userId, trackId                                                                                                     | timestamps                                                                                                                                                                                                                         | unique user+track, user+createdAt+id                          |

Preferences: languages, moods and genres each contain at most 20 strings of at most 50 characters. Default mode is stay/deeper; explicit content is a boolean. Preferences are stored for future use and do not power a trained model. Email is lowercased and trimmed. Password hashes are excluded from normal queries and every account response is explicitly projected.

## Ownership and lifecycle

All private queries include userId. Another user's resource returns 404. Saved-track deletion scopes by user+track and is idempotent. No account deletion, email changes, admin role assignment or public playlist sharing is exposed.

Session create starts active. PATCH can rename/change mood or mode; only active sessions can pause. Save stamps savedAt without ending playback or changing state. Resume accepts paused/completed, preserves startedAt and clears endedAt. End accepts active/paused and stamps endedAt. A completed session must resume before mood/mode changes. Repeated invalid transitions return 409. Updates compare document versions to reject stale writes. Session deletion retains history but removes its session reference atomically.

PlaylistItems keep playlists bounded and forbid duplicate tracks. Positions are contiguous zero-based integers. All playlist mutations update the parent's revision inside a transaction, serializing concurrent writers. Reorder requires the revision last read; stale updates return 409. Deleting a playlist removes its items in the same transaction. There is no public track deletion, avoiding orphaned library references.

Transactions require a replica set or sharded deployment. The configured development deployment was checked and supports transactions. Tests use a temporary local replica set. A standalone MongoDB server is insufficient for playlist mutations and session deletion; do not silently downgrade consistency. No Redis or external locking service is required.

List queries use bounded page/limit (default 20, maximum 50) with stable sorting and total/hasMore. This is suitable for Phase 2. At large scale replace offset pagination with indexed cursors before deep-history workloads.

## Refresh families

One refreshsessions document represents one family. Only the current token hash is stored; rotation atomically replaces it and increments a counter. A cryptographic MAC in the opaque token proves family membership even after rotation, allowing any authentic reused token to revoke that same document. This avoids accumulating old-token arrays or coordinating multiple rotation documents. Expiry is absolute, checked by queries and cleaned by TTL later. See AUTHENTICATION.md for trade-offs.

## Illustrative document

```json
{
  "name": "Evening Drift",
  "userId": "507f1f77bcf86cd799439011",
  "selectedMood": "Calm",
  "recommendationMode": "stay",
  "status": "active"
}
```

This fictional example omits database timestamps. Selected moods describe a musical choice, not inferred psychological or medical state. Only development fixture event ingestion exists as an internal service; no real playback event endpoint exists. Provider metadata retrieval and retention-policy review remain Phase 3 work.

Future collections are documented only: TrackFeatures, AudioEmbeddings, Recommendations, RecommendationFeedback, ModelVersions and EvaluationResults. No model-training use of listening data is implemented.

import { RecordingMapping } from '../models/index.js';

/**
 * Strict recording identity resolution.
 * Never guesses cross-provider equivalence from song title or artist text similarity.
 */
export function createRecordingIdentityService({ eligibilityService }) {
  return {
    async resolveIdentity(trackLike, { correlationId } = {}) {
      if (!trackLike) {
        return {
          mappingStatus: 'unsupported',
          researchRecordingId: null,
          recordingGroupId: null,
          reason: 'No track supplied for recommendation identity check.',
        };
      }

      if (trackLike.sourceProvider === 'research-audio') {
        const rid = trackLike.researchRecordingId || trackLike.externalId;
        const entry = await eligibilityService.getEntryById(rid, {
          correlationId,
        });
        if (entry) {
          return {
            mappingStatus: 'verified',
            researchRecordingId: entry.research_track_id,
            recordingGroupId: entry.recording_group_id,
            reason: null,
          };
        }
        return {
          mappingStatus: 'unsupported',
          researchRecordingId: null,
          recordingGroupId: null,
          reason: `Research recording "${rid}" is unavailable in the active index.`,
        };
      }

      // Check explicit persisted RecordingMapping table only (if ever populated by verified audit).
      if (trackLike.sourceProvider && trackLike.externalId) {
        const explicitMapping = await RecordingMapping.findOne({
          provider: trackLike.sourceProvider,
          externalId: trackLike.externalId,
        }).lean();

        if (explicitMapping) {
          if (
            explicitMapping.mappingStatus === 'verified' &&
            explicitMapping.researchRecordingId
          ) {
            return {
              mappingStatus: 'verified',
              researchRecordingId: explicitMapping.researchRecordingId,
              recordingGroupId: explicitMapping.recordingGroupId || null,
              reason: null,
            };
          }
          return {
            mappingStatus: explicitMapping.mappingStatus || 'unsupported',
            researchRecordingId: null,
            recordingGroupId: null,
            reason:
              explicitMapping.notes ||
              `Provider track (${trackLike.sourceProvider}:${trackLike.externalId}) is marked "${explicitMapping.mappingStatus}" and cannot run corpus recommendations.`,
          };
        }
      }

      const providerLabel =
        trackLike.sourceProvider === 'youtube'
          ? 'YouTube track'
          : trackLike.sourceProvider === 'local-audio'
            ? 'Local CC0 development synth track'
            : 'Illustrative demo track';

      return {
        mappingStatus: 'unsupported',
        researchRecordingId: null,
        recordingGroupId: null,
        reason: `${providerLabel} is not mapped to an indexed VYBE research recording. Choose any track from VYBE Supported Tracks to run Stay in the Vibe or Go Deeper.`,
      };
    },
  };
}

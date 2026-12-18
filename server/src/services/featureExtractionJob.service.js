import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  AudioAuthorizationRecord,
  CatalogVersion,
  FeatureExtractionJob,
  MusicIntelligenceRecord,
} from '../models/index.js';
import {
  buildAuthorizationMatrix,
  createDefaultDeniedPermissions,
} from '../providers/providerContract.js';
import { ApiError } from '../utils/ApiError.js';
import { classifyLicensePermissions } from './playbackEligibility.service.js';

const ACTIVE_OR_READY_STATUSES = [
  'PENDING',
  'VALIDATING',
  'AWAITING_AUTHORIZATION',
  'ACQUIRING_AUDIO',
  'EXTRACTING_FEATURES',
  'VALIDATING_FEATURES',
  'PREDICTING_EMOTION',
  'INDEXING',
  'READY',
];

const NON_TERMINAL_STATUSES = ACTIVE_OR_READY_STATUSES.filter(
  (s) => s !== 'READY',
);

const ALLOWED_PROVIDERS = new Set([
  'fma_small',
  'jamendo',
  'local_cc0',
  'research-audio',
]);

function validateContainmentPath(audioPath, rawAudioRoot) {
  const raw = String(audioPath || '').trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw)) {
    throw new ApiError(
      400,
      'INVALID_AUDIO_PATH',
      'Audio path must be a relative path inside approved research audio storage',
    );
  }
  const segments = raw.split(/[/\\]+/).filter(Boolean);
  if (segments.includes('..') || segments.length === 0) {
    throw new ApiError(
      400,
      'INVALID_AUDIO_PATH',
      'Path traversal segments are forbidden in audio paths',
    );
  }

  const rootResolved = path.resolve(rawAudioRoot);
  const candidate = path.resolve(rootResolved, raw);
  const rel = path.relative(rootResolved, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ApiError(
      400,
      'INVALID_AUDIO_PATH',
      'Resolved audio path escapes approved containment root',
    );
  }

  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(rootResolved);
    realTarget = fs.realpathSync(candidate);
  } catch {
    throw new ApiError(
      404,
      'AUDIO_FILE_NOT_FOUND',
      'Authorized audio file not found inside research storage',
    );
  }
  const realRel = path.relative(realRoot, realTarget);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new ApiError(
      400,
      'INVALID_AUDIO_PATH',
      'Symbolic link target escapes approved containment root',
    );
  }
  return realRel.split(path.sep).join('/');
}

function sanitizeSourceUrl(rawUrl) {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, 'INVALID_SOURCE_URL', 'Invalid sourceUrl format');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new ApiError(
      400,
      'INVALID_SOURCE_URL',
      'sourceUrl must use HTTPS without embedded credentials',
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  ) {
    throw new ApiError(
      400,
      'INVALID_SOURCE_URL',
      'Private or loopback sourceUrl hosts are forbidden',
    );
  }
  return parsed.toString();
}

function evaluateAnalysisAuthorization({
  provider,
  datasetId,
  license,
  title,
  artists,
  sourceUrl,
  audiodownloadAllowed = true,
}) {
  const prov = String(provider || 'unknown')
    .trim()
    .toLowerCase();
  if (!ALLOWED_PROVIDERS.has(prov)) {
    return {
      allowed: false,
      reason: `Provider '${prov}' is not permitted for dynamic audio analysis.`,
      perms: createDefaultDeniedPermissions(),
    };
  }

  const licenseInfo = classifyLicensePermissions(license, datasetId || prov, {
    artists,
    title,
    sourceUrl,
  });
  const auth = buildAuthorizationMatrix({
    provider: prov === 'fma_small' ? 'research-audio' : prov,
    licenseInfo,
    playbackEligibility: licenseInfo.localResearchPlayable
      ? 'playable'
      : 'playback_restricted',
    audiodownloadAllowed: Boolean(audiodownloadAllowed),
  });

  const allowed = Boolean(
    auth.permissions.audioAnalysisAllowed &&
    auth.permissions.featureStorageAllowed &&
    licenseInfo.localResearchPlayable,
  );
  return {
    allowed,
    reason: allowed
      ? auth.permissionBasis
      : auth.failClosedReason || licenseInfo.licenseNotes,
    perms: auth.permissions,
    licenseInfo,
  };
}

/**
 * Coordinates MongoDB FeatureExtractionJob state, idempotency, fail-closed license
 * validation, bounded Python extraction execution, and dynamic catalog cache invalidation.
 */
export function createFeatureExtractionJobService({
  engineClient,
  eligibilityService,
  maxConcurrentJobs = 1,
} = {}) {
  let activeJobsCount = 0;

  async function persistRestrictionJob({
    canonicalRecordingId,
    featureSchemaVersion,
    provider,
    sourceExternalId,
    reason,
    requestedBy,
  }) {
    const jobId = `job_${randomUUID().replace(/-/g, '')}`;
    return FeatureExtractionJob.create({
      jobId,
      canonicalRecordingId,
      featureSchemaVersion,
      status: 'RESTRICTED',
      provider,
      sourceExternalId,
      failureReason: String(reason || 'AUDIO_ANALYSIS_UNAUTHORIZED').slice(
        0,
        490,
      ),
      requestedBy: requestedBy || undefined,
      startedAt: new Date(),
      completedAt: new Date(),
    });
  }

  async function checkCancelled(jobId) {
    const doc = await FeatureExtractionJob.findOne({ jobId })
      .select('status')
      .lean();
    return !doc || doc.status === 'CANCELLED';
  }

  async function requestExtractionJob(
    input,
    { userId = null, retryFailed = false, correlationId } = {},
  ) {
    const schemaVer = String(input.featureSchemaVersion || '1.0.0');
    const canonicalId = String(input.canonicalRecordingId);
    const provider = String(input.provider || 'fma_small');
    const sourceExtId = String(input.sourceExternalId || input.researchTrackId);

    // 1. Validate audio containment, optional sourceUrl safety & fail-closed license BEFORE queueing work
    let safeRelPath;
    try {
      sanitizeSourceUrl(input.sourceUrl);
      safeRelPath = validateContainmentPath(
        input.audioPath,
        eligibilityService.rawAudioRoot,
      );
    } catch (err) {
      await persistRestrictionJob({
        canonicalRecordingId: canonicalId,
        featureSchemaVersion: schemaVer,
        provider,
        sourceExternalId: sourceExtId,
        reason: err.message,
        requestedBy: userId,
      }).catch(() => {});
      throw err;
    }

    const authCheck = evaluateAnalysisAuthorization({
      provider,
      datasetId: input.datasetId || provider,
      license: input.license,
      title: input.title,
      artists: input.artists || [],
      sourceUrl: input.sourceUrl || null,
      audiodownloadAllowed: input.audiodownloadAllowed ?? true,
    });
    if (!authCheck.allowed) {
      await persistRestrictionJob({
        canonicalRecordingId: canonicalId,
        featureSchemaVersion: schemaVer,
        provider,
        sourceExternalId: sourceExtId,
        reason: authCheck.reason,
        requestedBy: userId,
      }).catch(() => {});
      throw new ApiError(
        403,
        'AUDIO_ANALYSIS_UNAUTHORIZED',
        authCheck.reason || 'Audio analysis prohibited by recording license',
      );
    }

    // 2. Idempotent deduplication for existing active or READY jobs
    const existing = await FeatureExtractionJob.findOne({
      canonicalRecordingId: canonicalId,
      featureSchemaVersion: schemaVer,
      status: { $in: ACTIVE_OR_READY_STATUSES },
    }).lean();
    if (existing) {
      return { deduplicated: true, job: existing };
    }

    // 3. Explicit retry check for prior FAILED job (never auto-restarted!)
    let priorRetries = 0;
    const latestFailed = await FeatureExtractionJob.findOne({
      canonicalRecordingId: canonicalId,
      featureSchemaVersion: schemaVer,
      status: 'FAILED',
    })
      .sort({ createdAt: -1 })
      .lean();
    if (latestFailed) {
      if (!retryFailed) {
        throw new ApiError(
          409,
          'EXTRACTION_FAILED_REQUIRES_EXPLICIT_RETRY',
          'Previous extraction failed and is not automatically restarted; supply retryFailed=true to retry.',
        );
      }
      if ((latestFailed.retryCount || 0) >= (latestFailed.maxRetries || 2)) {
        throw new ApiError(
          409,
          'EXTRACTION_MAX_RETRIES_EXCEEDED',
          'Maximum extraction retry limit reached for this recording.',
        );
      }
      priorRetries = (latestFailed.retryCount || 0) + 1;
    }

    if (activeJobsCount >= maxConcurrentJobs) {
      throw new ApiError(
        429,
        'EXTRACTION_CONCURRENCY_LIMIT',
        'An extraction job is already in progress; try again shortly.',
      );
    }

    const jobId = `job_${randomUUID().replace(/-/g, '')}`;
    let jobDoc;
    try {
      jobDoc = await FeatureExtractionJob.create({
        jobId,
        canonicalRecordingId: canonicalId,
        featureSchemaVersion: schemaVer,
        status: 'PENDING',
        provider,
        sourceExternalId: sourceExtId,
        retryCount: priorRetries,
        requestedBy: userId || undefined,
        startedAt: new Date(),
      });
    } catch (err) {
      if (err?.code === 11000) {
        const raced = await FeatureExtractionJob.findOne({
          canonicalRecordingId: canonicalId,
          featureSchemaVersion: schemaVer,
          status: { $in: ACTIVE_OR_READY_STATUSES },
        }).lean();
        if (raced) return { deduplicated: true, job: raced };
      }
      throw err;
    }

    activeJobsCount += 1;
    try {
      await FeatureExtractionJob.updateOne(
        { jobId, status: 'PENDING' },
        {
          $set: {
            status: 'EXTRACTING_FEATURES',
            checkpoint: { stage: 'pre_extraction_verified', safeRelPath },
          },
        },
      );

      if (await checkCancelled(jobId)) {
        throw new ApiError(
          409,
          'EXTRACTION_JOB_CANCELLED',
          'Extraction job was cancelled before decoding started.',
        );
      }

      // Revalidate authorization right before Python feature extraction & publication
      const revalidated = evaluateAnalysisAuthorization({
        provider,
        datasetId: input.datasetId || provider,
        license: input.license,
        title: input.title,
        artists: input.artists || [],
        sourceUrl: input.sourceUrl || null,
        audiodownloadAllowed: input.audiodownloadAllowed ?? true,
      });
      if (!revalidated.allowed) {
        await FeatureExtractionJob.updateOne(
          { jobId },
          {
            $set: {
              status: 'RESTRICTED',
              failureReason: 'Authorization revoked prior to extraction',
              completedAt: new Date(),
            },
          },
        );
        throw new ApiError(
          403,
          'AUDIO_ANALYSIS_UNAUTHORIZED',
          'Recording authorization failed revalidation prior to extraction.',
        );
      }

      const ingestRes = await engineClient.ingestDynamicRecording(
        {
          research_track_id: input.researchTrackId,
          canonical_recording_id: canonicalId,
          recording_group_id:
            input.recordingGroupId || `grp_${canonicalId.slice(0, 16)}`,
          dataset_id: input.datasetId || provider,
          source_track_id: sourceExtId,
          title: input.title,
          artists: input.artists || [],
          album: input.album || null,
          genres: input.genres || [],
          language: input.language || null,
          audio_path: safeRelPath,
          license: input.license,
          source_url: input.sourceUrl || null,
          provider,
          provider_external_id: sourceExtId,
          mbid: input.mbid || null,
          isrc: input.isrc || null,
          is_full_track: Boolean(input.isFullTrack),
          audio_analysis_allowed: true,
          allow_replace: Boolean(retryFailed),
          auto_refresh: true,
        },
        { correlationId },
      );

      // Guard against cancellation completing in parallel while Python was extracting
      if (await checkCancelled(jobId)) {
        await engineClient
          .revokeDynamicRecording(
            {
              recording_id: input.researchTrackId,
              reason: 'job_cancelled_before_commit',
              mode: 'remove',
              auto_refresh: true,
            },
            { correlationId },
          )
          .catch(() => {});
        eligibilityService.invalidateCache();
        throw new ApiError(
          409,
          'EXTRACTION_JOB_CANCELLED',
          'Extraction job was cancelled before publication.',
        );
      }

      // Sync MongoDB provenance records atomically on Node side
      await AudioAuthorizationRecord.findOneAndUpdate(
        { provider, externalId: sourceExtId },
        {
          $set: {
            canonicalRecordingId: canonicalId,
            licenseName: input.license || null,
            licenseUrl: input.sourceUrl || null,
            attributionText: revalidated.licenseInfo?.attributionText || null,
            permissions: revalidated.perms,
            permissionBasis: revalidated.reason,
            failClosedReason: null,
            lastVerifiedAt: new Date(),
          },
        },
        { upsert: true, runValidators: true },
      );

      await MusicIntelligenceRecord.findOneAndUpdate(
        { canonicalRecordingId: canonicalId },
        {
          $set: {
            intelligenceLevel: 'LEVEL_1_FULL_ACOUSTIC',
            resolutionStatus: 'resolved_dynamic_full_acoustic',
            availableFeatureGroups: [
              'dynamics',
              'rhythm',
              'spectral_timbral',
              'harmonic',
              'temporal',
              'vybe_pca_32',
              'vybe_static_va',
              'vybe_transition_boundaries',
            ],
            missingFeatureGroups: [],
            featureSchemaVersion: schemaVer,
            modelVersion: 'static_hgb_212_v1',
            evidenceProvenance: {
              source: 'vybe_dynamic_extractor',
              catalogVersion: ingestRes.catalog_version,
              researchTrackId: ingestRes.research_track_id,
            },
            confidenceInformation: {
              reliabilityTier: ingestRes.reliability_tier || 'moderate',
              oodWarning: Boolean(ingestRes.ood_warning),
              goDeeperSupported: true,
              userLabel: 'Full musical analysis available',
            },
            lastVerifiedAt: new Date(),
          },
        },
        { upsert: true, runValidators: true },
      );

      if (ingestRes.catalog_version) {
        await CatalogVersion.findOneAndUpdate(
          { versionId: ingestRes.catalog_version },
          {
            $set: {
              partition: 'dynamic_expansion',
              recordingCount: ingestRes.dynamic_count ?? 0,
              featureSchemaVersion: schemaVer,
              checksum: ingestRes.catalog_version,
              publishedAt: new Date(),
              notes: `Baseline ${ingestRes.baseline_count ?? 2802} + ${ingestRes.dynamic_count ?? 0} dynamic tracks`,
            },
          },
          { upsert: true, runValidators: true },
        );
      }

      eligibilityService.invalidateCache();

      const updated = await FeatureExtractionJob.findOneAndUpdate(
        { jobId, status: { $ne: 'CANCELLED' } },
        {
          $set: {
            status: 'READY',
            completedAt: new Date(),
            checkpoint: {
              stage: 'published',
              catalogVersion: ingestRes.catalog_version,
              researchTrackId: ingestRes.research_track_id,
            },
          },
        },
        { new: true },
      ).lean();

      return {
        deduplicated: false,
        job: updated || jobDoc.toObject(),
        ingestion: ingestRes,
      };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EXTRACTION_JOB_CANCELLED') {
        throw err;
      }
      await FeatureExtractionJob.updateOne(
        { jobId, status: { $nin: ['CANCELLED', 'RESTRICTED', 'READY'] } },
        {
          $set: {
            status: 'FAILED',
            failureReason: String(err?.message || 'Extraction failed').slice(
              0,
              490,
            ),
            completedAt: new Date(),
          },
        },
      ).catch(() => {});
      throw err;
    } finally {
      activeJobsCount = Math.max(0, activeJobsCount - 1);
    }
  }

  function assertJobAccess(job, { userId, role } = {}) {
    if (!userId || role === 'admin') return;
    if (String(job.requestedBy || '') !== String(userId)) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'You do not have permission to access this extraction job',
      );
    }
  }

  async function getJob(jobId, actor = {}) {
    const job = await FeatureExtractionJob.findOne({ jobId }).lean();
    if (!job) {
      throw new ApiError(404, 'JOB_NOT_FOUND', 'Extraction job not found');
    }
    assertJobAccess(job, actor);
    return job;
  }

  async function cancelJob(jobId, actor = {}) {
    const job = await FeatureExtractionJob.findOne({ jobId }).lean();
    if (!job) {
      throw new ApiError(404, 'JOB_NOT_FOUND', 'Extraction job not found');
    }
    assertJobAccess(job, actor);
    if (job.status === 'READY') {
      throw new ApiError(
        409,
        'JOB_ALREADY_COMPLETED',
        'Cannot cancel an extraction job that has already published features',
      );
    }
    if (job.status === 'CANCELLED') {
      return job;
    }
    return FeatureExtractionJob.findOneAndUpdate(
      { jobId, status: { $ne: 'READY' } },
      {
        $set: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          failureReason: 'Cancelled by request',
        },
      },
      { new: true },
    ).lean();
  }

  async function recoverInterruptedJobs() {
    const res = await FeatureExtractionJob.updateMany(
      { status: { $in: NON_TERMINAL_STATUSES } },
      {
        $set: {
          status: 'FAILED',
          failureReason: 'INTERRUPTED_BY_PROCESS_RESTART',
          completedAt: new Date(),
        },
      },
    );
    return { recoveredCount: res.modifiedCount ?? 0 };
  }

  async function revokeDynamicRecording(
    recordingId,
    { reason = 'license_revoked', mode = 'revoke', correlationId } = {},
  ) {
    const res = await engineClient.revokeDynamicRecording(
      { recording_id: recordingId, reason, mode, auto_refresh: true },
      { correlationId },
    );
    eligibilityService.invalidateCache();

    await MusicIntelligenceRecord.updateMany(
      { 'evidenceProvenance.researchTrackId': recordingId },
      {
        $set: {
          intelligenceLevel: 'LEVEL_4_UNSUPPORTED',
          resolutionStatus: 'authorization_revoked',
          availableFeatureGroups: [],
          confidenceInformation: {
            goDeeperSupported: false,
            userLabel: 'Recording authorization has been revoked',
          },
          lastVerifiedAt: new Date(),
        },
      },
    ).catch(() => {});

    return res;
  }

  return {
    requestExtractionJob,
    getJob,
    cancelJob,
    recoverInterruptedJobs,
    revokeDynamicRecording,
  };
}

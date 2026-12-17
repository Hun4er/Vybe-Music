import fs from 'node:fs';
import { ApiError, missing } from '../utils/ApiError.js';

export function createRecommendationController({
  config,
  engineClient,
  eligibilityService,
  orchestrator,
}) {
  return {
    async listSupportedTracks(req, res) {
      const correlationId = req.id;
      const result = await eligibilityService.listSupportedTracks(
        req.validated.query,
        { correlationId },
      );
      res.set('Cache-Control', 'private, max-age=60');
      res.json({ success: true, data: result });
    },

    async getCoverage(req, res) {
      const correlationId = req.id;
      let engineReady = false;
      let info = null;
      let engineError = null;
      try {
        info = await engineClient.getEngineInfo({ correlationId });
        engineReady = true;
      } catch (err) {
        engineError = err?.message || 'Recommendation engine unavailable';
      }

      const cached = eligibilityService.getCachedCoverage();
      res.json({
        success: true,
        data: {
          engineReady,
          engineError,
          corpusSize: info?.corpus_size ?? cached.corpusSize,
          playableCount: info?.playable_count ?? cached.playableCount,
          restrictedCount: info?.restricted_count ?? cached.restrictedCount,
          unavailableCount: info?.unavailable_count ?? cached.unavailableCount,
          supportedModes: info?.supported_modes ?? ['stay', 'deeper'],
          supportedDirections: info?.supported_directions ?? [
            'acoustic_immersion',
            'calmer',
            'energetic',
            'uplifting',
            'reflective',
            'custom_target',
          ],
          supportedStrengths: info?.supported_strengths ?? [
            'gentle',
            'moderate',
            'strong',
          ],
          defaultPlanner: info?.default_planner ?? 'greedy',
          versions: info
            ? {
                contractVersion: info.contract_version,
                algorithmVersion: info.algorithm_version,
                featureSchemaVersion: info.feature_schema_version,
                emotionModelVersion: info.emotion_model_version,
                configurationVersion: info.configuration_version,
              }
            : null,
        },
      });
    },

    async streamAudio(req, res) {
      const productionMode = config?.NODE_ENV === 'production';
      if (productionMode && !config?.ALLOW_LOCAL_RESEARCH_AUDIO_STREAMING) {
        throw new ApiError(
          403,
          'LOCAL_RESEARCH_AUDIO_DISABLED',
          'Local research audio streaming is disabled in production.',
        );
      }

      const { recordingId } = req.validated.params;
      const entry = await eligibilityService.getEntryById(recordingId, {
        correlationId: req.id,
      });
      if (!entry) throw missing();
      if (entry.playback_eligibility !== 'playable') {
        throw new ApiError(
          403,
          'PLAYBACK_RESTRICTED',
          `Playback unavailable for "${recordingId}" (${entry.playback_eligibility}).`,
        );
      }

      const filePath = eligibilityService.resolveAuthorizedAudioFile(entry, {
        productionMode,
      });
      if (!filePath) {
        throw new ApiError(
          productionMode ? 403 : 404,
          productionMode ? 'PLAYBACK_RESTRICTED' : 'AUDIO_FILE_UNAVAILABLE',
          productionMode
            ? 'Recording is restricted to local non-commercial research playback.'
            : 'Authorized audio asset is unavailable on disk.',
        );
      }

      const stat = fs.statSync(filePath);
      const totalSize = stat.size;
      const rangeHeader = req.headers.range;

      // Explicitly scoped local research streaming headers (CORS bound to CLIENT_URL).
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Vary', 'Origin');
      if (config?.CLIENT_URL) {
        res.set('Access-Control-Allow-Origin', config.CLIENT_URL);
      }
      res.set('Accept-Ranges', 'bytes');
      res.set('Content-Type', 'audio/mpeg');
      res.set('Cache-Control', 'private, max-age=3600');

      const pipeStream = (stream) => {
        stream.on('error', () => {
          if (!res.headersSent) {
            res.status(500).end();
          } else {
            res.destroy();
          }
        });
        res.on('close', () => {
          if (!stream.destroyed) stream.destroy();
        });
        stream.pipe(res);
      };

      if (rangeHeader) {
        const rawRange = String(rangeHeader).trim();
        const match = /^bytes=(\d*)-(\d*)$/.exec(rawRange);
        if (!match || (!match[1] && !match[2])) {
          res.status(416).set('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        let start;
        let end;
        if (!match[1] && match[2]) {
          // Suffix-byte-range-spec: bytes=-<suffix-length>
          const suffixLength = Number.parseInt(match[2], 10);
          if (
            !Number.isFinite(suffixLength) ||
            suffixLength <= 0 ||
            totalSize === 0
          ) {
            res.status(416).set('Content-Range', `bytes */${totalSize}`).end();
            return;
          }
          start = Math.max(0, totalSize - suffixLength);
          end = totalSize - 1;
        } else {
          start = Number.parseInt(match[1], 10);
          end = match[2]
            ? Math.min(totalSize - 1, Number.parseInt(match[2], 10))
            : totalSize - 1;
        }

        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start > end ||
          start >= totalSize
        ) {
          res.status(416).set('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        res.status(206);
        res.set('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.set('Content-Length', String(end - start + 1));
        pipeStream(fs.createReadStream(filePath, { start, end }));
        return;
      }

      res.status(200);
      res.set('Content-Length', String(totalSize));
      pipeStream(fs.createReadStream(filePath));
    },

    async preview(req, res) {
      const result = await orchestrator.previewRecommendations(
        req.validated.body,
        { correlationId: req.id },
      );
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, data: result });
    },

    async startSession(req, res) {
      const result = await orchestrator.startSession(
        req.auth.userId,
        req.validated.body,
        { correlationId: req.id },
      );
      res.status(201).json({ success: true, data: result });
    },

    async getSession(req, res) {
      const result = await orchestrator.getSessionState(
        req.auth.userId,
        req.validated.params.id,
      );
      res.json({ success: true, data: result });
    },

    async queryRecommendations(req, res) {
      const result = await orchestrator.queryRecommendations(
        req.auth.userId,
        req.validated.params.id,
        req.validated.body,
        { correlationId: req.id },
      );
      res.json({ success: true, data: result });
    },

    async changeMode(req, res) {
      const result = await orchestrator.changeMode(
        req.auth.userId,
        req.validated.params.id,
        req.validated.body,
        { correlationId: req.id },
      );
      res.json({ success: true, data: result });
    },

    async reseed(req, res) {
      const result = await orchestrator.reseedSession(
        req.auth.userId,
        req.validated.params.id,
        req.validated.body,
        { correlationId: req.id },
      );
      res.json({ success: true, data: result });
    },

    async recordEvent(req, res) {
      const result = await orchestrator.processPlaybackEvent(
        req.auth.userId,
        req.validated.params.id,
        req.validated.body,
        { correlationId: req.id },
      );
      res.json({ success: true, data: result });
    },
  };
}

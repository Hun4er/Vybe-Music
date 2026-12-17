import { resolveProviderTrack } from '../services/track.service.js';
import { recordPlayerEvent } from '../services/listeningEvent.service.js';

export function musicController(musicService, { eligibilityService } = {}) {
  return {
    async search(req, res) {
      const { q, pageToken, maxResults } = req.validated.query;
      const result = await musicService.search({
        provider: 'youtube',
        query: q,
        pageToken,
        maxResults,
      });
      res.set('Cache-Control', 'private, max-age=60');
      res.json({ success: true, data: result });
    },

    async getTrack(req, res) {
      const { provider, externalId } = req.validated.params;
      const track = await musicService.getTrack(provider, externalId);
      res.set('Cache-Control', 'private, max-age=300');
      res.json({ success: true, data: track });
    },

    async resolveTrack(req, res) {
      const track = await resolveProviderTrack(
        musicService,
        req.validated.body,
        { eligibilityService },
      );
      res.status(200).json({ success: true, data: track });
    },

    async recordEvent(req, res) {
      const event = await recordPlayerEvent(
        req.auth.userId,
        req.validated.body,
      );
      res.status(201).json({ success: true, data: event });
    },
  };
}

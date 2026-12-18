import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { CanonicalRecording, RecordingMapping } from '../models/index.js';

const VERSION_KEYWORDS = [
  ['remix', /\bremix(?:ed)?\b/i],
  ['cover', /\bcover\b/i],
  ['live', /\blive(?:\s+(?:at|from|session|version|performance))?\b/i],
  ['unplugged', /\bunplugged\b/i],
  ['instrumental', /\binstrumental\b/i],
  ['karaoke', /\bkaraoke\b/i],
  ['lofi', /\blo[-\s]?fi\b/i],
  ['slowed', /\bslowed\b/i],
  ['reverb', /\breverb\b/i],
  ['mashup', /\bmashup\b/i],
  ['remastered', /\bremaster(?:ed)?\b/i],
  ['acoustic', /\bacoustic(?:\s+version)?\b/i],
  ['demo', /\bdemo\b/i],
  ['excerpt', /\bexcerpt\b/i],
];

const NOISE_BRACKET_RE =
  /[([](?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s|al)?)|full\s*(?:video|song|audio)|lyric(?:s|al)?\s*(?:video)?|4k|hd|uhd|hq|mv|ost|promo|video\s*song|audio\s*song)[)\]]/gi;
const NOISE_WORD_RE =
  /\b(?:official\s+(?:music\s+)?video|official\s+audio|full\s+video\s+song|lyrical\s+video|4k\s+video|full\s+hd)\b/gi;

export function extractVersionProfile(title = '', disambiguation = '') {
  const combined = `${title || ''} ${disambiguation || ''}`.trim();
  const tokens = [];
  for (const [label, regex] of VERSION_KEYWORDS) {
    if (regex.test(combined)) tokens.push(label);
  }
  let recordingType = 'studio';
  if (tokens.includes('remix') || tokens.includes('mashup')) {
    recordingType = 'remix';
  } else if (tokens.includes('cover')) {
    recordingType = 'cover';
  } else if (tokens.includes('live') || tokens.includes('unplugged')) {
    recordingType = 'live';
  } else if (tokens.includes('instrumental') || tokens.includes('karaoke')) {
    recordingType = 'instrumental';
  } else if (tokens.includes('remastered')) {
    recordingType = 'remastered';
  } else if (tokens.includes('excerpt')) {
    recordingType = 'excerpt';
  } else if (tokens.includes('lofi') || tokens.includes('slowed')) {
    recordingType = 'remix';
  }

  return {
    tokens: [...new Set(tokens)].sort(),
    recordingType,
    isDerivativeOrAlternate: tokens.filter((t) => t !== 'excerpt').length > 0,
  };
}

export function cleanProviderTitle(rawTitle = '') {
  let s = String(rawTitle || '').trim();
  if (!s) return '';
  // Strip trailing label/movie attribution after pipe separators ("Song | Film | T-Series")
  const pipeIdx = s.indexOf('|');
  if (pipeIdx > 0) {
    s = s.slice(0, pipeIdx);
  }
  s = s.replace(NOISE_BRACKET_RE, ' ');
  s = s.replace(NOISE_WORD_RE, ' ');
  // Remove empty parentheses or brackets left after stripping promotional words
  s = s.replace(/\(\s*\)|\[\s*\]/g, ' ');
  s = s
    .replace(/\s+/g, ' ')
    .replace(/[-–—:]\s*$/, '')
    .trim();
  return s;
}

function normalizeText(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value = '') {
  const norm = normalizeText(value);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

function translitCollapse(value = '') {
  return normalizeText(value)
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/ii+/g, 'i')
    .replace(/uu+/g, 'u');
}

function tokenOverlapScore(a, b) {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const tok of ta) {
    if (tb.has(tok)) shared += 1;
  }
  const exact = (2 * shared) / (ta.size + tb.size);
  if (exact >= 0.85) return exact;
  const ca = new Set(tokenize(translitCollapse(a)));
  const cb = new Set(tokenize(translitCollapse(b)));
  if (!ca.size || !cb.size) return exact;
  let cShared = 0;
  for (const tok of ca) {
    if (cb.has(tok)) cShared += 1;
  }
  const folded = (2 * cShared) / (ca.size + cb.size);
  return Math.max(exact, folded * 0.96);
}

function areSameMasterDuplicates(top, runnerUp) {
  if (!top?.cand || !runnerUp?.cand) return false;
  // Require release or ISRC provenance before treating duplicate MBIDs as same master
  const hasProv = (c) =>
    Boolean(
      c.releaseTitle ||
      c.releaseYear ||
      (Array.isArray(c.releaseIds) && c.releaseIds.length > 0) ||
      (Array.isArray(c.isrcs) && c.isrcs.length > 0),
    );
  if (!hasProv(top.cand) && !hasProv(runnerUp.cand)) return false;
  if (top.mbProf?.recordingType !== runnerUp.mbProf?.recordingType) {
    return false;
  }
  const t1 = translitCollapse(top.cand.title);
  const t2 = translitCollapse(runnerUp.cand.title);
  if (!t1 || t1 !== t2) return false;

  const d1 = top.cand.durationSeconds;
  const d2 = runnerUp.cand.durationSeconds;
  if (d1 && d2 && Math.abs(d1 - d2) > 5) return false;

  const a1 = new Set(
    (top.cand.artists || []).map((a) => normalizeText(a)).filter(Boolean),
  );
  const a2 = new Set(
    (runnerUp.cand.artists || []).map((a) => normalizeText(a)).filter(Boolean),
  );
  if (!a1.size || !a2.size) return false;
  for (const x of a1) {
    if (a2.has(x)) return true;
  }
  return false;
}

function pickCanonicalMaster(cluster = []) {
  return [...cluster].sort((a, b) => {
    const isrcA = (a.cand.isrcs?.length || 0) > 0 ? 1 : 0;
    const isrcB = (b.cand.isrcs?.length || 0) > 0 ? 1 : 0;
    if (isrcB !== isrcA) return isrcB - isrcA;
    const yA = a.cand.releaseYear || 9999;
    const yB = b.cand.releaseYear || 9999;
    if (yA !== yB) return yA - yB;
    if (b.composite !== a.composite) return b.composite - a.composite;
    return String(a.cand.mbid || '').localeCompare(String(b.cand.mbid || ''));
  })[0];
}

function versionsCompatible(profA, profB) {
  if (profA.recordingType !== profB.recordingType) return false;
  const sigA = profA.tokens.filter((t) => t !== 'excerpt');
  const sigB = profB.tokens.filter((t) => t !== 'excerpt');
  if (sigA.length === 0 && sigB.length === 0) return true;
  if (sigA.length === 0 || sigB.length === 0) return false;
  return sigA.some((t) => sigB.includes(t));
}

function splitArtistTitleGuess(cleanedTitle, artists = []) {
  if (Array.isArray(artists) && artists.length > 0 && artists[0]) {
    // Remove leading/trailing explicit artist mentions if present in YouTube title
    const artistLower = artists[0].toLowerCase();
    const parts = cleanedTitle.split(/\s[-–—]\s/);
    if (parts.length === 2) {
      if (parts[0].toLowerCase().includes(artistLower)) {
        return { title: parts[1].trim(), artist: artists[0] };
      }
      if (parts[1].toLowerCase().includes(artistLower)) {
        return { title: parts[0].trim(), artist: artists[0] };
      }
      // Common Bollywood format: "Tum Hi Ho - Arijit Singh" vs channel="T-Series"
      return { title: parts[0].trim(), artist: parts[1].trim() };
    }
    return { title: cleanedTitle, artist: artists[0] };
  }
  const parts = cleanedTitle.split(/\s[-–—]\s/);
  if (parts.length === 2) {
    return { title: parts[0].trim(), artist: parts[1].trim() };
  }
  return { title: cleanedTitle, artist: '' };
}

function buildCanonicalId(trackLike, mbid = null, isrc = null) {
  if (trackLike?.sourceProvider === 'research-audio') {
    const rid = trackLike.researchRecordingId || trackLike.externalId;
    if (rid) return rid;
  }
  if (mbid) return `mb:${mbid.toLowerCase()}`;
  if (isrc) return `isrc:${isrc.toUpperCase()}`;
  const provider = String(trackLike?.sourceProvider || 'unknown').toLowerCase();
  const ext = String(trackLike?.externalId || trackLike?.title || 'unknown');
  const digest = createHash('sha256')
    .update(`${provider}:${ext}`)
    .digest('hex')
    .slice(0, 16);
  return `vybe:unverified:${provider}:${digest}`;
}

/**
 * Evidence-based canonical recording identity resolver.
 * Never merges covers, remixes, live versions, or instrumentals into studio recordings.
 * Distinguishes VERIFIED, PROBABLE, AMBIGUOUS, UNVERIFIED, and REJECTED states.
 */
export function createCanonicalIdentityService({
  eligibilityService,
  musicbrainzAdapter,
} = {}) {
  async function persistResolution({
    canonicalId,
    title,
    artists,
    durationSeconds,
    releaseTitle,
    releaseYear,
    recordingType,
    isExcerpt,
    versionTokens,
    identifiers,
    verificationStatus,
    mappingMethod,
    confidence,
    evidenceSummary,
    sourceProvider,
    sourceExternalId,
    researchRecordingId = null,
    recordingGroupId = null,
  }) {
    const normalizedTitle = normalizeText(title) || canonicalId.toLowerCase();
    const now = new Date();
    if (mongoose.connection.readyState !== 1) return;
    try {
      await CanonicalRecording.findOneAndUpdate(
        { canonicalId },
        {
          $set: {
            title: String(title || canonicalId).slice(0, 300),
            normalizedTitle: normalizedTitle.slice(0, 300),
            artists: (artists || []).slice(0, 20),
            ...(Number.isFinite(durationSeconds)
              ? { durationSeconds: Math.max(0, Math.round(durationSeconds)) }
              : {}),
            ...(releaseTitle
              ? { releaseTitle: releaseTitle.slice(0, 300) }
              : {}),
            ...(releaseYear ? { releaseYear } : {}),
            recordingType,
            isExcerpt: Boolean(isExcerpt),
            versionTokens: (versionTokens || []).slice(0, 20),
            identifiers: {
              ...(identifiers?.mbid ? { mbid: identifiers.mbid } : {}),
              ...(identifiers?.isrc ? { isrc: identifiers.isrc } : {}),
              ...(identifiers?.researchRecordingId
                ? { researchRecordingId: identifiers.researchRecordingId }
                : {}),
              ...(identifiers?.jamendoTrackId
                ? { jamendoTrackId: identifiers.jamendoTrackId }
                : {}),
              ...(Array.isArray(identifiers?.youtubeVideoIds)
                ? { youtubeVideoIds: identifiers.youtubeVideoIds.slice(0, 20) }
                : {}),
            },
            verificationStatus,
            mappingMethod,
            confidence,
            evidenceSummary: String(evidenceSummary || '').slice(0, 500),
            verifiedAt: now,
          },
        },
        { upsert: true, runValidators: true },
      );

      if (sourceProvider && sourceExternalId) {
        const statusMap = {
          VERIFIED: 'verified',
          PROBABLE: 'probable',
          AMBIGUOUS: 'ambiguous',
          UNVERIFIED: 'unverified',
          REJECTED: 'rejected',
        };
        await RecordingMapping.findOneAndUpdate(
          { provider: sourceProvider, externalId: String(sourceExternalId) },
          {
            $set: {
              canonicalRecordingId: canonicalId,
              ...(researchRecordingId ? { researchRecordingId } : {}),
              ...(recordingGroupId ? { recordingGroupId } : {}),
              ...(identifiers?.mbid ? { mbid: identifiers.mbid } : {}),
              ...(identifiers?.isrc ? { isrc: identifiers.isrc } : {}),
              versionType: recordingType,
              mappingStatus: statusMap[verificationStatus] || 'unverified',
              mappingMethod,
              mappingSource: mappingMethod,
              confidence,
              evidence: { summary: evidenceSummary, identifiers },
              verifiedBy: 'vybe-canonical-identity-resolver',
              verifiedAt: now,
            },
          },
          { upsert: true, runValidators: true },
        );
      }
    } catch {
      /* Preserve non-fatal resolution continuity when running without active DB */
    }
  }

  async function resolveCanonicalIdentity(
    trackLike,
    { allowExternalLookup = true, correlationId } = {},
  ) {
    if (!trackLike || typeof trackLike !== 'object') {
      return {
        canonicalRecordingId: null,
        verificationStatus: 'UNVERIFIED',
        mappingMethod: 'missing_input',
        confidence: 0,
        versionProfile: extractVersionProfile('', ''),
        identifiers: {},
        evidenceSummary: 'No track metadata supplied.',
      };
    }

    const provider = String(
      trackLike.sourceProvider || trackLike.provider || 'unknown',
    ).trim();
    const externalId = trackLike.externalId
      ? String(trackLike.externalId)
      : null;
    const rawTitle = String(trackLike.title || externalId || '').trim();
    const cleanedTitle = cleanProviderTitle(rawTitle);
    const artists = Array.isArray(trackLike.artists)
      ? trackLike.artists.filter(Boolean)
      : trackLike.artist
        ? [String(trackLike.artist)]
        : trackLike.channelTitle
          ? [String(trackLike.channelTitle)]
          : [];
    const inputProfile = extractVersionProfile(
      rawTitle,
      trackLike.disambiguation,
    );
    const inputDuration = Number.isFinite(Number(trackLike.durationSeconds))
      ? Number(trackLike.durationSeconds)
      : null;

    // 1. Existing research-audio recording ID
    if (provider === 'research-audio' || trackLike.researchRecordingId) {
      const rid = trackLike.researchRecordingId || externalId;
      const entry = eligibilityService
        ? await eligibilityService.getEntryById(rid, { correlationId })
        : null;
      if (entry) {
        const canonicalId = entry.research_track_id;
        const isExcerpt = entry.boundary_status !== 'authentic_full_track';
        const prof = extractVersionProfile(entry.title, '');
        const recordingType = isExcerpt ? 'excerpt' : prof.recordingType;
        const result = {
          canonicalRecordingId: canonicalId,
          verificationStatus: 'VERIFIED',
          mappingMethod: 'research_corpus_id',
          confidence: 1.0,
          title: entry.title,
          artists: entry.artists || artists,
          durationSeconds: entry.duration_seconds ?? inputDuration,
          recordingType,
          isExcerpt,
          versionProfile: { ...prof, recordingType },
          identifiers: {
            researchRecordingId: entry.research_track_id,
            recordingGroupId: entry.recording_group_id,
          },
          evidenceSummary: `Exact match in VYBE indexed research corpus (${entry.dataset_id}).`,
        };
        await persistResolution({
          canonicalId,
          title: result.title,
          artists: result.artists,
          durationSeconds: result.durationSeconds,
          recordingType,
          isExcerpt,
          versionTokens: result.versionProfile.tokens,
          identifiers: result.identifiers,
          verificationStatus: 'VERIFIED',
          mappingMethod: result.mappingMethod,
          confidence: 1.0,
          evidenceSummary: result.evidenceSummary,
          sourceProvider: provider,
          sourceExternalId: externalId || rid,
          researchRecordingId: entry.research_track_id,
          recordingGroupId: entry.recording_group_id,
        });
        return result;
      }
    }

    // 2. Check existing persisted RecordingMapping table (verified/rejected reuse)
    if (provider && externalId && mongoose.connection.readyState === 1) {
      try {
        const existing = await RecordingMapping.findOne({
          provider,
          externalId,
        }).lean();
        if (existing) {
          if (existing.mappingStatus === 'rejected') {
            return {
              canonicalRecordingId: existing.canonicalRecordingId || null,
              verificationStatus: 'REJECTED',
              mappingMethod: existing.mappingMethod || 'persisted_rejection',
              confidence: 0,
              title: rawTitle,
              artists,
              durationSeconds: inputDuration,
              recordingType: inputProfile.recordingType,
              isExcerpt: false,
              versionProfile: inputProfile,
              identifiers: {
                ...(existing.mbid ? { mbid: existing.mbid } : {}),
                ...(existing.isrc ? { isrc: existing.isrc } : {}),
              },
              evidenceSummary: existing.notes || 'Previously marked REJECTED.',
            };
          }
          if (
            existing.mappingStatus === 'verified' &&
            (existing.researchRecordingId || existing.canonicalRecordingId)
          ) {
            return {
              canonicalRecordingId:
                existing.canonicalRecordingId || existing.researchRecordingId,
              verificationStatus: 'VERIFIED',
              mappingMethod: existing.mappingMethod || 'persisted_mapping',
              confidence: existing.confidence ?? 0.98,
              title: rawTitle,
              artists,
              durationSeconds: inputDuration,
              recordingType: existing.versionType || inputProfile.recordingType,
              isExcerpt: existing.versionType === 'excerpt',
              versionProfile: inputProfile,
              identifiers: {
                ...(existing.mbid ? { mbid: existing.mbid } : {}),
                ...(existing.isrc ? { isrc: existing.isrc } : {}),
                ...(existing.researchRecordingId
                  ? { researchRecordingId: existing.researchRecordingId }
                  : {}),
                ...(existing.recordingGroupId
                  ? { recordingGroupId: existing.recordingGroupId }
                  : {}),
              },
              evidenceSummary:
                existing.evidence?.summary ||
                `Verified persisted mapping for ${provider}:${externalId}.`,
            };
          }
        }
      } catch {
        /* Ignore DB read issues when running in memory-only unit harness */
      }
    }

    // 3. Direct MBID lookup if already known
    if (trackLike.mbid && allowExternalLookup && musicbrainzAdapter) {
      const mbRec = await musicbrainzAdapter
        .lookupByMbid(trackLike.mbid)
        .catch(() => null);
      if (mbRec) {
        const mbProf = extractVersionProfile(mbRec.title, mbRec.disambiguation);
        if (!versionsCompatible(inputProfile, mbProf)) {
          return {
            canonicalRecordingId: null,
            verificationStatus: 'REJECTED',
            mappingMethod: 'version_mismatch_mbid',
            confidence: 0,
            title: rawTitle,
            artists,
            durationSeconds: inputDuration,
            recordingType: inputProfile.recordingType,
            isExcerpt: false,
            versionProfile: inputProfile,
            identifiers: { mbid: mbRec.mbid },
            evidenceSummary: `Version mismatch between input (${inputProfile.recordingType}) and MusicBrainz (${mbProf.recordingType}).`,
          };
        }
        const canonicalId = buildCanonicalId(
          trackLike,
          mbRec.mbid,
          mbRec.isrcs?.[0],
        );
        const result = {
          canonicalRecordingId: canonicalId,
          verificationStatus: 'VERIFIED',
          mappingMethod: 'mbid_exact',
          confidence: 0.99,
          title: mbRec.title,
          artists: mbRec.artists.length ? mbRec.artists : artists,
          durationSeconds: mbRec.durationSeconds ?? inputDuration,
          recordingType: mbProf.recordingType,
          isExcerpt: mbProf.recordingType === 'excerpt',
          versionProfile: mbProf,
          identifiers: {
            mbid: mbRec.mbid,
            ...(mbRec.isrcs?.[0] ? { isrc: mbRec.isrcs[0] } : {}),
            ...(provider === 'youtube' && externalId
              ? { youtubeVideoIds: [externalId] }
              : {}),
            ...(provider === 'jamendo' && externalId
              ? { jamendoTrackId: externalId }
              : {}),
          },
          evidenceSummary: `Exact MusicBrainz MBID lookup (${mbRec.mbid}).`,
        };
        await persistResolution({
          canonicalId,
          title: result.title,
          artists: result.artists,
          durationSeconds: result.durationSeconds,
          releaseTitle: mbRec.releaseTitle,
          releaseYear: mbRec.releaseYear,
          recordingType: result.recordingType,
          isExcerpt: result.isExcerpt,
          versionTokens: mbProf.tokens,
          identifiers: result.identifiers,
          verificationStatus: 'VERIFIED',
          mappingMethod: 'mbid_exact',
          confidence: 0.99,
          evidenceSummary: result.evidenceSummary,
          sourceProvider: provider,
          sourceExternalId: externalId,
        });
        return result;
      }
    }

    // 4. ISRC lookup via MusicBrainz
    if (trackLike.isrc && allowExternalLookup && musicbrainzAdapter) {
      const isrcMatches = await musicbrainzAdapter
        .lookupByIsrc(trackLike.isrc)
        .catch(() => []);
      const compat = isrcMatches.filter((cand) =>
        versionsCompatible(
          inputProfile,
          extractVersionProfile(cand.title, cand.disambiguation),
        ),
      );
      if (isrcMatches.length > 0 && compat.length === 0) {
        return {
          canonicalRecordingId: null,
          verificationStatus: 'REJECTED',
          mappingMethod: 'isrc_version_conflict',
          confidence: 0,
          title: rawTitle,
          artists,
          durationSeconds: inputDuration,
          recordingType: inputProfile.recordingType,
          isExcerpt: false,
          versionProfile: inputProfile,
          identifiers: { isrc: trackLike.isrc },
          evidenceSummary: `ISRC ${trackLike.isrc} conflicts with version type (${inputProfile.recordingType}).`,
        };
      }
      if (compat.length === 1) {
        const chosen = compat[0];
        const mbProf = extractVersionProfile(
          chosen.title,
          chosen.disambiguation,
        );
        const canonicalId = buildCanonicalId(
          trackLike,
          chosen.mbid,
          trackLike.isrc,
        );
        const result = {
          canonicalRecordingId: canonicalId,
          verificationStatus: 'VERIFIED',
          mappingMethod: 'isrc_exact',
          confidence: 0.98,
          title: chosen.title,
          artists: chosen.artists.length ? chosen.artists : artists,
          durationSeconds: chosen.durationSeconds ?? inputDuration,
          recordingType: mbProf.recordingType,
          isExcerpt: false,
          versionProfile: mbProf,
          identifiers: {
            mbid: chosen.mbid,
            isrc: String(trackLike.isrc).toUpperCase(),
            ...(provider === 'youtube' && externalId
              ? { youtubeVideoIds: [externalId] }
              : {}),
          },
          evidenceSummary: `Verified ISRC ${trackLike.isrc} -> MusicBrainz MBID ${chosen.mbid}.`,
        };
        await persistResolution({
          canonicalId,
          title: result.title,
          artists: result.artists,
          durationSeconds: result.durationSeconds,
          releaseTitle: chosen.releaseTitle,
          releaseYear: chosen.releaseYear,
          recordingType: result.recordingType,
          isExcerpt: false,
          versionTokens: mbProf.tokens,
          identifiers: result.identifiers,
          verificationStatus: 'VERIFIED',
          mappingMethod: 'isrc_exact',
          confidence: 0.98,
          evidenceSummary: result.evidenceSummary,
          sourceProvider: provider,
          sourceExternalId: externalId,
        });
        return result;
      }
      if (compat.length > 1) {
        return {
          canonicalRecordingId: buildCanonicalId(
            trackLike,
            null,
            trackLike.isrc,
          ),
          verificationStatus: 'AMBIGUOUS',
          mappingMethod: 'isrc_multiple_recordings',
          confidence: 0.5,
          title: rawTitle,
          artists,
          durationSeconds: inputDuration,
          recordingType: inputProfile.recordingType,
          isExcerpt: false,
          versionProfile: inputProfile,
          identifiers: { isrc: String(trackLike.isrc).toUpperCase() },
          evidenceSummary: `Multiple (${compat.length}) MusicBrainz recordings share ISRC ${trackLike.isrc}.`,
        };
      }
    }

    // 5. Strict evidence-based MusicBrainz title + artist + duration + version matching
    if (allowExternalLookup && musicbrainzAdapter && cleanedTitle) {
      const guess = splitArtistTitleGuess(cleanedTitle, artists);
      const searchTitle = guess.title || cleanedTitle;
      const searchArtist = guess.artist || '';
      let rawCandidates = await musicbrainzAdapter
        .searchRecordings({
          title: searchTitle,
          artist: searchArtist,
          limit: 8,
        })
        .catch(() => []);

      if (rawCandidates.length === 0 && searchArtist) {
        // Handle YouTube titles like "Song - Movie Name | Actual Singer" cleanly
        rawCandidates = await musicbrainzAdapter
          .searchRecordings({
            title: searchTitle,
            artist: '',
            limit: 10,
          })
          .catch(() => []);
      }

      if (rawCandidates.length > 0) {
        const compatibleCandidates = [];
        let sawVersionConflict = false;
        const rawPipeSegments = String(rawTitle || '')
          .split('|')
          .slice(1)
          .join(' ')
          .trim();

        for (const cand of rawCandidates) {
          const mbProf = extractVersionProfile(cand.title, cand.disambiguation);
          if (!versionsCompatible(inputProfile, mbProf)) {
            sawVersionConflict = true;
            continue;
          }
          const titleScore = tokenOverlapScore(searchTitle, cand.title);
          const artistPool = [searchArtist, artists.join(' '), rawPipeSegments]
            .filter(Boolean)
            .join(' ');
          const candArtistStr = (cand.artists || []).join(' ');
          let artistScore = artistPool
            ? tokenOverlapScore(artistPool, candArtistStr)
            : 0.5;
          if (artistPool && artistScore < 0.8) {
            const hay = `${artistPool} ${rawTitle}`.toLowerCase();
            const candArtistToks = tokenize(candArtistStr);
            if (
              candArtistToks.length > 0 &&
              candArtistToks.every((t) => hay.includes(t))
            ) {
              artistScore = Math.max(artistScore, 0.9);
            }
          }
          let durationDelta = null;
          let durationScore = 0.5;
          if (
            inputDuration &&
            cand.durationSeconds &&
            inputDuration > 0 &&
            cand.durationSeconds > 0
          ) {
            durationDelta = Math.abs(inputDuration - cand.durationSeconds);
            durationScore =
              durationDelta <= 8 ? 1 : durationDelta <= 20 ? 0.4 : 0;
          }
          const composite =
            0.5 * titleScore + 0.3 * artistScore + 0.2 * durationScore;
          compatibleCandidates.push({
            cand,
            mbProf,
            titleScore,
            artistScore,
            durationDelta,
            composite,
          });
        }

        if (compatibleCandidates.length === 0 && sawVersionConflict) {
          const canonicalId = buildCanonicalId(trackLike);
          await persistResolution({
            canonicalId,
            title: rawTitle,
            artists,
            durationSeconds: inputDuration,
            recordingType: inputProfile.recordingType,
            isExcerpt: false,
            versionTokens: inputProfile.tokens,
            identifiers: {},
            verificationStatus: 'REJECTED',
            mappingMethod: 'version_conflict_rejected',
            confidence: 0,
            evidenceSummary: `Candidate version type conflicted with input "${inputProfile.recordingType}".`,
            sourceProvider: provider,
            sourceExternalId: externalId,
          });
          return {
            canonicalRecordingId: canonicalId,
            verificationStatus: 'REJECTED',
            mappingMethod: 'version_conflict_rejected',
            confidence: 0,
            title: rawTitle,
            artists,
            durationSeconds: inputDuration,
            recordingType: inputProfile.recordingType,
            isExcerpt: false,
            versionProfile: inputProfile,
            identifiers: {},
            evidenceSummary: `Rejected matching ${inputProfile.recordingType} against conflicting studio/alternate recording.`,
          };
        }

        compatibleCandidates.sort((a, b) => b.composite - a.composite);
        let top = compatibleCandidates[0];
        const runnerUp = compatibleCandidates[1];

        if (top && top.titleScore >= 0.85) {
          const closeRunnerUp =
            runnerUp &&
            runnerUp.cand.mbid !== top.cand.mbid &&
            runnerUp.titleScore >= 0.85 &&
            top.composite - runnerUp.composite < 0.08 &&
            (top.durationDelta === null ||
              runnerUp.durationDelta === null ||
              Math.abs(top.durationDelta - runnerUp.durationDelta) <= 5);

          if (closeRunnerUp) {
            const cluster = compatibleCandidates.filter(
              (c) =>
                c.cand.mbid === top.cand.mbid ||
                areSameMasterDuplicates(top, c),
            );
            const nonDuplicates = compatibleCandidates.filter(
              (c) =>
                c.cand.mbid !== top.cand.mbid &&
                !areSameMasterDuplicates(top, c) &&
                c.titleScore >= 0.85 &&
                top.composite - c.composite < 0.08 &&
                (top.durationDelta === null ||
                  c.durationDelta === null ||
                  Math.abs(top.durationDelta - c.durationDelta) <= 5),
            );

            if (nonDuplicates.length === 0 && cluster.length > 0) {
              top = pickCanonicalMaster(cluster);
            } else {
              return {
                canonicalRecordingId: buildCanonicalId(trackLike),
                verificationStatus: 'AMBIGUOUS',
                mappingMethod: 'musicbrainz_ambiguous_candidates',
                confidence: Number(top.composite.toFixed(3)),
                title: rawTitle,
                artists,
                durationSeconds: inputDuration,
                recordingType: inputProfile.recordingType,
                isExcerpt: false,
                versionProfile: inputProfile,
                identifiers: {},
                evidenceSummary: `Multiple close MusicBrainz matches found for "${searchTitle}"; refusing silent merge.`,
              };
            }
          }

          const durationVerified =
            top.durationDelta !== null && top.durationDelta <= 8;
          const status =
            durationVerified || (top.titleScore === 1 && top.artistScore >= 0.8)
              ? 'VERIFIED'
              : 'PROBABLE';
          const canonicalId = buildCanonicalId(
            trackLike,
            status === 'VERIFIED' ? top.cand.mbid : null,
            top.cand.isrcs?.[0],
          );
          const result = {
            canonicalRecordingId: canonicalId,
            verificationStatus: status,
            mappingMethod: 'musicbrainz_metadata_duration_match',
            confidence: Number(top.composite.toFixed(3)),
            title: top.cand.title,
            artists: top.cand.artists.length ? top.cand.artists : artists,
            durationSeconds: top.cand.durationSeconds ?? inputDuration,
            recordingType: top.mbProf.recordingType,
            isExcerpt: false,
            versionProfile: top.mbProf,
            identifiers: {
              mbid: top.cand.mbid,
              ...(top.cand.isrcs?.[0] ? { isrc: top.cand.isrcs[0] } : {}),
              ...(provider === 'youtube' && externalId
                ? { youtubeVideoIds: [externalId] }
                : {}),
            },
            evidenceSummary: `MusicBrainz ${status} match (${top.cand.mbid}, title=${top.titleScore.toFixed(2)}, artist=${top.artistScore.toFixed(2)}, durDelta=${top.durationDelta ?? 'n/a'}s).`,
          };
          await persistResolution({
            canonicalId,
            title: result.title,
            artists: result.artists,
            durationSeconds: result.durationSeconds,
            releaseTitle: top.cand.releaseTitle,
            releaseYear: top.cand.releaseYear,
            recordingType: result.recordingType,
            isExcerpt: false,
            versionTokens: top.mbProf.tokens,
            identifiers: result.identifiers,
            verificationStatus: status,
            mappingMethod: result.mappingMethod,
            confidence: result.confidence,
            evidenceSummary: result.evidenceSummary,
            sourceProvider: provider,
            sourceExternalId: externalId,
          });
          return result;
        }
      }
    }

    const fallbackId = buildCanonicalId(trackLike);
    await persistResolution({
      canonicalId: fallbackId,
      title: rawTitle || fallbackId,
      artists,
      durationSeconds: inputDuration,
      recordingType: inputProfile.recordingType,
      isExcerpt: false,
      versionTokens: inputProfile.tokens,
      identifiers: {
        ...(provider === 'youtube' && externalId
          ? { youtubeVideoIds: [externalId] }
          : {}),
        ...(provider === 'jamendo' && externalId
          ? { jamendoTrackId: externalId }
          : {}),
      },
      verificationStatus: 'UNVERIFIED',
      mappingMethod: 'no_verified_match',
      confidence: 0,
      evidenceSummary: `No verified MusicBrainz/corpus recording match for "${cleanedTitle}".`,
      sourceProvider: provider,
      sourceExternalId: externalId,
    });
    return {
      canonicalRecordingId: fallbackId,
      verificationStatus: 'UNVERIFIED',
      mappingMethod: 'no_verified_match',
      confidence: 0,
      title: rawTitle || fallbackId,
      artists,
      durationSeconds: inputDuration,
      recordingType: inputProfile.recordingType,
      isExcerpt: false,
      versionProfile: inputProfile,
      identifiers: {},
      evidenceSummary: `No verified MusicBrainz or research corpus match found for "${cleanedTitle}".`,
    };
  }

  return {
    resolveCanonicalIdentity,
    extractVersionProfile,
    cleanProviderTitle,
  };
}

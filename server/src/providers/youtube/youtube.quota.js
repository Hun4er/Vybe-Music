/**
 * Tracks estimated daily YouTube Data API v3 quota usage in UTC-day buckets
 * and manages temporary cooldowns after quota exhaustion errors.
 */
export function createQuotaTracker({
  dailyLimit = 10_000,
  searchCost = 100,
  videoListCost = 1,
  cooldownMs = 5 * 60_000,
  now = () => Date.now(),
} = {}) {
  const costs = { search: searchCost, videos: videoListCost };
  let currentDay = new Date(now()).toISOString().slice(0, 10);
  let estimatedUnits = 0;
  let searchCalls = 0;
  let videoCalls = 0;
  let exhaustedUntil = 0;

  function rollDayIfNeeded() {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== currentDay) {
      currentDay = today;
      estimatedUnits = 0;
      searchCalls = 0;
      videoCalls = 0;
      exhaustedUntil = 0;
    }
  }

  function record(operation) {
    rollDayIfNeeded();
    const cost = costs[operation] ?? 0;
    estimatedUnits += cost;
    if (operation === 'search') searchCalls += 1;
    if (operation === 'videos') videoCalls += 1;
    return cost;
  }

  function markExhausted(durationMs = cooldownMs) {
    rollDayIfNeeded();
    exhaustedUntil = Math.max(exhaustedUntil, now() + durationMs);
  }

  function isExhausted() {
    rollDayIfNeeded();
    return exhaustedUntil > now() || estimatedUnits >= dailyLimit;
  }

  function getSnapshot() {
    rollDayIfNeeded();
    return {
      dayUtc: currentDay,
      dailyLimit,
      estimatedUnits,
      remainingEstimatedUnits: Math.max(0, dailyLimit - estimatedUnits),
      searchCalls,
      videoCalls,
      exhausted: isExhausted(),
      cooldownActive: exhaustedUntil > now(),
    };
  }

  return { record, markExhausted, isExhausted, getSnapshot };
}

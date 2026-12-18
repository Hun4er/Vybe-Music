import { validateProviderAdapter } from '../providers/providerContract.js';

/**
 * Central registry exposing capability-checked music discovery, identity,
 * intelligence, and playback provider adapters without leaking credentials.
 */
export function createProviderRegistryService(adapters = []) {
  const byId = new Map();

  function register(adapter) {
    validateProviderAdapter(adapter);
    byId.set(adapter.providerId, adapter);
    return adapter;
  }

  for (const adapter of adapters) {
    if (adapter) register(adapter);
  }

  return {
    register,
    getProvider: (providerId) => byId.get(providerId) || null,
    listProviders: () => [...byId.keys()],
    getProviderCapabilities: () =>
      [...byId.values()].map((adapter) => ({
        ...adapter.getProviderCapabilities(),
        restrictions: adapter.getUsageRestrictions(),
      })),
    getUsageRestrictions: (providerId) =>
      byId.get(providerId)?.getUsageRestrictions() || null,
  };
}

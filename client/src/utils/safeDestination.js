export function safeDestination(value, fallback = '/library') {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\s]/.test(value) ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  )
    return fallback;
  try {
    const url = new URL(value, 'https://vybe.invalid');
    if (
      url.origin !== 'https://vybe.invalid' ||
      /^\/(login|register)(\/|$)/.test(url.pathname)
    )
      return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

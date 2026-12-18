import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
export const requireAuth = (service) => async (req, _res, next) => {
  try {
    const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '');
    if (!match)
      throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
    req.auth = await service.authenticate(match[1]);
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAdmin = (req, _res, next) => {
  if (req.auth?.role === 'admin') return next();
  return next(
    new ApiError(
      403,
      'ADMIN_REQUIRED',
      'Administrator privileges are required for this operation',
    ),
  );
};
export function cookieSecurity(config) {
  const secure = config.NODE_ENV === 'production';
  const refreshName = secure ? '__Secure-vybe_refresh' : 'vybe_refresh';
  const csrfName = secure ? '__Host-vybe_csrf' : 'vybe_csrf';
  const refreshOptions = {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/v1/auth',
  };
  const csrfOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  const sign = (nonce) =>
    createHmac('sha256', config.JWT_ACCESS_SECRET)
      .update('csrf:' + nonce)
      .digest('hex');
  return {
    readRefresh: (req) => req.cookies?.[refreshName],
    setRefresh: (res, token, expires) =>
      res.cookie(refreshName, token, { ...refreshOptions, expires }),
    clearRefresh: (res) => res.clearCookie(refreshName, refreshOptions),
    csrfToken(req, res) {
      if (req.headers.origin && req.headers.origin !== config.CLIENT_URL)
        throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Origin not allowed');
      const nonce = randomBytes(32).toString('hex');
      const token = nonce + '.' + sign(nonce);
      res.cookie(csrfName, token, csrfOptions);
      res.json({
        success: true,
        data: {
          csrfToken: token,
          hasRefreshCookie: Boolean(req.cookies?.[refreshName]),
        },
      });
    },
    csrf(req, _res, next) {
      const token = req.headers['x-csrf-token'];
      const cookie = req.cookies?.[csrfName];
      if (
        req.headers.origin !== config.CLIENT_URL ||
        typeof token !== 'string' ||
        token.length !== 129 ||
        token !== cookie
      )
        return next(
          new ApiError(403, 'CSRF_FAILED', 'Refresh the page and try again'),
        );
      const [nonce, signature] = token.split('.');
      const expected = Buffer.from(sign(nonce));
      const received = Buffer.from(signature ?? '');
      if (
        received.length !== expected.length ||
        !timingSafeEqual(received, expected)
      )
        return next(
          new ApiError(403, 'CSRF_FAILED', 'Refresh the page and try again'),
        );
      next();
    },
  };
}

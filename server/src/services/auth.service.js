import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { User, RefreshSession } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';

const denied = () =>
  new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
const hash = (value) => createHash('sha256').update(value).digest('hex');
export const hashPassword = (value) =>
  argon2.hash(value, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
export const publicUser = (user) => ({
  id: user._id.toString(),
  displayName: user.displayName,
  email: user.email,
  role: user.role,
  preferences: user.preferences,
  createdAt: user.createdAt,
});

export function authService(config) {
  const mac = (value) =>
    createHmac('sha256', config.JWT_ACCESS_SECRET)
      .update('refresh:' + value)
      .digest('base64url');
  const makeRefresh = (family) => {
    const value = family + '.' + randomBytes(32).toString('base64url');
    return value + '.' + mac(value);
  };
  function familyFrom(token) {
    if (typeof token !== 'string' || token.length > 200) throw denied();
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every((p) => /^[\w-]+$/.test(p)))
      throw denied();
    const expected = Buffer.from(mac(parts.slice(0, 2).join('.')));
    const received = Buffer.from(parts[2]);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    )
      throw denied();
    return parts[0];
  }
  function access(user, family) {
    return jwt.sign({ sid: family }, config.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      subject: user._id.toString(),
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
      expiresIn: config.ACCESS_TOKEN_TTL,
    });
  }
  async function issue(user) {
    const family = randomBytes(24).toString('base64url');
    const token = makeRefresh(family);
    const expiresAt = new Date(
      Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400000,
    );
    await RefreshSession.create({
      userId: user._id,
      tokenFamilyId: family,
      tokenHash: hash(token),
      expiresAt,
    });
    return {
      user: publicUser(user),
      accessToken: access(user, family),
      refreshToken: token,
      expiresAt,
    };
  }
  return {
    async register(body) {
      try {
        const user = await User.create({
          displayName: body.displayName,
          email: body.email,
          passwordHash: await hashPassword(body.password),
        });
        return await issue(user);
      } catch (error) {
        if (error.code === 11000)
          throw new ApiError(
            409,
            'REGISTRATION_UNAVAILABLE',
            'Unable to register with these details',
          );
        throw error;
      }
    },
    async login(body) {
      const user = await User.findOne({ email: body.email }).select(
        '+passwordHash',
      );
      // Run a comparable password hash even for nonexistent accounts.
      const valid = user
        ? await argon2.verify(user.passwordHash, body.password)
        : (await hashPassword(body.password), false);
      if (!valid || user.accountStatus !== 'active')
        throw new ApiError(
          401,
          'INVALID_CREDENTIALS',
          'Email or password is incorrect',
        );
      user.lastLoginAt = new Date();
      await user.save();
      return issue(user);
    },
    async refresh(token) {
      const family = familyFrom(token);
      const nextToken = makeRefresh(family);
      // A single compare-and-swap serializes rotation across API instances.
      const session = await RefreshSession.findOneAndUpdate(
        {
          tokenFamilyId: family,
          tokenHash: hash(token),
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: { tokenHash: hash(nextToken), lastUsedAt: new Date() },
          $inc: { rotation: 1 },
        },
        { returnDocument: 'after' },
      );
      if (!session) {
        // A valid signed old token proves membership, so revoke the entire family.
        await RefreshSession.updateOne(
          { tokenFamilyId: family },
          { $set: { revokedAt: new Date() } },
        );
        throw denied();
      }
      const user = await User.findOne({
        _id: session.userId,
        accountStatus: 'active',
      });
      if (!user) {
        await RefreshSession.updateOne(
          { _id: session._id },
          { $set: { revokedAt: new Date() } },
        );
        throw denied();
      }
      return {
        user: publicUser(user),
        accessToken: access(user, family),
        refreshToken: nextToken,
        expiresAt: session.expiresAt,
      };
    },
    async logout(token) {
      if (!token) return;
      let family;
      try {
        family = familyFrom(token);
      } catch {
        return;
      }
      await RefreshSession.updateOne(
        { tokenFamilyId: family },
        { $set: { revokedAt: new Date() } },
      );
    },
    async logoutAll(userId) {
      await RefreshSession.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
    },
    async authenticate(token) {
      let claims;
      try {
        claims = jwt.verify(token, config.JWT_ACCESS_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
        });
      } catch {
        throw denied();
      }
      if (
        !/^[a-f0-9]{24}$/i.test(claims.sub ?? '') ||
        typeof claims.sid !== 'string'
      )
        throw denied();
      const user = await User.findOne({
        _id: claims.sub,
        accountStatus: 'active',
      });
      if (!user) throw denied();
      return { user, userId: user._id, role: user.role, family: claims.sid };
    },
    async changePassword(auth, body) {
      const user = await User.findById(auth.userId).select('+passwordHash');
      if (
        !user ||
        !(await argon2.verify(user.passwordHash, body.currentPassword))
      )
        throw new ApiError(
          401,
          'INVALID_CREDENTIALS',
          'Current password is incorrect',
        );
      const changed = await User.updateOne(
        { _id: user._id, passwordHash: user.passwordHash },
        { $set: { passwordHash: await hashPassword(body.password) } },
      );
      if (!changed.modifiedCount)
        throw new ApiError(409, 'CONFLICT', 'Account changed; try again');
      await RefreshSession.updateMany(
        { userId: user._id, tokenFamilyId: { $ne: auth.family } },
        { $set: { revokedAt: new Date() } },
      );
    },
  };
}

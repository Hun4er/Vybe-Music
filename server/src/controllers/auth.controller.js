import { publicUser } from '../services/auth.service.js';
export function authController(service, cookies) {
  const send = (res, data, status = 200) => {
    cookies.setRefresh(res, data.refreshToken, data.expiresAt);
    res.status(status).json({
      success: true,
      data: { user: data.user, accessToken: data.accessToken },
    });
  };
  return {
    register: async (req, res) =>
      send(res, await service.register(req.validated.body), 201),
    login: async (req, res) =>
      send(res, await service.login(req.validated.body)),
    refresh: async (req, res) => {
      try {
        send(res, await service.refresh(cookies.readRefresh(req)));
      } catch (error) {
        cookies.clearRefresh(res);
        throw error;
      }
    },
    logout: async (req, res) => {
      await service.logout(cookies.readRefresh(req));
      cookies.clearRefresh(res);
      res.status(204).end();
    },
    logoutAll: async (req, res) => {
      await service.logoutAll(req.auth.userId);
      cookies.clearRefresh(res);
      res.status(204).end();
    },
    me: (req, res) =>
      res.json({ success: true, data: publicUser(req.auth.user) }),
    password: async (req, res) => {
      await service.changePassword(req.auth, req.validated.body);
      res.status(204).end();
    },
  };
}

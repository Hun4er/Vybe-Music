import { resources } from '../services/resources.service.js';
export function resourceController(method, args, status = 200) {
  return async (req, res) => {
    const data = await resources[method](
      req.auth.userId,
      ...args(req.validated),
    );
    if (status === 204) return res.status(204).end();
    res.status(status).json({ success: true, data });
  };
}

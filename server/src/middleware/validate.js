import { ApiError } from '../utils/ApiError.js';
export const validate = (schemas) => (req, _res, next) => {
  req.validated = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success)
      return next(
        new ApiError(
          400,
          'VALIDATION_ERROR',
          'Check the supplied fields and values',
        ),
      );
    req.validated[part] = result.data;
  }
  next();
};

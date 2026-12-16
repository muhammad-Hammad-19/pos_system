import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { validationError } from '../errors/AppError';

type RequestSource = 'body' | 'query' | 'params';

export function validateZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  source: RequestSource = 'body',
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
        if (!fieldErrors[key]) {
          fieldErrors[key] = issue.message;
        }
      }
      const firstMessage = parsed.error.issues[0]?.message ?? 'validation.invalidInput';
      next(validationError(firstMessage, fieldErrors));
      return;
    }

    if (source === 'body') {
      req.body = parsed.data;
    } else if (source === 'params') {
      req.params = parsed.data as Record<string, string>;
    } else {
      // Express 5 req.query may have a read-only getter on IncomingMessage; attach parsed query on req.validatedQuery
      req.validatedQuery = parsed.data;
    }
    next();
  };
}

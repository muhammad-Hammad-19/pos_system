import { Prisma } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import Joi from 'joi';
import { ZodError } from 'zod';
import { AppError } from '../common/errors/AppError';

export { AppError };

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
      ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of err.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
      if (!fieldErrors[key]) {
        fieldErrors[key] = issue.message;
      }
    }
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      message: err.issues[0]?.message ?? 'validation.invalidInput',
      fieldErrors,
    });
    return;
  }

  if (Joi.isError(err)) {
    const message = err.details.map((d) => d.message).join('; ');
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      message,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        code: 'CONFLICT',
        message: 'A record with the same unique key already exists',
      });
      return;
    }
    if (err.code === 'P2003') {
      res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'Referenced record does not exist or cannot be removed',
      });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({
        code: 'NOT_FOUND',
        message: 'Requested record was not found',
      });
      return;
    }
  }

  if (err instanceof Error && err.message === 'Not allowed by CORS') {
    res.status(403).json({
      code: 'FORBIDDEN',
      message: 'Origin not allowed',
    });
    return;
  }

  if (
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: unknown }).type === 'entity.too.large'
  ) {
    res.status(413).json({
      code: 'VALIDATION_ERROR',
      message: 'Request body is too large',
    });
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      message: 'Malformed JSON request body',
    });
    return;
  }

  if (err instanceof Error && err.message === 'Not allowed by CORS') {
    res.status(403).json({
      code: 'FORBIDDEN',
      message: 'Origin not allowed',
    });
    return;
  }

  req.log?.error(
    { err: err instanceof Error ? { name: err.name, message: err.message } : 'UnknownError' },
    'Unhandled error',
  );

  res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
  });
}

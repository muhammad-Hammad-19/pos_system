import type { ServiceErrorCode } from '../../shared';

export type BackendErrorCode = ServiceErrorCode | 'RATE_LIMITED';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: BackendErrorCode;
  public readonly fieldErrors?: Record<string, string>;

  constructor(
    statusCode: number,
    code: BackendErrorCode,
    message: string,
    fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.fieldErrors = fieldErrors;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function validationError(
  message: string,
  fieldErrors?: Record<string, string>,
): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message, fieldErrors);
}

export function unauthorizedError(message = 'common.unauthorized'): AppError {
  return new AppError(401, 'UNAUTHORIZED', message);
}

export function forbiddenError(message = 'common.accessDenied'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function notFoundError(message = 'common.notFound'): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflictError(message = 'common.conflict'): AppError {
  return new AppError(409, 'CONFLICT', message);
}

export function rateLimitError(message = 'auth.tooManyAttempts'): AppError {
  return new AppError(429, 'RATE_LIMITED', message);
}

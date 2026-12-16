import type { RouteId } from '../shared';

export interface AuthenticatedActor {
  userId: string;
  sessionId: string;
  username: string;
  displayName: string;
  isProtectedOwner: boolean;
  privileges: RouteId[];
  expiresAt: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedActor;
      validatedQuery?: unknown;
    }
  }
}

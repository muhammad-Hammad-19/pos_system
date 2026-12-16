import jwt from 'jsonwebtoken';
import { env } from '../../config/env';

export const JWT_ALGORITHM = 'HS256' as const;
export const JWT_ISSUER = 'isysware-erp-backend';
export const JWT_AUDIENCE = 'isysware-erp-desktop';

export interface AccessTokenClaims {
  sub: string;
  jti: string;
  tv: number;
  username: string;
  iat?: number;
  exp?: number;
}

export function signAccessToken(
  claims: Omit<AccessTokenClaims, 'iat' | 'exp'>,
  expiresInOverride?: jwt.SignOptions['expiresIn'],
): string {
  return jwt.sign(
    {
      sub: claims.sub,
      jti: claims.jti,
      tv: claims.tv,
      username: claims.username,
    },
    env.JWT_SECRET,
    {
      algorithm: JWT_ALGORITHM,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: expiresInOverride ?? (env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn']),
    },
  );
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });

  if (!decoded || typeof decoded !== 'object') {
    throw new Error('Invalid token payload');
  }

  const payload = decoded as Partial<AccessTokenClaims>;
  if (
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.jti !== 'string' ||
    !payload.jti ||
    typeof payload.tv !== 'number' ||
    !Number.isInteger(payload.tv) ||
    typeof payload.username !== 'string'
  ) {
    throw new Error('Malformed token claims');
  }

  return payload as AccessTokenClaims;
}

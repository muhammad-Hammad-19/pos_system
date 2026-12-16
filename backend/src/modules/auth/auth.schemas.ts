import { z } from 'zod';
import { ROUTE_DEFINITIONS, type RouteId } from '../../shared';

export const setupOwnerSchema = z
  .object({
    displayName: z.string().trim().min(2, 'utilities.userNameRequired').max(80),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,40}$/, 'utilities.invalidUsername')
      .default('owner'),
    password: z
      .string()
      .min(8, 'auth.ownerPasswordMinLength')
      .max(128, 'auth.passwordMaxLength'),
    confirmPassword: z.string().min(1, 'utilities.passwordMismatch'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'utilities.passwordMismatch',
    path: ['confirmPassword'],
  });

export type SetupOwnerInput = z.infer<typeof setupOwnerSchema>;

const VALID_ROUTE_IDS = new Set<string>(Object.keys(ROUTE_DEFINITIONS));

export const checkRouteSchema = z.object({
  routeId: z
    .string()
    .trim()
    .refine((v): v is RouteId => VALID_ROUTE_IDS.has(v), {
      message: 'validation.invalidRouteId',
    }),
});

export type CheckRouteInput = z.infer<typeof checkRouteSchema>;

import { z } from 'zod';
import { ASSIGNABLE_PERMISSION_SET } from '../constants/routes';
import type { RouteId } from '../types/domain';

function isValidDateString(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const parsed = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
}

const VALID_ASSIGNABLE_ROUTES = ASSIGNABLE_PERMISSION_SET;

export const userUpsertSchema = z
  .object({
    id: z.string().trim().optional(),
    displayName: z.string().trim().min(2, 'utilities.userNameRequired').max(80),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,40}$/, 'utilities.invalidUsername')
      .refine((v) => v !== 'owner', { message: 'utilities.reservedOwnerUsername' }),
    password: z.string().optional().default(''),
    confirmPassword: z.string().optional().default(''),
    active: z.boolean().default(true),
    linkedEmployeeId: z.string().trim().optional().default(''),
  })
  .refine((d) => Boolean(d.id) || d.password.length >= 6, {
    message: 'utilities.passwordMinLength',
    path: ['password'],
  })
  .refine((d) => !d.password || d.password.length >= 6, {
    message: 'utilities.passwordMinLength',
    path: ['password'],
  })
  .refine((d) => !d.password || d.password === d.confirmPassword, {
    message: 'utilities.passwordMismatch',
    path: ['confirmPassword'],
  });

export type UserUpsertInput = z.infer<typeof userUpsertSchema>;

export const userPrivilegesSchema = z.object({
  userId: z
    .string()
    .trim()
    .min(1, 'utilities.userRequired')
    .refine((id) => id !== 'owner', { message: 'utilities.ownerProtected' }),
  privileges: z
    .array(z.string())
    .transform((arr) =>
      Array.from(new Set(arr)).filter((id): id is RouteId =>
        VALID_ASSIGNABLE_ROUTES.has(id as RouteId),
      ),
    ),
});

export type UserPrivilegesInput = z.infer<typeof userPrivilegesSchema>;

export const dayEndCloseSchema = z.object({
  businessDate: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  hasActiveDraft: z.boolean().default(false),
  createAutoBackup: z.boolean().default(true),
  actualCashPaisa: z.number().int().min(0, 'utilities.invalidPhysicalCashAmount').optional(),
  varianceReason: z.string().trim().max(240).optional(),
});

export type DayEndCloseInput = z.infer<typeof dayEndCloseSchema>;

export const resetDemoSchema = z.object({
  mode: z.enum(['all', 'transactions']),
  confirmation: z.literal('CLEAR', {
    errorMap: () => ({ message: 'utilities.resetConfirmationRequired' }),
  }),
});

export type ResetDemoInput = z.infer<typeof resetDemoSchema>;

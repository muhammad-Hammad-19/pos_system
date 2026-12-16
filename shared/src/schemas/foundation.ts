import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'validation.usernameRequired'),
  password: z.string().min(1, 'validation.passwordRequired'),
});

export type LoginInput = z.infer<typeof loginSchema>;

/** First-run protected Owner creation. Mirrors the backend rules; there is no default password. */
export const ownerSetupSchema = z
  .object({
    displayName: z.string().trim().min(2, 'utilities.userNameRequired').max(80),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{2,40}$/, 'utilities.invalidUsername'),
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

export type OwnerSetupInput = z.infer<typeof ownerSetupSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'validation.passwordRequired'),
    newPassword: z
      .string()
      .min(6, 'utilities.passwordMinLength')
      .max(128, 'auth.passwordMaxLength'),
    confirmPassword: z.string().min(1, 'utilities.passwordMismatch'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'utilities.passwordMismatch',
    path: ['confirmPassword'],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const isValidIanaTimezone = (tz: string): boolean => {
  if (!tz || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-PK', { timeZone: tz }).format();
    return true;
  } catch {
    return false;
  }
};

export const languageSettingsSchema = z.object({
  language: z.enum(['en', 'ur']),
  timezone: z.string().trim().refine(isValidIanaTimezone, {
    message: 'validation.invalidTimezone',
  }),
});

export type LanguageSettingsInput = z.infer<typeof languageSettingsSchema>;

const LOGO_DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i;

export const companyProfileSchema = z.object({
  businessName: z.string().trim().min(1, 'validation.businessNameRequired').max(120),
  businessNameUr: z.string().trim().max(120).default(''),
  address: z.string().trim().max(240).default(''),
  addressUr: z.string().trim().max(240).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z
    .string()
    .trim()
    .refine((v) => v === '' || z.string().email().safeParse(v).success, {
      message: 'validation.invalidEmail',
    })
    .default(''),
  logoDataUrl: z
    .string()
    .refine((v) => v === '' || LOGO_DATA_URL_REGEX.test(v), {
      message: 'validation.invalidLogoFormat',
    })
    .default(''),
});

export type CompanyProfileInput = z.infer<typeof companyProfileSchema>;

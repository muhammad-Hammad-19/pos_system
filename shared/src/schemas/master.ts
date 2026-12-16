import Decimal from 'decimal.js';
import { z } from 'zod';
import { ALL_UNITS } from '../constants/units';
import { isValidEntryQty } from '../calculations/units';

const IMAGE_DATA_URL_REGEX = /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i;

function isValidNonNegativeMoney(val: string): boolean {
  const s = String(val ?? '').trim();
  if (!s) return false;
  try {
    const d = new Decimal(s);
    return d.isFinite() && d.gte(0) && d.decimalPlaces() <= 2;
  } catch {
    return false;
  }
}

export const contactUpsertSchema = z.object({
  id: z.string().optional(),
  roleView: z.enum(['customer', 'supplier', 'party']),
  confirmDualRole: z.boolean().optional(),
  name: z.string().trim().min(1, 'validation.nameRequired').max(120),
  nameUr: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(40).default(''),
  address: z.string().trim().max(240).default(''),
  email: z
    .string()
    .trim()
    .refine((v) => v === '' || z.string().email().safeParse(v).success, {
      message: 'validation.invalidEmail',
    })
    .default(''),
  accountName: z.string().trim().max(120).optional(),
  accountTitle: z.string().trim().max(120).optional(),
  ibanNumber: z.string().trim().max(60).optional(),
  accountNo: z.string().trim().max(60).optional(),
});

export type ContactUpsertInput = z.infer<typeof contactUpsertSchema>;

export const employeeUpsertSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'validation.nameRequired').max(120),
  designation: z.string().trim().max(80).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z
    .string()
    .trim()
    .refine((v) => v === '' || z.string().email().safeParse(v).success, {
      message: 'validation.invalidEmail',
    })
    .default(''),
  address: z.string().trim().max(240).default(''),
  salary: z
    .string()
    .trim()
    .refine(isValidNonNegativeMoney, {
      message: 'validation.invalidAmount',
    }),
  pictureDataUrl: z
    .string()
    .refine((v) => v === '' || IMAGE_DATA_URL_REGEX.test(v), {
      message: 'validation.invalidImageFormat',
    })
    .default(''),
});

export type EmployeeUpsertInput = z.infer<typeof employeeUpsertSchema>;

export const unitSettingsSchema = z
  .object({
    mode: z.enum(['all', 'selected']),
    enabledUnits: z.array(z.string()).refine(
      (arr) => arr.every((u) => ALL_UNITS.includes(u)),
      { message: 'validation.invalidUnit' },
    ),
  })
  .refine((data) => data.mode === 'all' || data.enabledUnits.length > 0, {
    message: 'validation.atLeastOneUnit',
    path: ['enabledUnits'],
  });

export type UnitSettingsInput = z.infer<typeof unitSettingsSchema>;

export const productUpsertSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().trim().min(1, 'validation.productNameRequired').max(140),
    nameUr: z.string().trim().max(140).default(''),
    category: z.string().trim().min(1, 'validation.categoryRequired').max(80),
    measureCategory: z.enum(['Weight', 'Length', 'Count', 'Packaging', 'Volume', 'Area']),
    unit: z.string().trim().min(1, 'validation.invalidUnit'),
    packing: z.string().trim().max(80).default(''),
    barcode: z.string().trim().max(64).default(''),
    pictureDataUrl: z
      .string()
      .refine((v) => v === '' || IMAGE_DATA_URL_REGEX.test(v), {
        message: 'validation.invalidImageFormat',
      })
      .default(''),
    minStock: z.string().trim().default('0'),
    cost: z.string().trim().refine(isValidNonNegativeMoney, {
      message: 'validation.invalidAmount',
    }),
    wholesale: z.string().trim().refine(isValidNonNegativeMoney, {
      message: 'validation.invalidAmount',
    }),
    retail: z.string().trim().refine(isValidNonNegativeMoney, {
      message: 'validation.invalidAmount',
    }),
    packRatios: z
      .record(
        z.string(),
        z.number().int().positive(),
      )
      .default({}),
  })
  .refine((data) => isValidEntryQty(data.minStock, data.unit, true), {
    message: 'validation.invalidMeasurePrecision',
    path: ['minStock'],
  });

export type ProductUpsertInput = z.infer<typeof productUpsertSchema>;

export const packageSizesSchema = z.object({
  productId: z.string().min(1),
  packRatios: z.record(z.string(), z.number().int().positive()),
});

export type PackageSizesInput = z.infer<typeof packageSizesSchema>;

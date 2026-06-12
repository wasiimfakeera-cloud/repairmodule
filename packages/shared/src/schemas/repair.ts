import { z } from 'zod';
import { CUSTOMER_TYPES, FAULT_CATEGORIES, WORKFLOW_TYPES } from '../enums.js';
import { isValidImei } from '../imei.js';

export const ImeiSchema = z
  .string()
  .regex(/^\d{15}$/, 'IMEI must be exactly 15 digits')
  .refine(isValidImei, 'IMEI failed Luhn check');

export const ConditionChecklistSchema = z.object({
  screen: z.enum(['OK', 'SCRATCHED', 'CRACKED']),
  housing: z.enum(['OK', 'SCRATCHED', 'DENTED']),
  buttons: z.enum(['OK', 'FAULTY']),
  liquidIndicator: z.enum(['CLEAR', 'TRIGGERED']),
  powersOn: z.boolean(),
  accessories: z.array(z.string().max(40)).default([]),
  notes: z.string().max(500).optional(),
});
export type ConditionChecklist = z.infer<typeof ConditionChecklistSchema>;

export const DEVICE_TYPES = ['HANDSET', 'FIXED_WIRELESS'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  HANDSET: 'Handset',
  FIXED_WIRELESS: 'Fixed Wireless',
};

export const DEVICE_TYPE_DESCRIPTIONS: Record<DeviceType, string> = {
  HANDSET: 'Mobile Phones, Tablets, Wearables...',
  FIXED_WIRELESS: 'Router, Camera, Wifi Extenders...',
};

/** Repair contact — the channel the repair module uses for customer notifications. */
export const RepairContactSchema = z.object({
  name: z.string().min(2).max(160),
  msisdn: z.string().regex(/^\d{7,15}$/).optional(),
  email: z.string().email().max(160).optional(),
});

export const CreateRepairOrderSchema = z.object({
  imei: ImeiSchema,
  deviceType: z.enum(DEVICE_TYPES).default('HANDSET'),
  salesTxnNo: z.string().max(40).optional(),
  workflowType: z.enum(WORKFLOW_TYPES),
  faultCategory: z.enum(FAULT_CATEGORIES),
  faultDescription: z.string().min(5).max(1000),
  condition: ConditionChecklistSchema,
  warrantyOverride: z.boolean().default(false),
  overrideReason: z.string().min(5).max(400).optional(),
  caseGroupId: z.string().uuid().optional(),
  customer: z.object({
    customerType: z.enum(CUSTOMER_TYPES),
    clmRef: z.string().max(40).optional(),
    fullName: z.string().min(2).max(160),
    msisdn: z.string().regex(/^\d{7,15}$/).optional(),
    email: z.string().email().max(160).optional(),
    corporateName: z.string().max(160).optional(),
    accountManagerEmail: z.string().email().max(160).optional(),
  }),
  /** Primary contact for repair notifications; pre-filled from CRM, editable. */
  repairContact: RepairContactSchema.optional(),
  device: z.object({
    brand: z.string().min(1).max(60),
    model: z.string().min(1).max(120),
    posInvoiceNo: z.string().max(40).optional(),
    saleDate: z.string().date().optional(),
    warrantyEnd: z.string().date().optional(),
  }),
}).superRefine((v, ctx) => {
  if (v.warrantyOverride && !v.overrideReason) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['overrideReason'], message: 'Override reason is mandatory' });
  }
});
export type CreateRepairOrderInput = z.infer<typeof CreateRepairOrderSchema>;

export const TransitionRequestSchema = z.object({
  event: z.string().min(1).max(60),
  reason: z.string().max(600).optional(),
  payload: z.record(z.unknown()).optional(),
});
export type TransitionRequest = z.infer<typeof TransitionRequestSchema>;

export const CommentSchema = z.object({
  body: z.string().min(1).max(2000),
  customerVisible: z.boolean().default(false),
});

export const LoginSchema = z.object({
  username: z.string().min(2).max(60),
  password: z.string().min(6).max(128),
});

import { z } from "zod";

const nullableText = (max: number) => z.string().trim().max(max).nullable();

export const orderDraftSnapshotSchema = z.object({
  form: z.object({
    service: z.string().trim().max(120),
    product: z.string().trim().max(120),
    quantity: z.string().trim().max(12),
    quantityUnit: nullableText(40),
    paperType: z.string().trim().max(120),
    paperBrand: nullableText(120),
    size: z.string().trim().max(120),
    customWidth: z.number().finite().nullable(),
    customHeight: z.number().finite().nullable(),
    sizeUnit: z.enum(["mm", "cm", "in"]).nullable(),
    gsm: z.string().trim().max(80),
    colorMode: z.string().trim().max(80),
    colorCount: z.number().int().nullable(),
    sides: z.string().trim().max(80),
    pageCount: z.number().int().nullable(),
    country: nullableText(100),
    city: nullableText(100),
    designs: z.array(z.object({
      url: z.string().url().max(500),
      key: z.string().trim().min(1).max(200),
      size: z.number().int().positive().max(10 * 1024 * 1024).nullable(),
      name: z.string().trim().max(160),
      type: z.string().trim().max(100),
    }).strict()).max(3),
    finishingOptions: z.array(z.string().trim().min(1).max(120)).max(20),
    requirements: z.string().max(5000),
    deliveryDate: z.string().datetime().nullable(),
    isReorder: z.boolean(),
    specs: z.record(z.string().max(80), z.unknown()).default({}),
  }).strict(),
  customFields: z.record(z.string().max(80), z.boolean()).default({}),
}).strict();

export const orderDraftSaveSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  snapshot: orderDraftSnapshotSchema,
}).strict();

export type OrderDraftSnapshot = z.infer<typeof orderDraftSnapshotSchema>;

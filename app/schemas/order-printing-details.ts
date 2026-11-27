import { z } from "zod";

const optionalText = (maxLength: number) =>
  z.preprocess(
    (value) => (value === "" ? null : value),
    z.string().trim().max(maxLength).nullable().optional(),
  );

const optionalNumber = (minimum: number, maximum: number) =>
  z.preprocess(
    (value) => (value === "" ? null : value),
    z.number().finite().min(minimum).max(maximum).nullable().optional(),
  );

export const orderPrintingDetailsSchema = z
  .object({
    size: z.string().trim().max(120).optional().default(""),
    paperBrand: optionalText(120),
    pageCount: z.number().int().min(1).max(10000).nullable().optional(),
    colorCount: z.number().int().min(1).max(4).nullable().optional(),
    quantityUnit: optionalText(40),
    country: optionalText(100),
    city: optionalText(100),
    customWidth: optionalNumber(0.1, 10000),
    customHeight: optionalNumber(0.1, 10000),
    sizeUnit: z.preprocess(
      (value) => (value === "" ? null : value),
      z.enum(["mm", "cm", "in"]).nullable().optional(),
    ),
  })
  .strict()
  .superRefine((details, context) => {
    if (details.size === "Custom") {
      if (details.customWidth == null) {
        context.addIssue({
          code: "custom",
          path: ["customWidth"],
          message: "Enter the custom width.",
        });
      }
      if (details.customHeight == null) {
        context.addIssue({
          code: "custom",
          path: ["customHeight"],
          message: "Enter the custom height.",
        });
      }
      if (details.sizeUnit == null) {
        context.addIssue({
          code: "custom",
          path: ["sizeUnit"],
          message: "Select a unit for the custom size.",
        });
      }
    } else if (
      details.customWidth != null ||
      details.customHeight != null ||
      details.sizeUnit != null
    ) {
      context.addIssue({
        code: "custom",
        path: ["size"],
        message: "Custom dimensions require a custom paper size.",
      });
    }
  });

export const newOrderPrintingDetailsSchema = orderPrintingDetailsSchema.superRefine(
  (details, context) => {
    if (!details.country) {
      context.addIssue({
        code: "custom",
        path: ["country"],
        message: "Enter the country for this order.",
      });
    }
    if (!details.city) {
      context.addIssue({
        code: "custom",
        path: ["city"],
        message: "Enter the city for this order.",
      });
    }
  },
);

export type OrderPrintingDetails = z.infer<typeof orderPrintingDetailsSchema>;

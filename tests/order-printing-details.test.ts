import { describe, expect, it } from "vitest";

import { orderPrintingDetailsSchema } from "@/app/schemas/order-printing-details";
import { newOrderPrintingDetailsSchema } from "@/app/schemas/order-printing-details";

describe("orderPrintingDetailsSchema", () => {
  it.each([
    {
      name: "accepts location details for a standard-size order",
      input: { size: "A4", country: " Pakistan ", city: "Lahore" },
      success: true,
    },
    {
      name: "accepts complete custom dimensions and a measurement unit",
      input: {
        size: "Custom",
        customWidth: 21,
        customHeight: 29.7,
        sizeUnit: "cm",
      },
      success: true,
    },
    {
      name: "rejects a custom size without both dimensions and a unit",
      input: { size: "Custom", customWidth: 21 },
      success: false,
    },
    {
      name: "rejects color counts outside the supported range",
      input: { size: "A4", colorCount: 5 },
      success: false,
    },
    {
      name: "rejects fractional page counts",
      input: { size: "A4", pageCount: 12.5 },
      success: false,
    },
  ])("$name", ({ input, success }) => {
    expect(orderPrintingDetailsSchema.safeParse(input).success).toBe(success);
  });

  it.each([
    { country: "Pakistan", city: "Lahore", success: true },
    { country: "Pakistan", city: "", success: false },
    { country: "", city: "Lahore", success: false },
    { country: "   ", city: "Lahore", success: false },
  ])("requires a country and city for new orders", ({ country, city, success }) => {
    expect(
      newOrderPrintingDetailsSchema.safeParse({ country, city, size: "A4" })
        .success,
    ).toBe(success);
  });
});

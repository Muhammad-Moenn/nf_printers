import { customPrintService, services } from "@/data/services";

/** Known shared keys get convenient autocomplete; configs may add their own keys. */
export type PrintingFieldKey = string;

export type PrintingFieldType = "text" | "number" | "select" | "multiselect";

export type PrintingFieldConfig = {
  key: PrintingFieldKey;
  labelKey?: string;
  /** Optional direct labels let service-only fields remain config-driven. */
  label?: Readonly<Record<"en" | "ur", string>>;
  type: PrintingFieldType;
  required: boolean;
  options?: readonly string[];
  subOptions?: Readonly<Record<string, readonly string[]>>;
  min?: number;
  max?: number;
  maxLength?: number;
  integer?: boolean;
  visibleWhen?: { key: PrintingFieldKey; value: string };
  requiredWhen?: { key: PrintingFieldKey; value: string };
};

export type PrintingServiceConfig = {
  key: string;
  label: string;
  enabled: boolean;
  fields: readonly PrintingFieldConfig[];
  extraFields: readonly PrintingFieldConfig[];
  /**
   * Optional per-service constraints used by the deterministic rule checks.
   * Leave unset when the service supports every configured option.
   */
  allowedSides?: readonly string[];
  allowedColorCounts?: readonly string[];
};

export type PrintingServiceSource = {
  title: string;
  slug?: string;
  isActive?: boolean;
};

export type PrintingServiceFieldConfig = Partial<
  Pick<PrintingServiceConfig, "fields" | "extraFields" | "allowedSides" | "allowedColorCounts">
>;

export const paperTypes = [
  "Offset Paper",
  "Art Paper (Gloss)",
  "Art Paper (Matt)",
  "Bond Paper",
  "Card Stock",
  "Art Card",
  "Bristol Card",
  "Ivory Card",
  "Kraft Paper",
  "Texture Paper",
  "Duplex Board",
] as const;

export const sizes = [
  "A4",
  "A3",
  "A5",
  "Letter",
  "Legal",
  "16×26",
  "17×27",
  "18×28",
  "20×30",
] as const;

export const weights = [
  "52",
  "60",
  "70",
  "75",
  "80",
  "90",
  "100",
  "120",
  "150",
  "200",
  "250",
  "300",
] as const;

export const fieldOptions: Record<CustomFieldKey, string[]> = {
  paperType: [...paperTypes],
  size: [...sizes],
  gsm: weights.map((weight) => `${weight} GSM`),
  colorMode: [
    "Black & White",
    "Two Color (CMYK)",
    "Full Color (CMYK)",
  ],
  sides: ["Single-sided", "Double-sided"],
};

export const requirementOptions = {
  ...fieldOptions,
  sides: [
    "Single Side",
    "Double Side (use single copy)",
    "Double Side (use two copies)",
  ],
  size: [...sizes, "Custom"],
  colorMode: [...fieldOptions.colorMode, "Spot Color"],
  colorCount: ["1", "2", "3", "4"],
  sizeUnit: ["mm", "cm", "in"],
} as const;

export const finishes = [
  "Lamination",
  "Folding",
  "UV Spot",
  "Cutting",
  "Binding",
  "CVC Binding",
] as const;

const bindingOptions =
  services.find((service) => service.title === "Book Binding")?.options ?? [];

export const finishByService: Readonly<Record<string, readonly string[]>> = {
  "Register Printing": ["Lamination", "Cutting", "Binding"],
  "Book Printing": ["Lamination", "Cutting", "Binding"],
  "File & Document Printing": ["Lamination", "Folding", "Cutting", "Binding"],
  "Book Binding": ["Binding", "CVC Binding"],
  "Bulk Printing": ["Lamination", "Folding", "UV Spot", "Cutting", "Binding", "CVC Binding"],
  "Title & Cover Printing": ["Lamination", "UV Spot", "Cutting"],
  "Poster Printing": ["Lamination", "UV Spot", "Cutting"],
  "Invoice & Receipt Books": ["Lamination", "Folding", "Cutting", "Binding"],
  "Sticker & Label Printing": ["Lamination", "Cutting"],
  "Calendar Printing": ["Lamination", "Cutting", "Binding"],
  "Lamination Services": ["Lamination"],
  "Cutting & Trimming": ["Cutting"],
  "Custom Printing": finishes,
};

export function getFinishesForService(service: string) {
  return finishByService[service] ?? [];
}

export type CustomFieldKey =
  | "paperType"
  | "sides"
  | "size"
  | "gsm"
  | "colorMode";

export const fieldsForOrderForm = {
  paperType: fieldOptions.paperType,
  sides: fieldOptions.sides,
  size: fieldOptions.size,
  gsm: fieldOptions.gsm,
  colorMode: fieldOptions.colorMode,
} satisfies Record<CustomFieldKey, readonly string[]>;

function serviceKey(title: string, slug?: string) {
  return (
    slug ??
    title
      .toLowerCase()
      .trim()
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
  );
}

const serviceSources = [...services, customPrintService];

const fieldsForService = (title: string): PrintingFieldConfig[] => [
  {
    key: "product",
    labelKey: "product",
    type: "text",
    required: true,
    maxLength: 160,
  },
  {
    key: "customerName",
    labelKey: "customerName",
    type: "text",
    required: false,
    maxLength: 160,
  },
  {
    key: "quantity",
    labelKey: "quantity",
    type: "number",
    required: true,
    min: 1,
    max: 100000,
    integer: true,
  },
  {
    key: "quantityUnit",
    labelKey: "quantityUnit",
    type: "text",
    required: false,
    maxLength: 40,
  },
  {
    key: "paperBrand",
    labelKey: "paperBrand",
    type: "text",
    required: false,
    maxLength: 120,
  },
  {
    key: "country",
    labelKey: "country",
    type: "text",
    required: true,
    maxLength: 100,
  },
  {
    key: "city",
    labelKey: "city",
    type: "text",
    required: true,
    maxLength: 100,
  },
  ...([
    "paperType",
    "size",
    "gsm",
    "colorCount",
    "colorMode",
    "sides",
    "sizeUnit",
  ] as const).map((key) => ({
    key,
    labelKey: key,
    type: "select" as const,
    required: key !== "sizeUnit" && key !== "colorCount",
    options: requirementOptions[key],
    ...(key === "sizeUnit"
      ? {
          visibleWhen: { key: "size" as const, value: "Custom" },
          requiredWhen: { key: "size" as const, value: "Custom" },
        }
      : {}),
  })),
  {
    key: "width",
    labelKey: "width",
    type: "number",
    required: false,
    min: 0.1,
    max: 10000,
    visibleWhen: { key: "size" as const, value: "Custom" },
    requiredWhen: { key: "size" as const, value: "Custom" },
  },
  {
    key: "height",
    labelKey: "height",
    type: "number",
    required: false,
    min: 0.1,
    max: 10000,
    visibleWhen: { key: "size" as const, value: "Custom" },
    requiredWhen: { key: "size" as const, value: "Custom" },
  },
  {
    key: "extraServices",
    labelKey: "extraServices",
    type: "multiselect",
    required: false,
    options: finishByService[title] ?? [],
    subOptions: bindingOptions.length
      ? { Binding: bindingOptions }
      : undefined,
  },
];

const pageCountField: PrintingFieldConfig = {
  key: "pageCount",
  labelKey: "pageCount",
  type: "number",
  required: false,
  min: 1,
  max: 10000,
  integer: true,
};

/** Only catalog services that describe books/registers collect a page count. */
const serviceFieldConfig: Readonly<Record<string, PrintingServiceFieldConfig>> = {
  "register-printing": { extraFields: [pageCountField] },
  "book-printing": { extraFields: [pageCountField] },
  "book-binding": { extraFields: [pageCountField] },
  "invoice-and-receipt-books": { extraFields: [pageCountField] },
};

/**
 * The registry derives service identity and labels only from NF Printers' existing
 * catalog. New per-service rules belong here; schemas, prompts, and UI stay generic.
 */
export function createPrintingServiceRegistry(
  sources: readonly PrintingServiceSource[],
  fieldConfig: Readonly<Record<string, PrintingServiceFieldConfig>> = {},
): readonly PrintingServiceConfig[] {
  return sources.map((service) => {
    const key = serviceKey(service.title, service.slug);
    const configured = fieldConfig[key] ?? serviceFieldConfig[key];
    return {
      key,
      label: service.title,
      enabled: service.isActive !== false,
      fields: configured?.fields ?? fieldsForService(service.title),
      extraFields: configured?.extraFields ?? [],
      ...(configured?.allowedSides ? { allowedSides: configured.allowedSides } : {}),
      ...(configured?.allowedColorCounts ? { allowedColorCounts: configured.allowedColorCounts } : {}),
    };
  });
}

export const printingServiceRegistry = createPrintingServiceRegistry(serviceSources);

export function getPrintingServiceConfig(
  key: string,
  registry: readonly PrintingServiceConfig[] = printingServiceRegistry,
) {
  return registry.find(
    (service) => service.enabled && service.key === key,
  );
}

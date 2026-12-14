import { customPrintService, services } from "@/data/services";

/** Known shared keys get convenient autocomplete; configs may add their own keys. */
export type PrintingFieldKey = string;

export type PrintingFieldType = "text" | "number" | "select" | "multiselect";

export type PrintingFieldConfig = {
  key: PrintingFieldKey;
  labelKey?: string;
  /** Optional English display label for service-only fields. */
  label?: string;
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

const CUSTOM = "Custom";

/* -------------------------------------------------------------------------- */
/* Shared Pakistani commercial-printing option arrays                          */
/* -------------------------------------------------------------------------- */

export const PAKISTAN_INNER_PAPERS = [
  "Offset Paper (White)",
  "Cream / Off-White Book Paper",
  "Local / New Shade Offset",
  "Newsprint (White)",
  "Newsprint (Coloured)",
  "Bond Paper",
  "Art Paper (Gloss)",
  "Art Paper (Matt)",
  "Carbonless (NCR) Paper",
  "Butter / Tracing Paper",
  CUSTOM,
] as const;

export const PAKISTAN_COVER_BOARDS = [
  "Bleach Card (White Back)",
  "Art Card (Gloss / Matt)",
  "Ivory / Alabaster Card",
  "Duplex Board (Grey Back)",
  "Duplex Board (White Back)",
  "Box Board / Chipboard",
  "Kraft Card (Brown)",
  "Color Card",
  "Texture / Fancy Card",
  "Hardboard (Rigid Binding Board)",
  CUSTOM,
] as const;

export const PAKISTAN_ALL_PAPERS: readonly string[] = Array.from(
  new Set([
    ...PAKISTAN_INNER_PAPERS.filter((paper) => paper !== CUSTOM),
    ...PAKISTAN_COVER_BOARDS.filter((paper) => paper !== CUSTOM),
  ]),
);

export const PAKISTAN_INNER_GSMS = [
  "48 GSM",
  "52 GSM",
  "55 GSM",
  "60 GSM",
  "65 GSM",
  "70 GSM",
  "75 GSM",
  "80 GSM",
  "90 GSM",
  "100 GSM",
  "115 GSM",
  "120 GSM",
  "130 GSM",
  "150 GSM",
  "170 GSM",
] as const;

export const PAKISTAN_COVER_GSMS = [
  "180 GSM",
  "200 GSM",
  "210 GSM",
  "230 GSM",
  "250 GSM",
  "270 GSM",
  "300 GSM",
  "350 GSM",
  "400 GSM",
  "Hardboard 1.5mm (24 oz)",
  "Hardboard 2mm (32 oz)",
  "Hardboard 2.5mm (40 oz)",
  "Hardboard 3mm",
] as const;

export const PAKISTAN_ALL_GSMS: readonly string[] = Array.from(
  new Set([...PAKISTAN_INNER_GSMS, ...PAKISTAN_COVER_GSMS]),
);

export const PAKISTAN_PAPER_BRANDS = [
  "Any Available (Best Rate)",
  "Flying",
  "Crown",
  "IK (Indah Kiat)",
  "Century",
  "Bouhi",
  "PaperOne",
  "PrintMax",
  "Ningbo",
  "Hayyat",
  "Packages Tehreer",
  "Gold Diamond / Local Mill",
  CUSTOM,
] as const;

export const PAKISTAN_FINISHES = [
  "Gloss Lamination",
  "Matte Lamination",
  "UV Spot",
  "Foil Stamping",
  "Embossing",
  "Debossing",
  "Die Cutting",
  "Folding",
  "Cutting",
  "Binding",
  "Shrink Wrapping",
] as const;

export const PAKISTAN_PRESS_AND_BOOK_SIZES = [
  "A4",
  "A5",
  "7.25×9.5 (College)",
  "8×13 (Long Register)",
  "17×27",
  "18×28",
  "20×30",
] as const;

export const PAKISTAN_FLAT_SIZES = [
  "A4",
  "A3",
  "A2",
  "A1",
  "A5",
  "Letter",
  "Legal",
  "18×23",
  "20×30",
] as const;

export const PAKISTAN_CALENDAR_SIZES = [
  "15×20 (Wall)",
  "18×23 (Wall)",
  "20×30 (Wall)",
  "8×6 (Table)",
  "9×6 (Table)",
  "A5 (Table)",
] as const;

export const PAKISTAN_STICKER_SIZES = [
  "2×2 in",
  "3×3 in",
  "4×6 in",
  "A4 Sheet",
  "A3 Sheet",
] as const;

export const PAKISTAN_INVOICE_SIZES = [
  "A4",
  "A5",
  "1/4 Size",
  "1/6 Size",
  "Legal",
] as const;

/* -------------------------------------------------------------------------- */
/* Legacy option exports used by the New Order UI and reorder flow             */
/* -------------------------------------------------------------------------- */

export type CustomFieldKey =
  | "paperType"
  | "sides"
  | "size"
  | "gsm"
  | "colorMode";

export const paperTypes: string[] = [...PAKISTAN_ALL_PAPERS];
export const sizes: string[] = [...PAKISTAN_FLAT_SIZES];
export const weights: string[] = [...PAKISTAN_ALL_GSMS];

export const fieldOptions: Record<CustomFieldKey, string[]> = {
  paperType: [...PAKISTAN_ALL_PAPERS],
  size: [...PAKISTAN_FLAT_SIZES],
  gsm: [...PAKISTAN_ALL_GSMS],
  colorMode: ["Black & White", "Two Color", "Full Color", "Spot Color"],
  sides: ["Single-sided", "Double-sided"],
};

export const requirementOptions = {
  ...fieldOptions,
  sides: ["Single-sided", "Double-sided"],
  size: [...fieldOptions.size, CUSTOM],
  colorMode: [...fieldOptions.colorMode],
  colorCount: ["1", "2", "3", "4"],
  sizeUnit: ["mm", "cm", "in"],
} as const;

export const finishes = PAKISTAN_FINISHES;

export const fieldsForOrderForm = {
  paperType: fieldOptions.paperType,
  sides: fieldOptions.sides,
  size: fieldOptions.size,
  gsm: fieldOptions.gsm,
  colorMode: fieldOptions.colorMode,
} satisfies Record<CustomFieldKey, readonly string[]>;

/* -------------------------------------------------------------------------- */
/* Reusable field builders                                                     */
/* -------------------------------------------------------------------------- */

type FieldDefaults = Partial<Omit<PrintingFieldConfig, "key" | "labelKey" | "label" | "type">>;

function textField(key: string, label: string, defaults: FieldDefaults = {}): PrintingFieldConfig {
  return { key, labelKey: key, label, type: "text", required: false, maxLength: 160, ...defaults };
}

function numberField(key: string, label: string, defaults: FieldDefaults = {}): PrintingFieldConfig {
  return {
    key,
    labelKey: key,
    label,
    type: "number",
    required: false,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    ...defaults,
  };
}

function selectField(
  key: string,
  label: string,
  options: readonly string[],
  defaults: FieldDefaults = {},
): PrintingFieldConfig {
  return { key, labelKey: key, label, type: "select", required: false, options: [...options], ...defaults };
}

function multiField(
  key: string,
  label: string,
  options: readonly string[],
  defaults: FieldDefaults = {},
): PrintingFieldConfig {
  return { key, labelKey: key, label, type: "multiselect", required: false, options: [...options], ...defaults };
}

/**
 * Generates a "Custom"-aware select plus a paired conditional text field.
 * The companion (`custom<FieldName>`) is only shown and required when the
 * select is set to "Custom".
 */
export function selectWithCustom(config: {
  key: string;
  label: string;
  options: readonly string[];
  required?: boolean;
  customLabel?: string;
  customMaxLength?: number;
}): PrintingFieldConfig[] {
  const options = config.options.includes(CUSTOM) ? [...config.options] : [...config.options, CUSTOM];
  const customKey = `custom${config.key.charAt(0).toUpperCase()}${config.key.slice(1)}`;
  return [
    selectField(config.key, config.label, options, { required: config.required ?? false }),
    textField(customKey, config.customLabel ?? `Custom ${config.label}`, {
      required: false,
      maxLength: config.customMaxLength ?? 120,
      visibleWhen: { key: config.key, value: CUSTOM },
      requiredWhen: { key: config.key, value: CUSTOM },
    }),
  ];
}

/**
 * Standard size selector with the custom width/height/unit fallback that is
 * revealed and required only when the customer chooses "Custom".
 */
export function createSizeFields(sizeOptions: readonly string[]): PrintingFieldConfig[] {
  const options = sizeOptions.includes(CUSTOM) ? [...sizeOptions] : [...sizeOptions, CUSTOM];
  const customSize = {
    visibleWhen: { key: "size", value: CUSTOM },
    requiredWhen: { key: "size", value: CUSTOM },
  } as const;
  return [
    selectField("size", "Size", options, { required: true }),
    numberField("width", "Width", { min: 0.1, max: 10000, ...customSize }),
    numberField("height", "Height", { min: 0.1, max: 10000, ...customSize }),
    selectField("sizeUnit", "Size Unit", ["mm", "cm", "in"], { ...customSize }),
  ];
}

/**
 * Fields every service collects: identity, quantity, and two low-friction
 * optional preferences.
 */
export function baseOrderFields(): PrintingFieldConfig[] {
  return [
    textField("product", "Product", { required: true, maxLength: 160 }),
    textField("customerName", "Company / Customer Name", { required: false, maxLength: 160 }),
    numberField("quantity", "Quantity", { required: true, min: 1, max: 100000, integer: true }),
    textField("quantityUnit", "Quantity Unit", { required: false, maxLength: 40 }),
    textField("paperBrand", "Paper Brand", { required: false, maxLength: 120 }),
    selectField("designReady", "Design", ["Print-Ready File Available", "Need Design Service"]),
    selectField("deliveryUrgency", "Delivery Urgency", ["Standard", "Urgent"]),
  ];
}

/* -------------------------------------------------------------------------- */
/* Category builders                                                           */
/* -------------------------------------------------------------------------- */

/** Category 1: Bound books, notebooks, registers, and diaries. */
export function boundBooksFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_PRESS_AND_BOOK_SIZES),
    numberField("pageCount", "Total Pages", { required: true, min: 1, max: 10000, integer: true }),
    ...selectWithCustom({
      key: "innerPaperType",
      label: "Inner Paper Type",
      options: PAKISTAN_INNER_PAPERS,
      required: true,
    }),
    selectField("innerGsm", "Inner Paper Weight", PAKISTAN_INNER_GSMS, { required: true }),
    textField("innerPaperBrand", "Inner Paper Brand", { required: false, maxLength: 120 }),
    ...selectWithCustom({
      key: "innerLayout",
      label: "Inner Page Layout",
      options: ["Ruled Lines", "Grid / Graph", "Plain / Blank", "Dated Diary", "Undated Planner"],
      required: true,
    }),
    selectField("innerColorMode", "Inner Printing Color", ["Black & White", "Two Color", "Full Color"], {
      required: true,
    }),
    selectField("innerSides", "Inner Print Sides", ["Double-sided", "Single-sided"], { required: true }),
    ...selectWithCustom({
      key: "coverPaperType",
      label: "Cover Paper Type",
      options: PAKISTAN_COVER_BOARDS,
      required: true,
    }),
    selectField("coverGsm", "Cover Paper Weight", PAKISTAN_COVER_GSMS, { required: true }),
    selectField("coverPrintSides", "Cover Print Sides", ["Outside Only", "Outside & Inside", "Unprinted"], {
      required: true,
    }),
    multiField("coverFinish", "Cover Finish", ["Gloss Lamination", "Matte Lamination", "UV Spot", "Foil Stamping"]),
    ...selectWithCustom({
      key: "bindingStyle",
      label: "Binding Style",
      options: ["Center Pin-Stitch", "Spiral / Wire-O", "Gum / Perfect Binding", "Hardcover Binding"],
      required: true,
    }),
    selectField("packaging", "Packaging", ["Bulk Carton", "Shrink-Wrapped Bundles", "Individual Poly-Bag"]),
  ];
}

/** Category 2: Flat and folded sheets (posters, covers, documents, bulk). */
export function flatSheetsFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_FLAT_SIZES),
    ...selectWithCustom({
      key: "paperType",
      label: "Paper Type",
      options: ["Art Paper (Gloss)", "Art Paper (Matt)", "Art Card", "Offset Paper", "Bond Paper", "Texture Paper"],
      required: true,
    }),
    selectField(
      "gsm",
      "Paper Weight",
      ["70 GSM", "80 GSM", "90 GSM", "100 GSM", "120 GSM", "150 GSM", "170 GSM", "250 GSM", "300 GSM"],
      { required: true },
    ),
    selectField("colorMode", "Color Mode", ["Black & White", "Two Color", "Full Color", "Spot Color"], {
      required: true,
    }),
    selectField("sides", "Print Sides", ["Single-sided", "Double-sided"], { required: true }),
    selectField("foldingType", "Folding", ["None", "Bi-Fold", "Tri-Fold", "Z-Fold"]),
    multiField("extraServices", "Finishing", ["Gloss Lamination", "Matte Lamination", "UV Spot", "Cutting"]),
  ];
}

/** Category 3: Wall and desk calendars. */
export function calendarFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_CALENDAR_SIZES),
    ...selectWithCustom({
      key: "calendarType",
      label: "Calendar Type",
      options: ["Wall Calendar", "Table / Desk Calendar"],
      required: true,
    }),
    ...selectWithCustom({
      key: "leafCount",
      label: "Leaves / Pages",
      options: ["1 Sheet (Single Page)", "6 Leaves (12 Pages)", "12 Leaves (1 Month per Page)"],
      required: true,
    }),
    ...selectWithCustom({
      key: "paperType",
      label: "Paper Type",
      options: ["Art Paper (Gloss)", "Art Paper (Matt)", "Art Card"],
      required: true,
    }),
    selectField("gsm", "Paper Weight", ["130 GSM", "150 GSM", "170 GSM", "250 GSM", "300 GSM"], {
      required: true,
    }),
    selectField("colorMode", "Color Mode", ["Full Color", "Two Color", "Black & White"], { required: true }),
    selectField("sides", "Print Sides", ["Single-sided", "Double-sided"], { required: true }),
    ...selectWithCustom({
      key: "calendarHardware",
      label: "Hanger / Stand",
      options: ["Tin Patti (Metal Hanger)", "Wire-O Spiral (Wall)", "Table Tent Stand + Wire-O"],
      required: true,
    }),
    multiField("extraServices", "Finishing", ["Gloss Lamination", "Matte Lamination", "UV Spot"]),
  ];
}

/** Category 4: Stickers and labels. */
export function stickerFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_STICKER_SIZES),
    ...selectWithCustom({
      key: "stickerMaterial",
      label: "Sticker Material",
      options: [
        "Paper Sticker (Gloss)",
        "Paper Sticker (Matt)",
        "Vinyl Sticker (Waterproof)",
        "Transparent Sticker",
      ],
      required: true,
    }),
    ...selectWithCustom({
      key: "cutShape",
      label: "Cut Shape",
      options: ["Square / Rectangle", "Round / Circle", "Oval", "Custom Die-Cut"],
      required: true,
    }),
    selectField("deliveryFormat", "Delivery Format", ["Cut Pieces", "Sheets", "Roll"]),
    selectField("colorMode", "Color Mode", ["Full Color", "Black & White", "Spot Color"], { required: true }),
    multiField("extraServices", "Finishing", ["Gloss Lamination", "Matte Lamination", "UV Spot"]),
  ];
}

/** Category 5: Invoice and receipt books. */
export function invoiceBookFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_INVOICE_SIZES),
    ...selectWithCustom({
      key: "copyType",
      label: "Copy Type",
      options: [
        "Single Copy (Normal Paper)",
        "Duplicate (2 Copies - NCR)",
        "Triplicate (3 Copies - NCR)",
      ],
      required: true,
    }),
    ...selectWithCustom({
      key: "setsPerBook",
      label: "Sets per Book",
      options: ["50 Sets", "100 Sets"],
      required: true,
    }),
    selectField("gsm", "Paper Weight", ["55 GSM NCR", "60 GSM", "70 GSM", "80 GSM"], { required: true }),
    selectField("colorMode", "Color Mode", ["Black & White", "Two Color", "Full Color"], { required: true }),
    selectField("serialNumbering", "Serial Numbering", ["With Serial Numbering", "Without Numbering"]),
    ...selectWithCustom({
      key: "bindingStyle",
      label: "Binding",
      options: ["Pad Gluing", "Pin-Stitch Book"],
      required: true,
    }),
  ];
}

/** General-purpose catalog for "Custom Printing" and any unmapped service. */
export function customPrintFields(): PrintingFieldConfig[] {
  return [
    ...baseOrderFields(),
    ...createSizeFields(PAKISTAN_FLAT_SIZES),
    ...selectWithCustom({
      key: "paperType",
      label: "Paper Type",
      options: PAKISTAN_ALL_PAPERS,
      required: false,
    }),
    selectField("gsm", "Paper Weight", PAKISTAN_ALL_GSMS),
    selectField("colorMode", "Color Mode", ["Black & White", "Two Color", "Full Color", "Spot Color"]),
    selectField("sides", "Print Sides", ["Single-sided", "Double-sided"]),
    numberField("pageCount", "Total Pages", { min: 1, max: 10000, integer: true }),
    ...selectWithCustom({
      key: "bindingStyle",
      label: "Binding Style",
      options: ["Center Pin-Stitch", "Spiral / Wire-O", "Gum / Perfect Binding", "Hardcover Binding", "Pad Gluing"],
      required: false,
    }),
    multiField("extraServices", "Finishing", PAKISTAN_FINISHES),
  ];
}

/* -------------------------------------------------------------------------- */
/* Service-to-category mapping and registry                                   */
/* -------------------------------------------------------------------------- */

const categoryBuilders: Readonly<Record<string, () => PrintingFieldConfig[]>> = {
  "register-printing": boundBooksFields,
  "book-binding": boundBooksFields,
  "notebook-and-diary-printing": boundBooksFields,
  "book-printing": boundBooksFields,
  "poster-printing": flatSheetsFields,
  "title-and-cover-printing": flatSheetsFields,
  "file-and-document-printing": flatSheetsFields,
  "bulk-printing": flatSheetsFields,
  "lamination-services": flatSheetsFields,
  "cutting-and-trimming": flatSheetsFields,
  "calendar-printing": calendarFields,
  "sticker-and-label-printing": stickerFields,
  "invoice-and-receipt-books": invoiceBookFields,
  "custom-printing": customPrintFields,
};

export type PrintingServiceCategory =
  | "bound_books"
  | "flat_sheets"
  | "calendar"
  | "sticker"
  | "invoice_books"
  | "custom";

const serviceCategories: Readonly<Record<string, PrintingServiceCategory>> = {
  "register-printing": "bound_books",
  "book-binding": "bound_books",
  "notebook-and-diary-printing": "bound_books",
  "book-printing": "bound_books",
  "poster-printing": "flat_sheets",
  "title-and-cover-printing": "flat_sheets",
  "file-and-document-printing": "flat_sheets",
  "bulk-printing": "flat_sheets",
  "lamination-services": "flat_sheets",
  "cutting-and-trimming": "flat_sheets",
  "calendar-printing": "calendar",
  "sticker-and-label-printing": "sticker",
  "invoice-and-receipt-books": "invoice_books",
  "custom-printing": "custom",
};

export function getPrintingServiceCategory(key: string): PrintingServiceCategory {
  return serviceCategories[key] ?? "custom";
}

/**
 * Category-aligned finishing options. Used by the reorder flow and any UI that
 * needs the finishing list for a service title.
 */
export const finishByService: Readonly<Record<string, readonly string[]>> = {
  "Register Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Foil Stamping"],
  "Book Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Foil Stamping"],
  "Book Binding": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Foil Stamping"],
  "Notebook & Diary Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Foil Stamping"],
  "Title & Cover Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Cutting"],
  "File & Document Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Cutting"],
  "Poster Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Cutting"],
  "Bulk Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot", "Cutting"],
  "Calendar Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot"],
  "Sticker & Label Printing": ["Gloss Lamination", "Matte Lamination", "UV Spot"],
  "Invoice & Receipt Books": [],
  "Lamination Services": ["Gloss Lamination", "Matte Lamination"],
  "Cutting & Trimming": ["Cutting"],
  "Custom Printing": PAKISTAN_FINISHES,
};

export function getFinishesForService(service: string): readonly string[] {
  return finishByService[service] ?? [];
}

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

const additionalServiceSources: readonly PrintingServiceSource[] = [
  { title: "Book Printing", slug: "book-printing", isActive: true },
];

const serviceSources = [...services, customPrintService, ...additionalServiceSources];

/**
 * The registry derives service identity and labels only from NF Printers'
 * existing catalog. Each service is mapped to a category builder so fields are
 * defined once and reused. New per-service rules belong here; schemas, prompts,
 * and UI stay generic.
 */
export function createPrintingServiceRegistry(
  sources: readonly PrintingServiceSource[],
  fieldConfig: Readonly<Record<string, PrintingServiceFieldConfig>> = {},
): readonly PrintingServiceConfig[] {
  return sources.map((service) => {
    const key = serviceKey(service.title, service.slug);
    const configured = fieldConfig[key];
    const builder = categoryBuilders[key] ?? customPrintFields;
    return {
      key,
      label: service.title,
      enabled: service.isActive !== false,
      fields: configured?.fields ?? builder(),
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

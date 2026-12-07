import type {
  PrintingFieldKey,
  PrintingServiceConfig,
} from "@/lib/printing/requirement-config";

export type RequirementRuleViolation = {
  fieldKey: PrintingFieldKey;
  message: string;
};

function textValue(values: Record<string, unknown>, key: PrintingFieldKey) {
  const value = values[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * Cheap, deterministic cross-field checks. They run before any AI review and
 * only reject genuine conflicts, so incomplete-but-valid requests still reach
 * the clarification stage.
 */
export function checkRequirementRules(
  values: Record<string, unknown>,
  service: PrintingServiceConfig,
  extraServiceOptions: Record<string, string>,
): RequirementRuleViolation[] {
  const violations: RequirementRuleViolation[] = [];
  const sides = textValue(values, "sides");
  const colorCount = textValue(values, "colorCount");
  const colorMode = textValue(values, "colorMode");
  const size = textValue(values, "size");

  if (sides && service.allowedSides && !service.allowedSides.includes(sides)) {
    violations.push({
      fieldKey: "sides",
      message: `${service.label} does not support ${sides.toLowerCase()} printing.`,
    });
  }

  if (
    colorCount &&
    service.allowedColorCounts &&
    !service.allowedColorCounts.includes(colorCount)
  ) {
    violations.push({
      fieldKey: "colorCount",
      message: `${service.label} does not support ${colorCount} colors.`,
    });
  }

  if (colorMode === "Black & White" && colorCount && colorCount !== "1") {
    violations.push({
      fieldKey: "colorCount",
      message: "Black and white printing must use a single color.",
    });
  }

  if (
    (colorMode === "Two Color (CMYK)" || colorMode === "Two Color") &&
    colorCount &&
    colorCount !== "2"
  ) {
    violations.push({
      fieldKey: "colorCount",
      message: "Two-color printing must use exactly two colors.",
    });
  }

  if (
    size &&
    size !== "Custom" &&
    (values.width !== undefined || values.height !== undefined)
  ) {
    violations.push({
      fieldKey: "size",
      message: "Custom width and height are only valid with a custom size.",
    });
  }

  if (size && size !== "Custom" && values.sizeUnit !== undefined) {
    violations.push({
      fieldKey: "sizeUnit",
      message: "A measurement unit is only valid with a custom size.",
    });
  }

  const extraField = [...service.fields, ...service.extraFields].find(
    (field) => field.key === "extraServices",
  );
  const selectedExtraServices = Array.isArray(values.extraServices)
    ? values.extraServices.filter(
        (value): value is string => typeof value === "string",
      )
    : [];

  for (const [extraService, subOption] of Object.entries(extraServiceOptions)) {
    if (
      !selectedExtraServices.includes(extraService) ||
      !extraField?.subOptions?.[extraService]?.includes(subOption)
    ) {
      violations.push({
        fieldKey: "extraServices",
        message: "Choose available options for the selected extra services.",
      });
      break;
    }
  }

  return violations;
}

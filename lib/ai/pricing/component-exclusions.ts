import { getFinishesForService } from "@/lib/printing/requirement-config";

const negationPrefix = String.raw`(?:no|without|skip|exclude|excluding|don't\s+need|do\s+not\s+need|doesn't\s+need|does\s+not\s+need|not\s+needed|not\s+required)`;
const negationSuffix = String.raw`(?:not\s+needed|not\s+required|unnecessary)`;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function finishTerms(label: string) {
  const normalized = label.toLowerCase().trim();
  if (normalized === "lamination") return ["lamination", "laminate", "laminating", "laminated"];
  return [normalized];
}

function explicitlyNegated(label: string, notes: string) {
  const terms = finishTerms(label).map(escapeRegExp).join("|");
  const boundedSpace = String.raw`[^.!?;]{0,60}`;
  return new RegExp(`\\b${negationPrefix}${boundedSpace}\\b(?:${terms})\\b`, "i").test(notes) ||
    new RegExp(`\\b(?:${terms})\\b${boundedSpace}\\b${negationSuffix}\\b`, "i").test(notes);
}

export function mentionsFinish(text: string, label: string) {
  const terms = finishTerms(label).map(escapeRegExp).join("|");
  return new RegExp(`\\b(?:${terms})\\b`, "i").test(text);
}

/** Returns configured finishes the customer explicitly declined in free text. */
export function getExplicitlyRejectedFinishes(input: {
  service: string;
  notes: string;
  selectedFinishes: readonly string[];
}) {
  return getFinishesForService(input.service).filter((finish) =>
    !input.selectedFinishes.includes(finish) && explicitlyNegated(finish, input.notes),
  );
}

export function excludeExplicitlyRejectedFinishingComponents<T extends {
  componentKey: string;
  componentLabel: string;
  description: string;
  basis: string;
}>(input: {
  service: string;
  notes: string;
  selectedFinishes: readonly string[];
  components: readonly T[];
}) {
  const excluded = getExplicitlyRejectedFinishes(input);
  if (excluded.length === 0) return [...input.components];

  return input.components.filter((component) => {
    const description = `${component.componentKey} ${component.componentLabel} ${component.description} ${component.basis}`;
    return !excluded.some((finish) => mentionsFinish(description, finish));
  });
}

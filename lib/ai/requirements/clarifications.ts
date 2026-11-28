import type { RequirementAnalysisInput, RequirementAnalysisResult } from "@/lib/ai/requirements/schema";
import { requirementAnalysisInputSchema } from "@/lib/ai/requirements/schema";

export type RequirementClarificationPatch = {
  values: Record<string, unknown>;
  extraServiceOptions: Record<string, string | null>;
  customFieldKeys?: string[];
  confirmedFieldKeys?: string[];
  additionalNotes?: string;
};

type ClarificationTranscriptContext = Pick<RequirementAnalysisResult, "clarificationQuestions" | "findings"> & {
  configuredFieldKeys?: readonly string[];
};

function displayAnswer(value: unknown) {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

export function buildClarificationNotes(
  currentNotes: string,
  patch: RequirementClarificationPatch,
  context?: ClarificationTranscriptContext,
) {
  let notes = currentNotes.trim();
  if (patch.additionalNotes?.trim()) {
    notes = [notes, `Additional customer details: ${patch.additionalNotes.trim()}`].filter(Boolean).join("\n\n");
  }

  const questions = new Map((context?.clarificationQuestions ?? []).map((item) => [item.fieldKey, item.question]));
  const findings = new Map((context?.findings ?? []).map((item) => [item.fieldKey, item.message]));
  const transcript = Object.entries(patch.values)
    .filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && value.length === 0))
    .map(([fieldKey, value]) => {
      const question = questions.get(fieldKey) ?? findings.get(fieldKey) ?? `Please clarify ${fieldKey}.`;
      return `AI asked (${fieldKey}): ${question}\nCustomer answered: ${displayAnswer(value)}`;
    });

  return [...(notes ? [notes] : []), ...transcript].join("\n\n");
}

export function mergeClarificationPatch(
  current: RequirementAnalysisInput,
  patch: RequirementClarificationPatch,
  context?: ClarificationTranscriptContext,
) {
  const values = { ...current.values };
  const configuredFieldKeys = context?.configuredFieldKeys
    ? new Set(context.configuredFieldKeys)
    : undefined;
  for (const [key, value] of Object.entries(patch.values)) {
    // Knowledge-derived requirement keys are stored as a question/answer transcript
    // in additionalNotes, never injected into the configured order field map.
    if (configuredFieldKeys && !configuredFieldKeys.has(key)) continue;
    if (value === null || value === "" || (Array.isArray(value) && value.length === 0)) delete values[key];
    else values[key] = value;
  }
  const extraServiceOptions = { ...current.extraServiceOptions };
  for (const [key, value] of Object.entries(patch.extraServiceOptions)) {
    if (value === null || value === "") delete extraServiceOptions[key];
    else if (typeof value === "string") extraServiceOptions[key] = value;
  }
  const customFieldKeys = new Set(current.customFieldKeys ?? []);
  for (const key of Object.keys(patch.values)) {
    customFieldKeys.delete(key);
  }
  for (const key of patch.customFieldKeys ?? []) {
    customFieldKeys.add(key);
  }
  return requirementAnalysisInputSchema.parse({
    ...current,
    values,
    extraServiceOptions,
    customFieldKeys: [...customFieldKeys],
    additionalNotes: buildClarificationNotes(current.additionalNotes, patch, context),
  });
}

export function getAnsweredFieldKeys(
  patch: RequirementClarificationPatch,
) {
  return [...new Set([
    ...Object.entries(patch.values)
      .filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && value.length === 0))
      .map(([key]) => key),
    ...(Object.keys(patch.extraServiceOptions).length > 0 ? ["extraServices"] : []),
  ])];
}

export function getRequirementAnalysisStatus(
  result: RequirementAnalysisResult,
  clarificationRound: number,
) {
  if (result.readyForNextPhase) return "READY_FOR_NEXT_PHASE" as const;
  if (clarificationRound >= 3) return "NEEDS_REVIEW" as const;
  return "NEEDS_CLARIFICATION" as const;
}

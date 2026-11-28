import { z } from "zod";

const citedFact = z.object({
  text: z.string().trim().min(1).max(600),
  sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
}).strict();

const namedItem = z.object({
  key: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(180),
  role: z.string().trim().min(1).max(500),
  requirement: z.enum(["required", "optional", "conditional", "job_dependent"]),
  condition: z.string().trim().max(400),
  specifications: z.array(citedFact).max(12),
  dependencies: z.array(z.string().trim().min(1).max(100)).max(12),
  units: z.array(z.string().trim().min(1).max(40)).max(12),
  sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
}).strict();

export const serviceKnowledgeSchema = z.object({
  overview: z.string().trim().min(1).max(1200),
  overviewSourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
  productVariants: z.array(citedFact).max(20),
  productionStages: z.array(z.object({
    key: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(180),
    description: z.string().trim().min(1).max(600),
    requirement: z.enum(["required", "optional", "conditional", "job_dependent"]),
    condition: z.string().trim().max(400),
    dependencies: z.array(z.string().trim().min(1).max(100)).max(12),
    equipment: z.array(z.string().trim().min(1).max(180)).max(12),
    sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
  }).strict()).max(30),
  materials: z.array(namedItem).max(30),
  equipment: z.array(namedItem).max(20),
  designAndPrepress: z.array(citedFact).max(20),
  wasteAndQuality: z.array(citedFact).max(20),
  packagingAndDelivery: z.array(citedFact).max(20),
  laborAndMachineCostDrivers: z.array(citedFact).max(20),
  costComponents: z.array(z.object({
    key: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(180),
    basis: z.string().trim().min(1).max(500),
    requirement: z.enum(["required", "optional", "conditional", "job_dependent"]),
    condition: z.string().trim().max(400),
    units: z.array(z.string().trim().min(1).max(40)).max(12),
    dependencies: z.array(z.string().trim().min(1).max(100)).max(12),
    sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
  }).strict()).max(40),
  estimateInputs: z.array(z.object({
    key: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/),
    label: z.string().trim().min(1).max(180),
    reason: z.string().trim().min(1).max(400),
    requirement: z.enum(["required", "conditional"]),
    condition: z.string().trim().max(400),
    configuredFieldKey: z.string().trim().min(1).max(80).nullable(),
    question: z.string().trim().min(1).max(400),
    appliesToComponentKeys: z.array(z.string().trim().min(1).max(100)).max(20),
    sourceUrls: z.array(z.string().url().max(1000)).min(1).max(8),
  }).strict()).max(30).default([]),
  rateCandidates: z.array(z.object({
    category: z.enum(["paper", "printing", "binding", "lamination", "cutting", "other_finishing"]),
    item: z.string().trim().min(1).max(160),
    specifications: z.record(z.string().trim().min(1).max(80), z.union([z.string().trim().max(160), z.number().finite()])).optional().default({}),
    amount: z.number().finite().positive().max(1_000_000_000_000),
    currency: z.string().trim().regex(/^[A-Z]{3}$/),
    unit: z.enum(["kg", "ream", "sheet", "copy", "page", "m2", "job", "meter", "pack", "set"]),
    confidence: z.enum(["low", "medium", "high"]),
    locationMatch: z.enum(["city", "country", "broader_region"]),
    locationNote: z.string().trim().max(240),
    sourceUrl: z.string().url().max(1000),
    evidence: z.string().trim().min(1).max(500),
  }).strict()).max(20),
  rateRanges: z.array(z.object({
    category: z.enum(["paper", "printing", "binding", "lamination", "cutting", "other_finishing"]),
    item: z.string().trim().min(1).max(160),
    specifications: z.record(z.string().trim().min(1).max(80), z.union([z.string().trim().max(160), z.number().finite()])).optional().default({}),
    minimumAmount: z.number().finite().positive().max(1_000_000_000_000),
    maximumAmount: z.number().finite().positive().max(1_000_000_000_000),
    currency: z.string().trim().regex(/^[A-Z]{3}$/),
    unit: z.enum(["kg", "ream", "sheet", "copy", "page", "m2", "job", "meter", "pack", "set"]),
    confidence: z.enum(["low", "medium", "high"]),
    locationMatch: z.enum(["city", "country", "broader_region"]),
    locationNote: z.string().trim().max(240),
    sourceUrl: z.string().url().max(1000),
    evidence: z.string().trim().min(1).max(500),
  }).strict().refine((range) => range.maximumAmount >= range.minimumAmount, {
    path: ["maximumAmount"],
    message: "A researched price range maximum must be at least its minimum.",
  })).max(30).default([]),
}).strict();

export type ServiceKnowledge = z.infer<typeof serviceKnowledgeSchema>;

export function keepGroundedKnowledge(value: ServiceKnowledge, groundedUrls: ReadonlySet<string>): ServiceKnowledge {
  const keepUrls = (urls: string[]) => urls.filter((url) => groundedUrls.has(url));
  const keepFact = (fact: z.infer<typeof citedFact>) => ({ ...fact, sourceUrls: keepUrls(fact.sourceUrls) });
  const knowledge: ServiceKnowledge = {
    ...value,
    overviewSourceUrls: keepUrls(value.overviewSourceUrls),
    productVariants: value.productVariants.map(keepFact).filter((fact) => fact.sourceUrls.length > 0),
    productionStages: value.productionStages.flatMap((stage) => {
      const sourceUrls = keepUrls(stage.sourceUrls);
      return sourceUrls.length ? [{ ...stage, sourceUrls }] : [];
    }),
    materials: value.materials.flatMap((item) => {
      const sourceUrls = keepUrls(item.sourceUrls);
      return sourceUrls.length ? [{ ...item, sourceUrls, specifications: item.specifications.map(keepFact) }] : [];
    }),
    equipment: value.equipment.flatMap((item) => {
      const sourceUrls = keepUrls(item.sourceUrls);
      return sourceUrls.length ? [{ ...item, sourceUrls, specifications: item.specifications.map(keepFact) }] : [];
    }),
    designAndPrepress: value.designAndPrepress.map(keepFact).filter((fact) => fact.sourceUrls.length > 0),
    wasteAndQuality: value.wasteAndQuality.map(keepFact).filter((fact) => fact.sourceUrls.length > 0),
    packagingAndDelivery: value.packagingAndDelivery.map(keepFact).filter((fact) => fact.sourceUrls.length > 0),
    laborAndMachineCostDrivers: value.laborAndMachineCostDrivers.map(keepFact).filter((fact) => fact.sourceUrls.length > 0),
    costComponents: value.costComponents.flatMap((item) => {
      const sourceUrls = keepUrls(item.sourceUrls);
      return sourceUrls.length ? [{ ...item, sourceUrls }] : [];
    }),
    estimateInputs: value.estimateInputs.flatMap((item) => {
      const sourceUrls = keepUrls(item.sourceUrls);
      return sourceUrls.length ? [{ ...item, sourceUrls }] : [];
    }),
    rateCandidates: value.rateCandidates.filter((rate) => groundedUrls.has(rate.sourceUrl)),
    rateRanges: value.rateRanges.filter((rate) => groundedUrls.has(rate.sourceUrl)),
  };
  const hasGroundedDetail = knowledge.productionStages.length > 0 || knowledge.materials.length > 0 || knowledge.costComponents.length > 0;
  if (!hasGroundedDetail) throw new Error("Service research did not return grounded production detail.");
  return knowledge;
}

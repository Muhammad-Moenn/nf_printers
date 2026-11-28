import { describe, expect, it } from "vitest";

import { excludeExplicitlyRejectedFinishingComponents } from "@/lib/ai/pricing/component-exclusions";

const components = [
  { componentKey: "printing", componentLabel: "Full-color printing", description: "Print the poster", basis: "Customer asks for full-color printing." },
  { componentKey: "lamination", componentLabel: "Lamination", description: "Gloss lamination", basis: "Suggested for poster durability." },
];

describe("explicitly excluded finishing options", () => {
  it("removes lamination from the poster estimate when the customer says it is not needed", () => {
    const result = excludeExplicitlyRejectedFinishingComponents({
      service: "Poster Printing",
      notes: "We do not need the lamination, because it is a poster not a cover.",
      selectedFinishes: [],
      components,
    });

    expect(result.map((component) => component.componentKey)).toEqual(["printing"]);
  });

  it("keeps a finish explicitly selected in structured customer fields", () => {
    const result = excludeExplicitlyRejectedFinishingComponents({
      service: "Poster Printing",
      notes: "We do not need lamination.",
      selectedFinishes: ["Lamination"],
      components,
    });

    expect(result.map((component) => component.componentKey)).toEqual(["printing", "lamination"]);
  });

  it("leaves the estimate components unchanged when no finish is explicitly rejected", () => {
    expect(excludeExplicitlyRejectedFinishingComponents({
      service: "Poster Printing",
      notes: "Print 300 posters in Multan.",
      selectedFinishes: [],
      components,
    })).toEqual(components);
  });
});

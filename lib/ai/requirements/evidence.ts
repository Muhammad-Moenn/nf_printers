export function normalizeEvidenceText(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function containsEvidence(source: string, evidence: string) {
  const normalizedSource = normalizeEvidenceText(source);
  const normalizedExcerpt = normalizeEvidenceText(evidence);
  return normalizedExcerpt.length >= 2 && normalizedSource.includes(normalizedExcerpt);
}

/**
 * Collects every source URL that a researched knowledge payload may cite.
 * Generated components may only reuse these URLs as evidence.
 */
export function collectKnowledgeSourceUrls(value: unknown): Set<string> {
  const urls = new Set<string>();
  const visit = (item: unknown) => {
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (!item || typeof item !== "object") return;
    for (const [key, nested] of Object.entries(item)) {
      if (key === "sourceUrls" && Array.isArray(nested)) {
        nested.forEach((url) => {
          if (typeof url === "string") urls.add(url);
        });
      } else {
        visit(nested);
      }
    }
  };
  visit(value);
  return urls;
}

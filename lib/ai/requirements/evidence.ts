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

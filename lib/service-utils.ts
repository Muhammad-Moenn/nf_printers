import type { ServiceProps } from "@/data/services";

export function normalizeServiceKey(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export function getServiceSlug(
  service: Pick<ServiceProps, "slug" | "link" | "title">,
): string {
  if (service.slug) return service.slug;

  const linkSlug = service.link?.match(/\/services\/([^/?#]+)/)?.[1];
  return linkSlug ?? normalizeServiceKey(service.title);
}

export function findServiceBySlug(
  catalog: readonly ServiceProps[],
  slug: string,
): ServiceProps | undefined {
  const normalizedSlug = normalizeServiceKey(slug);

  return catalog.find(
    (service) => normalizeServiceKey(getServiceSlug(service)) === normalizedSlug,
  );
}

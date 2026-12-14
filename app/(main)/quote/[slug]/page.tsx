import { notFound, redirect } from "next/navigation";

import { services } from "@/data/services";
import { getPublicServiceCatalog } from "@/lib/data/services";
import { findServiceBySlug, getServiceSlug } from "@/lib/service-utils";

type QuoteRedirectProps = {
  params: Promise<{ slug: string }>;
};

export default async function QuoteRedirect({ params }: QuoteRedirectProps) {
  const { slug } = await params;

  const catalog = await getPublicServiceCatalog();
  const service =
    findServiceBySlug(catalog, slug) ?? findServiceBySlug(services, slug);

  if (!service) notFound();

  const serviceKey = service.slug ?? getServiceSlug(service);
  const searchParams = new URLSearchParams({ service: serviceKey });

  redirect(`/quote?${searchParams.toString()}`);
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import ServiceDetailPage from "@/components/service-detail-page";
import { services } from "@/data/services";
import { getPublicServiceCatalog } from "@/lib/data/services";
import { findServiceBySlug } from "@/lib/service-utils";

type ServiceDetailRouteProps = {
  params: Promise<{ slug: string }>;
};

async function getService(slug: string) {
  const catalog = await getPublicServiceCatalog();
  return findServiceBySlug(catalog, slug) ?? findServiceBySlug(services, slug);
}

export async function generateMetadata({
  params,
}: ServiceDetailRouteProps): Promise<Metadata> {
  const { slug } = await params;
  const service = await getService(slug);

  if (!service) return {};

  return {
    title: service.title,
    description: service.description,
  };
}

export default async function ServiceDetailRoute({
  params,
}: ServiceDetailRouteProps) {
  const { slug } = await params;

  const service = await getService(slug);
  if (!service) notFound();

  return <ServiceDetailPage service={service} />;
}

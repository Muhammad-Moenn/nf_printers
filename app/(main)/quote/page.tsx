import type { Metadata } from "next";
import { getTranslations } from "@/lib/i18n/server";

import PublicQuotePage from "@/components/public-quote-page";

type QuotePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("quotePage");

  return {
    title: t("meta_title"),
    description: t("meta_description"),
  };
}

export default async function QuotePage({ searchParams }: QuotePageProps) {
  const query = await searchParams;

  const requested = query.service;
  const initialService = Array.isArray(requested) ? requested[0] ?? "" : requested ?? "";

  return <PublicQuotePage initialService={initialService} />;
}

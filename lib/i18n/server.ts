import "server-only";

import { createTranslator, type Translator } from "./core";

type TranslationsInput =
  | string
  | {
      locale?: string;
      namespace?: string;
    }
  | undefined;

function resolveNamespace(input: TranslationsInput): string {
  if (typeof input === "string") return input;
  return input?.namespace ?? "";
}

/**
 * English-only replacement for next-intl's server API. The signature stays
 * async to match the previous call sites (they already `await`).
 */
export async function getTranslations(
  input?: TranslationsInput,
): Promise<Translator> {
  return createTranslator(resolveNamespace(input));
}

export async function getLocale(): Promise<string> {
  return "en";
}

export function setRequestLocale(_locale?: string): void {
  // No-op: the application is English-only and has no request locale.
}

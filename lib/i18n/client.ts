import { createTranslator, type Translator } from "./core";

/**
 * English-only replacement for next-intl's translation API. These helpers run
 * in both Server and Client Components because they only read the bundled,
 * static English messages and never touch React context or browser APIs.
 */
export function useTranslations(namespace?: string): Translator {
  return createTranslator(namespace ?? "");
}

export function useLocale(): string {
  return "en";
}

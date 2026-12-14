import en from "@/messages/en.json";

/**
 * Static English messages. The application is English-only, so the content is
 * bundled at build time instead of being resolved from a locale at runtime.
 */
export const messages: Record<string, unknown> = en;

export type TranslationValues = Record<
  string,
  string | number | boolean | null | undefined
>;

export type Translator = {
  (key: string, values?: TranslationValues): string;
  raw: (key: string) => unknown;
  has: (key: string) => boolean;
};

function resolvePath(namespace: string, key: string): unknown {
  const fullPath = namespace ? `${namespace}.${key}` : key;
  let current: unknown = messages;

  for (const segment of fullPath.split(".")) {
    if (
      current !== null &&
      typeof current === "object" &&
      segment in (current as Record<string, unknown>)
    ) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }

  return current;
}

function interpolate(template: string, values?: TranslationValues): string {
  if (!values) return template;

  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name] ?? "") : match,
  );
}

export function createTranslator(namespace: string): Translator {
  const translate = ((key: string, values?: TranslationValues) => {
    const value = resolvePath(namespace, key);
    return typeof value === "string" ? interpolate(value, values) : key;
  }) as Translator;

  translate.raw = (key: string) => resolvePath(namespace, key);
  translate.has = (key: string) => resolvePath(namespace, key) !== undefined;

  return translate;
}

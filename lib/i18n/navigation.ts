export { default as Link } from "next/link";
export { usePathname, useRouter } from "next/navigation";
import { redirect as nextRedirect } from "next/navigation";

type RedirectInput = string | { href: string; locale?: string };

/**
 * English-only navigation redirect. Accepts either a plain href or the legacy
 * `{ href, locale }` object that was used with next-intl; the locale is
 * ignored because there is a single language and no locale segment.
 */
export function redirect(input: RedirectInput): never {
  return nextRedirect(typeof input === "string" ? input : input.href);
}

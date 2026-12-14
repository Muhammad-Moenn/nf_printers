import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_ROUTE = /\/(admin-dashboard|user-dashboard)(\/|$)/;
const AUTH_ROUTE = /\/(sign-in|sign-up|forgot-password)(\/|$)/;

// API routes that require a signed-in user. Role checks (e.g. ADMIN) still
// happen inside each route/action because middleware cannot query the database.
// Public endpoints (contact, Clerk webhooks, auth/me) are intentionally absent.
const PROTECTED_API =
  /^\/api\/(admin-message|user-message|orders|user|pricing|uploadthing\/delete)(\/|$)/;

function unauthorizedResponse() {
  return NextResponse.json(
    { error: "Unauthorized" },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

export default clerkMiddleware(async (auth, request: NextRequest) => {
  const { pathname } = request.nextUrl;
  const isServerAction =
    request.method === "POST" && request.headers.has("next-action");

  if (PROTECTED_ROUTE.test(pathname)) {
    const { userId } = await auth();
    if (!userId) {
      // Server actions cannot be redirected to a sign-in page without breaking
      // the action protocol, so reject them with 401 instead of skipping the
      // auth check. Actions still verify the session themselves because the
      // action ID (not the POST path) identifies what is executed.
      if (isServerAction) {
        return unauthorizedResponse();
      }

      const signInUrl = new URL("/sign-in", request.url);
      signInUrl.searchParams.set("redirect_url", request.url);
      return NextResponse.redirect(signInUrl);
    }
  }

  if (PROTECTED_API.test(pathname)) {
    const { userId } = await auth();
    if (!userId) {
      return unauthorizedResponse();
    }
  }

  if (AUTH_ROUTE.test(pathname) && !isServerAction) {
    const { userId } = await auth();
    if (userId) {
      return NextResponse.redirect(new URL("/user-dashboard", request.url));
    }
  }
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4|webm|ogv|ogg|mp3|wav|m4a|mov)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};

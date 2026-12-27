import { NextResponse, type NextRequest } from 'next/server';
import { ORGANIZER_CALLBACK_HEADER } from '@/auth/callback-url';
import { SIGNUP_PATH_HEADER } from '@/lib/signup-path';

/**
 * Tells pages which address was asked for. A page or layout in the App Router
 * can't read that itself, so it goes in a request header, a different one for
 * each part of the site:
 *
 * - `/app` pages get `ORGANIZER_CALLBACK_HEADER`, where sign-in returns to
 *   (`requireOrganizerSession` in src/auth/session.ts).
 * - `/s/...` pages get `SIGNUP_PATH_HEADER`, without the query, since an edit
 *   link's query is its token. They don't get the organizer header, so a
 *   public page has no say in where sign-in leads.
 *
 * `set` replaces whatever the visitor sent under the same name. The rest of
 * the request's headers go on to the page as they came.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/s/')) {
    headers.set(SIGNUP_PATH_HEADER, pathname);
  } else if (pathname === '/app' || pathname.startsWith('/app/')) {
    headers.set(ORGANIZER_CALLBACK_HEADER, organizerCallbackPath(request));
  }
  return NextResponse.next({ request: { headers } });
}

/** The path and query of the organizer page asked for, to come back to after sign-in. */
export function organizerCallbackPath(request: NextRequest): string {
  const { pathname, search } = request.nextUrl;
  return `${pathname}${search}`;
}

// Next reads this from the source without running it, so it has to stay a
// plain literal: no constants, no template strings. `*` also matches `/app`
// itself; `+` needs something after `/s/`.
export const config = {
  matcher: ['/app/:path*', '/s/:path+'],
};

'use client';

import type { ReactNode } from 'react';
import { emitLandingCtaClicked } from './landingCtaTelemetry';

/**
 * A plain <a>, not next/link: New signup is under another root layout
 * ((organizer)/app), so this ends in a full page load anyway, and next/link
 * would first have the page rendered for the client router (always for a
 * `?ref=` href, whose prefetch is stored without its query), recording
 * `signup.draft_started` twice. The click's beacon (`sendTelemetryBeacon`)
 * outlives the page.
 */
export function StartSignupCta({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a href={href} className={className} onClick={() => emitLandingCtaClicked('start_signup')}>
      {children}
    </a>
  );
}

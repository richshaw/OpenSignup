import { RootShell, rootMetadata, rootViewport } from '../root-shell';

export const metadata = rootMetadata;
export const viewport = rootViewport;

/**
 * The root layout for the home page in English, and the help and legal
 * pages, which aren't translated yet. The home page in each other language
 * has a root layout of its own (`../(home)/localized-home.tsx`). Nothing here
 * may read the request, because help and legal are prerendered
 * (`force-static` in their own layouts).
 */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <RootShell lang="en">{children}</RootShell>;
}

import { homeMetadataAt, LocalizedHomePage } from '../localized-home';

// On each request, as the page is: the build doesn't know the e2e run's languages.
export function generateMetadata() {
  return homeMetadataAt('sv');
}

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string | string[] }>;
}) {
  return <LocalizedHomePage code="sv" searchParams={searchParams} />;
}

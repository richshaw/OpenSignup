import { helpIndexMetadataAt, LocalizedHelpIndex } from '../../localized-help';

// On each request, as the page is: the build doesn't know the e2e run's languages.
export function generateMetadata() {
  return helpIndexMetadataAt('sv');
}

export default function Page() {
  return <LocalizedHelpIndex code="sv" />;
}

import { HelpIndex, helpIndexMetadata } from '@/help/index-page';

export const metadata = helpIndexMetadata('en');

export default function HelpIndexPage() {
  return <HelpIndex locale="en" />;
}

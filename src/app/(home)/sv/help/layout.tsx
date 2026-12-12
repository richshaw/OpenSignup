import { HelpLayout } from '../../localized-help';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <HelpLayout code="sv">{children}</HelpLayout>;
}

import { HelpLayout } from '../../localized-help';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <HelpLayout code="de">{children}</HelpLayout>;
}

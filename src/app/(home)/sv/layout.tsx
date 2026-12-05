import { rootMetadata, rootViewport } from '../../root-shell';
import { HomeLayout } from '../language-layout';

export const metadata = rootMetadata;
export const viewport = rootViewport;

export default function Layout({ children }: { children: React.ReactNode }) {
  return <HomeLayout code="sv">{children}</HomeLayout>;
}

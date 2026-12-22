import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Portal do Parceiro',
});

export default function ParceiroLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

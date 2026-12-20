import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Comunicado Oficial',
});

export default function ComunicadoLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

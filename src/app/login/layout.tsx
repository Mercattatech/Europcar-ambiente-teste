import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Acesso à Conta',
});

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

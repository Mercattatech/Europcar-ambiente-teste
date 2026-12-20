import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Recuperar Senha',
});

export default function EsqueciSenhaLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

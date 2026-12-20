import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Redefinir Senha',
});

export default function ResetSenhaLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Pagamento de Reserva',
});

export default function PagarLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

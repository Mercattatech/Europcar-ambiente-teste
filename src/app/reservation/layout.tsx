import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Consulta de Reservas',
  follow: true,
});

export default function ReservationLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Minhas Reservas',
});

export default function ReservasLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

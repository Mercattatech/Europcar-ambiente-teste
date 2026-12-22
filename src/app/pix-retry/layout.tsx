import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Pagamento PIX',
});

export default function PixRetryLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

import type { Metadata } from 'next';
import { buildPrivatePageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPrivatePageMetadata({
  title: 'Check-in Online',
});

export default function CheckinLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

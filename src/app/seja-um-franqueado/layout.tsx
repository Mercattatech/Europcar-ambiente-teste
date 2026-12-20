import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/metadata';

export const metadata: Metadata = buildPageMetadata({
  title: 'Seja um franqueado Europcar | Expansão 2030 — Europcar Brasil',
  description:
    'Abra uma franquia Europcar e entre em uma rede global de mobilidade presente em mais de 140 países. Simule a rentabilidade e fale com a expansão.',
  path: '/seja-um-franqueado',
});

export default function SejaUmFranqueadoLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

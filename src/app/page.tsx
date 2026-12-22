import type { Metadata } from 'next';
import HomeClient from '@/components/home/HomeClient';
import {
  DEFAULT_OG_DESCRIPTION,
  DEFAULT_OG_TITLE,
  buildPageMetadata,
} from '@/lib/seo/metadata';

export const metadata: Metadata = buildPageMetadata({
  title: DEFAULT_OG_TITLE,
  description: DEFAULT_OG_DESCRIPTION,
  ogTitle: DEFAULT_OG_TITLE,
  ogDescription: DEFAULT_OG_DESCRIPTION,
  path: '/',
  locale: 'pt-BR',
  alternatesLanguages: {
    'pt-BR': '/',
    en: '/en',
    es: '/es',
    'x-default': '/',
  },
});

export default function HomePage() {
  return <HomeClient />;
}

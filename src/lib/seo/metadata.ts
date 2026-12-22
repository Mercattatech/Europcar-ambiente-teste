import type { Metadata } from 'next';
import { FACEBOOK_APP_ID, SITE_CANONICAL_URL, getAbsoluteCanonicalUrl } from './config';

export { FACEBOOK_APP_ID };

export const SITE_NAME = 'Europcar Brasil';
export const DEFAULT_OG_TITLE = 'Aluguel de Carros no Brasil e Exterior | Europcar';
export const DEFAULT_OG_DESCRIPTION =
  'Alugue seu carro no Brasil, na Europa e em outros destinos internacionais. Reserve pelo site oficial da Europcar Brasil.';
export const DEFAULT_OG_IMAGE_PATH = '/og-europcar-brasil.jpg';
export const DEFAULT_OG_IMAGE_URL = getAbsoluteCanonicalUrl(DEFAULT_OG_IMAGE_PATH);
export const DEFAULT_OG_IMAGE_WIDTH = 1200;
export const DEFAULT_OG_IMAGE_HEIGHT = 630;
export const DEFAULT_OG_IMAGE_TYPE = 'image/jpeg';
export const DEFAULT_OG_IMAGE_ALT = 'Aluguel de veículos Europcar Brasil';

export interface OgImageDescriptor {
  url: string;
  secureUrl?: string;
  width?: number;
  height?: number;
  type?: string;
  alt: string;
}

export const DEFAULT_OG_IMAGE_DESCRIPTOR: OgImageDescriptor = {
  url: DEFAULT_OG_IMAGE_URL,
  secureUrl: DEFAULT_OG_IMAGE_URL,
  width: DEFAULT_OG_IMAGE_WIDTH,
  height: DEFAULT_OG_IMAGE_HEIGHT,
  type: DEFAULT_OG_IMAGE_TYPE,
  alt: DEFAULT_OG_IMAGE_ALT,
};

export interface BuildPageMetadataOptions {
  title: string;
  description: string;
  path: string;
  locale?: 'pt-BR' | 'en' | 'es';
  indexable?: boolean;
  follow?: boolean;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  ogImageAlt?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  ogImageType?: string;
  alternatesLanguages?: Record<string, string>;
  type?: 'website' | 'article';
  publishedTime?: string;
  modifiedTime?: string;
}

export interface BuildPrivatePageMetadataOptions {
  title: string;
  description?: string;
  follow?: boolean;
}

const OG_LOCALE_MAP: Record<string, string> = {
  'pt-BR': 'pt_BR',
  en: 'en_US',
  es: 'es_ES',
};

function inferImageMimeType(url: string): string | undefined {
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return undefined;
}

function isBlockedGenericImageHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'images.unsplash.com' || host.endsWith('.unsplash.com');
}

export function resolveOgImage(opts?: {
  ogImage?: string;
  ogImageAlt?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  ogImageType?: string;
}): OgImageDescriptor {
  const fallbackAlt = opts?.ogImageAlt?.trim() || DEFAULT_OG_IMAGE_ALT;
  const raw = opts?.ogImage?.trim();

  if (!raw) {
    return {
      ...DEFAULT_OG_IMAGE_DESCRIPTOR,
      alt: fallbackAlt,
    };
  }

  let resolvedUrl: string | null = null;
  if (raw.startsWith('/')) {
    if (!raw.startsWith('//')) {
      resolvedUrl = getAbsoluteCanonicalUrl(raw);
    }
  } else {
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !isBlockedGenericImageHost(parsed.hostname)
      ) {
        resolvedUrl = parsed.toString();
      }
    } catch {
      resolvedUrl = null;
    }
  }

  if (!resolvedUrl) {
    return {
      ...DEFAULT_OG_IMAGE_DESCRIPTOR,
      alt: fallbackAlt,
    };
  }

  const isDefaultImage = resolvedUrl === DEFAULT_OG_IMAGE_URL;
  const width = opts?.ogImageWidth ?? (isDefaultImage ? DEFAULT_OG_IMAGE_WIDTH : undefined);
  const height = opts?.ogImageHeight ?? (isDefaultImage ? DEFAULT_OG_IMAGE_HEIGHT : undefined);
  const type =
    opts?.ogImageType ||
    inferImageMimeType(resolvedUrl) ||
    (isDefaultImage ? DEFAULT_OG_IMAGE_TYPE : undefined);

  return {
    url: resolvedUrl,
    ...(resolvedUrl.startsWith('https://') ? { secureUrl: resolvedUrl } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(type ? { type } : {}),
    alt: fallbackAlt,
  };
}

export function buildPageMetadata(opts: BuildPageMetadataOptions): Metadata {
  const canonical = getAbsoluteCanonicalUrl(opts.path);
  const indexable = opts.indexable !== false;
  const follow = opts.follow !== false;
  const locale = opts.locale || 'pt-BR';
  const resolvedOgTitle = opts.ogTitle || opts.title;
  const resolvedOgDescription = opts.ogDescription || opts.description;
  const resolvedImage = resolveOgImage({
    ogImage: opts.ogImage,
    ogImageAlt: opts.ogImageAlt,
    ogImageWidth: opts.ogImageWidth,
    ogImageHeight: opts.ogImageHeight,
    ogImageType: opts.ogImageType,
  });

  const languages: Record<string, string> | undefined = opts.alternatesLanguages
    ? Object.fromEntries(
        Object.entries(opts.alternatesLanguages).map(([lang, p]) => [
          lang,
          p.startsWith('http') ? p : getAbsoluteCanonicalUrl(p),
        ])
      )
    : undefined;

  return {
    metadataBase: new URL(SITE_CANONICAL_URL),
    title: opts.title,
    description: opts.description,
    alternates: {
      canonical,
      ...(languages ? { languages } : {}),
    },
    robots: {
      index: indexable,
      follow,
      googleBot: {
        index: indexable,
        follow,
      },
    },
    openGraph: {
      title: resolvedOgTitle,
      description: resolvedOgDescription,
      url: canonical,
      siteName: SITE_NAME,
      locale: OG_LOCALE_MAP[locale] || 'pt_BR',
      type: opts.type || 'website',
      images: [resolvedImage],
      ...(opts.publishedTime ? { publishedTime: opts.publishedTime } : {}),
      ...(opts.modifiedTime ? { modifiedTime: opts.modifiedTime } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: resolvedOgTitle,
      description: resolvedOgDescription,
      images: [{ url: resolvedImage.url, alt: resolvedImage.alt }],
    },
    ...(FACEBOOK_APP_ID ? { facebook: { appId: FACEBOOK_APP_ID } } : {}),
  };
}

export function buildPrivatePageMetadata(opts: BuildPrivatePageMetadataOptions): Metadata {
  const follow = opts.follow ?? false;
  const safeDescription = opts.description || DEFAULT_OG_DESCRIPTION;

  return {
    metadataBase: new URL(SITE_CANONICAL_URL),
    title: opts.title,
    description: safeDescription,
    robots: {
      index: false,
      follow,
      nocache: true,
      googleBot: {
        index: false,
        follow,
        noimageindex: true,
      },
    },
    openGraph: {
      type: 'website',
      url: getAbsoluteCanonicalUrl('/'),
      siteName: SITE_NAME,
      locale: 'pt_BR',
      title: DEFAULT_OG_TITLE,
      description: DEFAULT_OG_DESCRIPTION,
      images: [DEFAULT_OG_IMAGE_DESCRIPTOR],
    },
    twitter: {
      card: 'summary_large_image',
      title: DEFAULT_OG_TITLE,
      description: DEFAULT_OG_DESCRIPTION,
      images: [{ url: DEFAULT_OG_IMAGE_DESCRIPTOR.url, alt: DEFAULT_OG_IMAGE_DESCRIPTOR.alt }],
    },
    ...(FACEBOOK_APP_ID ? { facebook: { appId: FACEBOOK_APP_ID } } : {}),
  };
}

export const DEFAULT_ROOT_METADATA: Metadata = {
  metadataBase: new URL(SITE_CANONICAL_URL),
  title: {
    default: DEFAULT_OG_TITLE,
    template: '%s | Europcar Brasil',
  },
  description: DEFAULT_OG_DESCRIPTION,
  openGraph: {
    type: 'website',
    url: getAbsoluteCanonicalUrl('/'),
    siteName: SITE_NAME,
    locale: 'pt_BR',
    title: DEFAULT_OG_TITLE,
    description: DEFAULT_OG_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE_DESCRIPTOR],
  },
  twitter: {
    card: 'summary_large_image',
    title: DEFAULT_OG_TITLE,
    description: DEFAULT_OG_DESCRIPTION,
    images: [{ url: DEFAULT_OG_IMAGE_DESCRIPTOR.url, alt: DEFAULT_OG_IMAGE_DESCRIPTOR.alt }],
  },
  ...(FACEBOOK_APP_ID ? { facebook: { appId: FACEBOOK_APP_ID } } : {}),
};

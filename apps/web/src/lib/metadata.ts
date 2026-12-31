import type { Metadata } from 'next';
import { shareImageUrl } from './share-image';
import { SITE_NAME } from './site';

interface PageMetaInput {
  title: string;
  description: string;
  /** Path beginning with "/". Resolved against metadataBase. */
  path: string;
  /** Use the title as-is instead of applying the "%s · OpenReach" template. */
  absoluteTitle?: boolean;
  noIndex?: boolean;
  /** Text for the social image when the title tag is not the best headline. */
  ogTitle?: string;
}

/** Per-page metadata: title, description, canonical, Open Graph and Twitter tags. */
export function pageMeta({ title, description, path, absoluteTitle, noIndex, ogTitle }: PageMetaInput): Metadata {
  const socialTitle = absoluteTitle ? title : `${title} · ${SITE_NAME}`;
  const images = [{ url: shareImageUrl(ogTitle ?? title, path), width: 1200, height: 630, alt: ogTitle ?? title }];

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    // English only for now: each page is its own en and x-default alternate. Translations add languages here.
    alternates: { canonical: path, languages: { en: path, 'x-default': path } },
    robots: noIndex ? { index: false, follow: true } : undefined,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en',
      title: socialTitle,
      description,
      url: path,
      images,
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: images.map((image) => image.url),
    },
  };
}

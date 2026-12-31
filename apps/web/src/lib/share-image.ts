import { docPages } from '@/content/docs';
import { features } from '@/content/features';
import { glossary, glossaryCategories, whatIs } from '@/content/glossary';
import { glossaryHubTitle, topicTitle } from '@/content/glossary/titles';
import { templatePages } from '@/content/templates';
import { tools } from '@/content/tools';
import { SITE_TITLE } from './site';

/**
 * The headline on every page's social image, by path. /og draws only these, so nobody can put their own words on an
 * OpenReach card. shareImageUrl() fails the build when a page's title is missing here or differs.
 */
const headlines = new Map<string, string>([
  ['/', SITE_TITLE],
  ['/tools', 'Lead Generation Tools, Free and Open Source'],
  ['/features', 'Lead Generation Software Features'],
  ['/pricing', 'Pricing: Free Software, Pay Per Lookup'],
  ['/why-openreach', 'Why OpenReach? Open-Source Lead Generation You Control'],
  ['/docs', 'Docs: Lead Generation Tutorials & API Reference'],
  ['/templates', 'Outreach Email Templates for Sales and Creators'],
  ['/glossary', glossaryHubTitle],
  ['/privacy', 'Privacy (draft)'],
  ['/terms', 'Terms (draft)'],
  ...tools.map((tool) => [`/tools/${tool.slug}`, tool.seoTitle] as const),
  ...features.map((feature) => [`/features/${feature.slug}`, feature.seoTitle] as const),
  ...docPages.map((doc) => [`/docs/${doc.slug}`, doc.seoTitle] as const),
  ...templatePages.map((page) => [`/templates/${page.slug}`, page.seoTitle] as const),
  ...glossaryCategories.map((category) => [`/glossary/topics/${category.id}`, topicTitle(category)] as const),
  ...glossary.map((term) => [`/glossary/${term.slug}`, whatIs(term)] as const),
]);

/** The section label on a page's social image, from its path. */
function sectionOf(path: string): string {
  const first = path.split('/')[1] ?? '';
  return (
    {
      tools: 'Tools',
      features: 'Features',
      docs: path.startsWith('/docs/tutorials') ? 'Tutorial' : 'Docs',
      pricing: 'Pricing',
      glossary: 'Glossary',
      templates: 'Templates',
    }[first] ?? ''
  );
}

const cardOf = (headline: string, path: string) => ({ title: headline.replace(/\s+·\s+OpenReach$/, ''), section: sectionOf(path) });
const key = (title: string, section: string) => `${section}\n${title}`;

const cards = new Set([...headlines].map(([path, headline]) => {
  const { title, section } = cardOf(headline, path);
  return key(title, section);
}));

/** Whether a page of this site has this title and section on its social image. */
export const isShareCard = (title: string, section: string) => cards.has(key(title, section));

/** The address of a page's social image, drawn by /og from its title and section. */
export function shareImageUrl(headline: string, path: string): string {
  if (headlines.get(path) !== headline) throw new Error(`Add "${headline}" for ${path} to the headlines in src/lib/share-image.ts`);
  const { title, section } = cardOf(headline, path);
  const params = new URLSearchParams({ t: title });
  if (section) params.set('s', section);
  return `/og?${params.toString()}`;
}

import { SITE } from '../data/site';

const businessId = `${SITE.url}/#organization`;

export const businessSchema = {
  '@type': 'Bakery',
  '@id': businessId,
  name: SITE.name,
  legalName: SITE.legalName,
  url: `${SITE.url}/`,
  logo: `${SITE.url}/icon-512.png`,
  image: `${SITE.url}/og-image.jpg`,
  telephone: '+1-757-567-0284',
  email: SITE.email,
  description:
    'ServSafe certified, licensed and insured home-based cake shop in Virginia Beach making custom birthday, wedding, novelty and celebration cakes and cupcakes.',
  address: { '@type': 'PostalAddress', addressLocality: SITE.city, addressRegion: SITE.region, addressCountry: 'US' },
  areaServed: SITE.areaServed.map((name) => ({
    '@type': 'City',
    name,
    containedInPlace: { '@type': 'State', name: 'Virginia' },
  })),
  founder: { '@type': 'Person', name: 'Lusheen' },
  sameAs: [SITE.facebook, SITE.instagram],
};

export function pageGraph({ title, description, url, crumb }: { title: string; description: string; url: string; crumb?: string }) {
  const graph: Record<string, unknown>[] = [
    businessSchema,
    { '@type': 'WebSite', '@id': `${SITE.url}/#website`, url: `${SITE.url}/`, name: SITE.name, inLanguage: 'en-US', publisher: { '@id': businessId } },
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, description, inLanguage: 'en-US', isPartOf: { '@id': `${SITE.url}/#website` }, about: { '@id': businessId } },
  ];
  if (crumb) {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE.url}/` },
        { '@type': 'ListItem', position: 2, name: crumb, item: url },
      ],
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

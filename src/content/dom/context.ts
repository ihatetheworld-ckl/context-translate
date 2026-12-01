import type { PageContext } from '@/shared/types';

export function extractPageContext(doc: Document): PageContext {
  const url = doc.location?.href ?? '';
  const domain = doc.location?.hostname ?? '';
  const title = (doc.title || '').trim().slice(0, 140);

  const metaDesc =
    doc
      .querySelector('meta[name="description"], meta[property="og:description"]')
      ?.getAttribute('content')
      ?.trim()
      .slice(0, 240) ?? '';

  const headings: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('h1, h2'))) {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text && text.length >= 3) {
      headings.push(text.slice(0, 90));
    }
    if (headings.length >= 5) break;
  }

  return {
    domain,
    url,
    title,
    description: metaDesc,
    headings,
  };
}

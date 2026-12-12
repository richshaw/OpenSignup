import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HELP_ARTICLES, findHelpArticle } from '@/help/articles';
import { HelpArticlePage, helpArticleMetadata } from '@/help/article-page';

type PageParams = { params: Promise<{ slug: string }> };

// Only the articles in HELP_ARTICLES exist; anything else is the site's 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return HELP_ARTICLES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const article = findHelpArticle((await params).slug);
  return article ? helpArticleMetadata('en', article) : {};
}

export default async function HelpArticle({ params }: PageParams) {
  const article = findHelpArticle((await params).slug);
  if (!article) notFound();
  return <HelpArticlePage locale="en" article={article} />;
}

import { helpArticleMetadataAt, LocalizedHelpArticle } from '../../../localized-help-article';

type Props = { params: Promise<{ slug: string }> };

// On each request, as the page is: the build doesn't know the e2e run's languages.
export function generateMetadata({ params }: Props) {
  return helpArticleMetadataAt('de', params);
}

export default function Page({ params }: Props) {
  return <LocalizedHelpArticle code="de" params={params} />;
}

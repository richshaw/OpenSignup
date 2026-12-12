import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { loadPublicSignup } from '@/services/signups.cached';
import { signupLocaleForSlug } from './signup-locale';

/**
 * The tab title of a page below the signup's own (its embed and its printed
 * sheet): the signup's title, which the layout's template follows with the
 * site name, or, when there's no signup to show, the signup page's generic
 * title in the language of the slug's signup. Robots come from the layout.
 */
export async function signupTitleMetadata(slug: string): Promise<Metadata> {
  const result = await loadPublicSignup(slug);
  if (!result.ok) {
    const t = getServerTranslator(await signupLocaleForSlug(slug), 'participant.signupPage');
    return { title: t('title') };
  }
  return { title: result.value.title };
}

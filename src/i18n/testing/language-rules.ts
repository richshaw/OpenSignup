/**
 * Each language's own rules for the catalog check (./catalog-check.ts), kept
 * short: rules a machine can apply, not taste. Wording stays with the review
 * in context (docs/translating.md, "How translations are made and checked").
 *
 * The glossary in docs/translating.md points here, so changing a banned word
 * means changing its glossary line too, and the other way round.
 */
export type LanguageRules = {
  /**
   * Messages whose translation rightly reads exactly as the English does, by
   * full key, each with why. Every other translation identical to its English
   * fails, unless it has no letters outside its placeholders and tags.
   */
  sameAsEnglish: Readonly<Record<string, string>>;
  /** Words the glossary rules out. */
  banned: readonly BannedWord[];
};

type BannedWord = {
  /** Matched against each run of the message's own text, never a placeholder's or tag's name. */
  pattern: RegExp;
  /** The namespaces it applies to; every namespace when left out. */
  namespaces?: readonly string[];
  /** The glossary line it enforces, as docs/translating.md heads it. */
  glossary: string;
  /** Why, as the failure line says it. */
  reason: string;
};

/** A whole word, wherever letters can't be on either side of it (`\b` knows only a–z). */
const word = (text: string) => new RegExp(`(?<!\\p{L})${text}(?!\\p{L})`, 'iu');

export const LANGUAGE_RULES: Readonly<Record<string, LanguageRules>> = {
  sv: {
    sameAsEnglish: {
      'common.footer.license': 'the site’s name and the licence’s, which stay as they are',
      'common.footer.cookies': 'Swedish uses the English word',
      'organizer.responses.table.status': 'Swedish uses the English word',
      'organizer.responses.csv.status': 'Swedish uses the English word',
    },
    banned: [
      {
        pattern: word('ni'),
        glossary: 'Style: Tone',
        reason: 'du, never ni',
      },
      {
        pattern: word('din plats'),
        namespaces: ['participant', 'email'],
        glossary: 'Terms: your spot, your sign-up; Settled in the first full review, 1',
        reason: 'a participant’s own sign-up is din anmälan, never din plats',
      },
      {
        pattern: /\.\.\./,
        glossary: 'Style: Punctuation',
        reason: 'an ellipsis is one character, …',
      },
      {
        // Help says choose, as the English does, for a mouse and a finger alike.
        pattern: /(?<!\p{L})(klick|tryck)\p{L}*/iu,
        namespaces: ['site'],
        glossary: 'Help pages',
        reason: 'help says välj, which works for a mouse and a finger',
      },
    ],
  },
  de: {
    sameAsEnglish: {
      'common.footer.license': 'the site’s name and the licence’s, which stay as they are',
      'common.footer.cookies': 'German uses the English word',
      'participant.defaults.firstChoice': 'German uses the English word, Option',
      'organizer.build.fieldForm.name': 'German uses the English word',
      'organizer.signupSettings.signupForm.optional': 'German uses the English word',
      'organizer.responses.table.name': 'German uses the English word',
      'organizer.responses.csv.name': 'German uses the English word',
      'organizer.responses.table.status': 'German uses the English word',
      'organizer.responses.csv.status': 'German uses the English word',
    },
    banned: [
      {
        // Mid-sentence, a capital Sie or Ihr… is the formal address; sie (she,
        // they) and ihr (you all, her) are lower case there.
        pattern: /(?<![.!?:]\s*|^\s*)(?<!\p{L})(Sie|Ihnen|Ihre?[mnrs]?)(?!\p{L})/u,
        glossary: 'Style',
        reason: 'du, never Sie',
      },
      {
        pattern: /(?<!\p{L})[Aa]nmeld/u,
        namespaces: ['participant', 'email'],
        glossary: 'Settled before translating, 2',
        reason: 'participants eintragen; anmelden is signing in',
      },
      {
        pattern: /(?<!\p{L})Slots?(?!\p{L})/u,
        glossary: 'Settled before translating, 4',
        reason: 'a slot is an Aufgabe',
      },
      {
        pattern: /(?<!\p{L})AI(?!\p{L})/u,
        glossary: 'Organizer terms: AI assistant',
        reason: 'KI, never AI',
      },
      {
        pattern: /\.\.\./,
        glossary: 'Style',
        reason: 'an ellipsis is one character, …',
      },
      {
        // Help says choose, as the English does, for a mouse and a finger alike.
        // The noun Tipp (a tip) keeps its capital, so only a lower-case tipp, or
        // a form of the verb, is the verb.
        pattern: /(?<!\p{L})([Kk]lick\p{L}*|tipp(e|en|st|t)?(?!\p{L})|Tipp(e|en|st|t)(?!\p{L}))/u,
        namespaces: ['site'],
        glossary: 'Help pages',
        reason: 'help says wählen, which works for a mouse and a finger',
      },
    ],
  },
};

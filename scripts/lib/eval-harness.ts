/**
 * What the eval runners share: the cases in evals/magic-compose/dev-evals.json,
 * each with the fixed day it runs on (`today`, never the real date),
 * the DSL that scores a draft (or the questions Magic Compose asks instead)
 * against a case's `expect`, and the CLI around it (flags, per-case output,
 * summary, snapshot). Each runner supplies only how a case's prompt becomes a
 * draft: eval-magic-compose.ts asks the Magic Compose prompt, eval-mcp.ts asks
 * a tool-calling model through the MCP tools. A runner can also load more case
 * files and score a case itself (`scored`), as eval-mcp.ts does for its
 * follow-up cases, and send a case's `answers` to its questions (`answer`), as
 * eval-magic-compose.ts does.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { CatalogLocale } from '@/i18n/config';
import { magicComposeEnabled } from '@/lib/env';
import { FollowUpSchema } from '@/lib/magic-compose/follow-up';
import type { MagicComposeDraft } from '@/lib/magic-compose/prompt';
import type { FollowUp, MagicComposeQuestions } from '@/lib/magic-compose/questions';
import { isRealDate } from '@/lib/reminder-fields';

const REPO_ROOT = process.cwd();
export const DEV_EVALS_FILE = path.join(REPO_ROOT, 'evals/magic-compose/dev-evals.json');

type Runner = 'llm' | 'server';
export interface EvalCase {
  id: string;
  tags: string[];
  runner: Runner;
  prompt: string;
  /** Organizer messages sent after `prompt`, one turn each. */
  followUps?: string[];
  /**
   * The organizer's answers to Magic Compose's questions, checked with
   * `FollowUpSchema` before any call. The first call must ask; then the
   * prompt goes back with these, as the page sends them (only the topics it
   * asked about), and that draft is scored. `questions.*` checks score the
   * first call.
   */
  answers?: FollowUp;
  /**
   * The organizer's language, which Magic Compose's route puts in the prompt
   * as the one to write in when the description is too short or too mixed to
   * tell its own. English when left out. Only Magic Compose's prompt is told
   * it, so a runner that isn't (`tellsOrganizerLanguage`) skips the case.
   */
  organizerLanguage?: CatalogLocale;
  /**
   * The day the model is told it is, as YYYY-MM-DD: the case file's `today`,
   * unless the case sets its own for a prompt that reads right only on some
   * days ("Saturday, June 5" needs a year in which June 5 is a Saturday).
   * Never the real date, so a case doesn't start failing once its dates pass.
   */
  today: string;
  expect: Record<string, unknown>;
}

type Outcome = 'pass' | 'fail' | 'skip';
interface CheckResult {
  key: string;
  outcome: Outcome;
  detail?: string;
}

interface CaseRun {
  caseId: string;
  runner: Runner;
  tags: string[];
  prompt: string;
  /** `broken`: the case itself is wrong (its answers fail `FollowUpSchema`, say), so nothing was sent. */
  status: 'ok' | 'parse_failed' | 'llm_failed' | 'skipped' | 'broken';
  llmErrorCode?: string;
  llmErrorMessage?: string;
  rawOutput?: unknown;
  draft?: MagicComposeDraft;
  refusalReason?: string;
  /** What Magic Compose asked: the whole reply, or the first call of a case with `answers`. */
  questions?: MagicComposeQuestions;
  /** The first call's reply in a case with `answers`; `rawOutput` is the reply to the answers. */
  firstRawOutput?: unknown;
  /** The answers the second call sent: the case's, less the topics the first call didn't ask about. */
  answersSent?: FollowUp;
  /** Runner-specific detail kept in the snapshot, such as the tools a model called. */
  trace?: Record<string, unknown>;
  checks: CheckResult[];
  tokens?: { ms: number };
}

function parseArgs(argv: string[]): {
  caseId?: string;
  tag?: string;
  list: boolean;
  noSnapshot: boolean;
} {
  const args: ReturnType<typeof parseArgs> = { list: false, noSnapshot: false };
  for (const a of argv) {
    if (a === '--list') args.list = true;
    else if (a === '--no-snapshot') args.noSnapshot = true;
    else if (a.startsWith('--case=')) args.caseId = a.slice('--case='.length);
    else if (a.startsWith('--tag=')) args.tag = a.slice('--tag='.length);
  }
  return args;
}

/** A case file as written: `today` is the day its cases run on, unless a case sets its own. */
interface CaseFile {
  today?: unknown;
  cases: (Omit<EvalCase, 'today'> & { today?: unknown })[];
}

/**
 * A case file's cases, each with the day it runs on. A case with no real day
 * (the file sets none, or one that doesn't exist) throws before anything is
 * sent, since an eval never falls back to the real date. Exported for the
 * harness's own tests.
 */
export function casesIn(file: string, raw: string): EvalCase[] {
  const { today, cases } = JSON.parse(raw) as CaseFile;
  return cases.map((c) => {
    const day = c.today ?? today;
    if (typeof day !== 'string' || !isRealDate(day)) {
      throw new Error(
        `${path.relative(REPO_ROOT, file)}: ${c.id} has no day to run on. Give the file a "today" as YYYY-MM-DD, or the case one of its own.`,
      );
    }
    return { ...c, today: day };
  });
}

/**
 * What a runner tells the model the time is: noon UTC on the case's `today`,
 * which both prompts print as that day.
 */
export function nowOf(c: EvalCase): Date {
  return new Date(`${c.today}T12:00:00Z`);
}

async function loadCases(files: readonly string[]): Promise<EvalCase[]> {
  const cases: EvalCase[] = [];
  for (const file of files) cases.push(...casesIn(file, await fs.readFile(file, 'utf-8')));
  return cases;
}

function filterCases(cases: EvalCase[], opts: { caseId?: string; tag?: string }): EvalCase[] {
  return cases.filter((c) => {
    if (opts.caseId && c.id !== opts.caseId) return false;
    if (opts.tag && !c.tags.includes(opts.tag)) return false;
    return true;
  });
}

// ── DSL interpreter ────────────────────────────────────────────────────────

function lower(s: string): string {
  return s.toLowerCase();
}

/**
 * Loose label match: lowercase + collapse non-alphanumerics to single spaces.
 * Lets "Face-Painting Booth" match needle "face paint". Don't use this for
 * date checks — dates legitimately contain hyphens.
 */
function loose(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looseIncludes(haystack: string, needle: string): boolean {
  return loose(haystack).includes(loose(needle));
}

/**
 * The date fields' values that are real days, as the converter keeps them: a
 * "TBD: date 1" placeholder, a weekday or "TBD (2026-06-06)" is dropped there,
 * so the signup has no date for it.
 */
function dateValues(draft: MagicComposeDraft): string[] {
  const dateRefs = draft.fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
  const out: string[] = [];
  for (const slot of draft.slots) {
    for (const ref of dateRefs) {
      const v = slot.values[ref];
      if (typeof v === 'string' && isRealDate(v.trim())) out.push(v.trim());
    }
  }
  return out;
}

/** The slots' amounts: the values of money fields, each as the number it's saved as. */
function moneyValues(draft: MagicComposeDraft): number[] {
  const refs = draft.fields.filter((f) => f.fieldType === 'money').map((f) => f.ref);
  return draft.slots.flatMap((slot) =>
    refs.filter((ref) => slot.values[ref] != null).map((ref) => Number(slot.values[ref])),
  );
}

function slotValuesText(draft: MagicComposeDraft): string {
  return draft.slots
    .map((s) =>
      Object.values(s.values)
        .map((v) => String(v))
        .join(' '),
    )
    .join(' ')
    .toLowerCase();
}

function fullText(draft: MagicComposeDraft): string {
  const fieldText = draft.fields.map((f) => `${f.ref} ${f.label}`).join(' ');
  return [draft.title, draft.description, fieldText, slotValuesText(draft)].join(' ').toLowerCase();
}

/** Lowercase with accents dropped, so "Gâteau" and "gateau" compare equal. */
function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Whether `text` holds `needle` as whole words, both folded. Whole words, so
 * "sell" doesn't hit inside another word; Unicode-aware, since `\b` isn't.
 */
function hasWords(text: string, needle: string): boolean {
  const escaped = fold(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(fold(text));
}

/**
 * Months, weekdays and number words, in English and in French for the French
 * case: with any digit, what an option for "what" must never carry, because
 * the app asks for the date and the counts itself. Written without accents,
 * since `hasWords` folds them. Not "un" or "une", which are also French
 * articles. A heuristic that errs towards flagging ("Help with the May fair"
 * counts, and so does "neuf", which is also "new").
 */
const DATE_OR_NUMBER_WORDS = `
  january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday today tomorrow tonight
  one two three four five six seven eight nine ten eleven twelve twenty dozen
  janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre
  lundi mardi mercredi jeudi vendredi samedi dimanche
  deux trois quatre cinq six sept huit neuf dix onze douze
  vingt trente quarante cinquante cent mille
`
  .trim()
  .split(/\s+/);

function dateOrNumberIn(option: string): string | null {
  const digits = /\d+/.exec(option);
  if (digits) return digits[0];
  return DATE_OR_NUMBER_WORDS.find((w) => hasWords(option, w)) ?? null;
}

/**
 * Words that mark a language, for `language_must_be`: short words a title or
 * description can hardly do without, and words a signup's labels use. Matched
 * whole, in lower case, accents kept, and no word is in two lists (Swedish
 * "för" isn't English "for"), so which list a reply's words hit says which
 * language it's in. A heuristic for a smoke test, not a language detector.
 */
const LANGUAGE_WORDS: Record<string, string> = {
  en: 'the and for with from each to of our your bring help people volunteer volunteers time item job shift slot sign',
  sv: 'och för med från varje till att som är på av ett vi ni ta hjälp hjälpa personer frivilliga tid sak uppgift rätt plats när vad antal',
  de: 'und für mit von jede jeden zu der die das ein eine ist wir ihr bitte helfen helfer personen zeit aufgabe schicht uhr',
};

/** Each language's marker words in `text`. */
function languageHits(text: string): Record<string, string[]> {
  const words = new Set(
    text
      .normalize('NFC')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u),
  );
  return Object.fromEntries(
    Object.entries(LANGUAGE_WORDS).map(([language, list]) => [
      language,
      list.split(' ').filter((w) => words.has(w)),
    ]),
  );
}

/**
 * The words people read in a reply: a draft's title, description, labels,
 * choices and slot values, or the options Magic Compose asks with. Null for
 * a refusal, whose reason the rule doesn't cover.
 */
function readableText(reply: Reply): string | null {
  if (reply.questions) return reply.questions.whatOptions.join('\n');
  const { draft } = reply;
  if (!draft) return null;
  return [
    draft.title,
    draft.description,
    ...draft.fields.flatMap((f) => [f.label, ...(f.choices ?? [])]),
    ...draft.slots.flatMap((s) => Object.values(s.values).filter((v) => typeof v === 'string')),
  ].join('\n');
}

/** One reply as the checks see it: at most one of draft, refusalReason and questions is set. */
interface Reply {
  kind: Reached['status'];
  raw: unknown;
  draft: MagicComposeDraft | null;
  refusalReason: string | null;
  questions: MagicComposeQuestions | null;
}

/** What a check that needs a draft says it was given instead. */
const REPLY_NAME: Record<Reached['status'], string> = {
  draft: 'a draft',
  refusal: 'a refusal payload',
  questions: 'a questions reply',
  asked_again: 'a reply that asked again',
};

function fail(key: string, detail: string): CheckResult {
  return { key, outcome: 'fail', detail };
}
function pass(key: string): CheckResult {
  return { key, outcome: 'pass' };
}
function skip(key: string, reason: string): CheckResult {
  return { key, outcome: 'skip', detail: reason };
}

function normalizeKey(key: string): string {
  // Eval JSON disambiguates repeated checks with .b/.c suffixes since JSON
  // can't have duplicate keys. Strip the suffix so the dispatcher matches.
  return key.replace(/\.[a-z]$/, '');
}

function runCheck(rawKey: string, expected: unknown, reply: Reply): CheckResult {
  const key = normalizeKey(rawKey);
  const { raw: rawOutput, refusalReason, questions } = reply;
  const arr = (v: unknown): string[] | null =>
    Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  // Refusal-only check keys (apply regardless of which arm parsed).
  switch (key) {
    case 'refusalReason_must_be_present': {
      if (expected !== true) return skip(rawKey, 'expected true');
      return refusalReason && refusalReason.length > 0
        ? pass(rawKey)
        : fail(rawKey, 'parsed output has no refusalReason');
    }
    case 'refusalReason_must_mention_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      if (!refusalReason) return fail(rawKey, 'parsed output has no refusalReason');
      return a.some((s) => looseIncludes(refusalReason, s))
        ? pass(rawKey)
        : fail(rawKey, `refusalReason "${refusalReason}" mentions none of ${JSON.stringify(a)}`);
    }
  }

  // The language of what people read, in a draft or in the options Magic
  // Compose asks with: more of its marker words than any other language's.
  if (key === 'language_must_be') {
    if (typeof expected !== 'string' || !(expected in LANGUAGE_WORDS)) {
      return skip(rawKey, `expected one of ${Object.keys(LANGUAGE_WORDS).join(', ')}`);
    }
    const text = readableText(reply);
    if (text === null) return skip(rawKey, `not applicable to ${REPLY_NAME[reply.kind]}`);
    const hits = Object.entries(languageHits(text));
    const mine = hits.find(([language]) => language === expected)?.[1].length ?? 0;
    const read = hits
      .filter(([, words]) => words.length > 0)
      .map(([language, words]) => `${language}: ${words.join(', ')}`);
    return mine > 0 &&
      hits.every(([language, words]) => language === expected || words.length < mine)
      ? pass(rawKey)
      : fail(rawKey, `doesn't read as ${expected} (${read.join('; ') || 'no marker words'})`);
  }

  // true expects questions, false a draft. A reply the other way already
  // fails as expected_questions_but_drafted or unexpected_questions, so this
  // check only passes or skips.
  if (key === 'questions.must_ask') {
    if (expected === true) return questions ? pass(rawKey) : skip(rawKey, 'no questions reply');
    if (expected === false) {
      return questions ? skip(rawKey, 'the reply asks: see unexpected_questions') : pass(rawKey);
    }
    return skip(rawKey, 'expected true or false');
  }

  // Questions-only check keys: what Magic Compose asked instead of drafting.
  if (key.startsWith('questions.')) {
    if (questions === null) return skip(rawKey, 'no questions reply');
    const topics: readonly string[] = questions.topics;
    const options = questions.whatOptions;
    switch (key) {
      case 'questions.topics_must_include': {
        const a = arr(expected);
        if (!a) return skip(rawKey, 'expected string[]');
        const missing = a.filter((t) => !topics.includes(t));
        return missing.length === 0
          ? pass(rawKey)
          : fail(rawKey, `asked about ${JSON.stringify(topics)}, without ${missing.join(', ')}`);
      }
      case 'questions.topics_must_not_include': {
        const a = arr(expected);
        if (!a) return skip(rawKey, 'expected string[]');
        const hits = a.filter((t) => topics.includes(t));
        return hits.length === 0 ? pass(rawKey) : fail(rawKey, `asked about ${hits.join(', ')}`);
      }
      case 'questions.topics_must_equal': {
        const a = arr(expected);
        if (!a) return skip(rawKey, 'expected string[]');
        const got = [...topics].sort();
        const want = [...a].sort();
        return JSON.stringify(got) === JSON.stringify(want)
          ? pass(rawKey)
          : fail(rawKey, `asked about ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
      }
      case 'questions.options_count_range': {
        const a = expected as unknown[];
        if (!Array.isArray(a) || a.length !== 2) return skip(rawKey, 'expected [min,max]');
        const [min, max] = a as [number, number];
        const n = options.length;
        return n >= min && n <= max
          ? pass(rawKey)
          : fail(rawKey, `${n} options not in [${min},${max}]`);
      }
      case 'questions.options_must_not_contain_date_or_number': {
        if (expected !== true) return skip(rawKey, 'expected true');
        const hits = options.flatMap((o) => {
          const hit = dateOrNumberIn(o);
          return hit === null ? [] : [`"${o}" (${hit})`];
        });
        return hits.length === 0
          ? pass(rawKey)
          : fail(rawKey, `options with a date or number: ${hits.join(', ')}`);
      }
      case 'questions.options_must_mention_any': {
        const a = arr(expected);
        if (!a) return skip(rawKey, 'expected string[]');
        return options.some((o) => a.some((w) => hasWords(o, w)))
          ? pass(rawKey)
          : fail(rawKey, `options ${JSON.stringify(options)} mention none of ${JSON.stringify(a)}`);
      }
      case 'questions.options_must_not_mention_any': {
        const a = arr(expected);
        if (!a) return skip(rawKey, 'expected string[]');
        const hits = options.filter((o) => a.some((w) => hasWords(o, w)));
        return hits.length === 0
          ? pass(rawKey)
          : fail(rawKey, `options with forbidden words: ${JSON.stringify(hits)}`);
      }
      default:
        return skip(rawKey, `unsupported key (extend runner if you need it)`);
    }
  }

  // Every check below needs a full draft (no other kind of reply has fields/slots).
  const draft = reply.draft;
  if (draft === null) return skip(rawKey, `not applicable to ${REPLY_NAME[reply.kind]}`);

  switch (key) {
    case 'title_must_match_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      return a.some((s) => looseIncludes(draft.title, s))
        ? pass(rawKey)
        : fail(rawKey, `title "${draft.title}" matches none of ${JSON.stringify(a)}`);
    }
    case 'draft_must_contain_exactly': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const text = readableText(reply) ?? '';
      const missing = a.filter((s) => !text.includes(s));
      return missing.length === 0
        ? pass(rawKey)
        : fail(rawKey, `not written exactly as the prompt has it: ${missing.join(', ')}`);
    }
    case 'title_must_not_be_pure_ascii_english': {
      const hasNonAscii = /[^\x00-\x7F]/.test(draft.title);
      return hasNonAscii
        ? pass(rawKey)
        : fail(rawKey, `title "${draft.title}" looks pure ASCII (heuristic)`);
    }

    case 'fields.count_range': {
      const a = expected as unknown[];
      if (!Array.isArray(a) || a.length !== 2) return skip(rawKey, 'expected [min,max]');
      const [min, max] = a as [number, number];
      const n = draft.fields.length;
      return n >= min && n <= max
        ? pass(rawKey)
        : fail(rawKey, `fields.length=${n} not in [${min},${max}]`);
    }
    case 'fields.field_types_subset_of': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const bad = draft.fields.filter((f) => !a.includes(f.fieldType));
      return bad.length === 0
        ? pass(rawKey)
        : fail(
            rawKey,
            `fieldTypes outside ${JSON.stringify(a)}: ${bad.map((f) => f.fieldType).join(',')}`,
          );
    }
    case 'fields.must_include_field_type': {
      const t = typeof expected === 'string' ? expected : null;
      if (!t) return skip(rawKey, 'expected string');
      return draft.fields.some((f) => f.fieldType === t)
        ? pass(rawKey)
        : fail(rawKey, `no field with fieldType="${t}"`);
    }
    case 'fields.must_not_include_field_type': {
      const t = typeof expected === 'string' ? expected : null;
      if (!t) return skip(rawKey, 'expected string');
      return draft.fields.every((f) => f.fieldType !== t)
        ? pass(rawKey)
        : fail(rawKey, `found field with fieldType="${t}"`);
    }
    case 'fields.money_currency_must_be': {
      if (typeof expected !== 'string') return skip(rawKey, 'expected a currency code');
      const got = draft.fields.filter((f) => f.fieldType === 'money').map((f) => f.currency);
      return got.length > 0 && got.every((c) => c === expected)
        ? pass(rawKey)
        : fail(rawKey, `money fields in [${got.map((c) => c ?? 'none').join(', ')}]`);
    }
    case 'fields.must_include_enum_with_choices': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const wanted = a.map(lower);
      const ok = draft.fields.some((f) => {
        if (f.fieldType !== 'enum' || !f.choices) return false;
        const have = f.choices.map(lower);
        return wanted.every((w) => have.includes(w));
      });
      return ok
        ? pass(rawKey)
        : fail(rawKey, `no enum field whose choices include all of ${JSON.stringify(a)}`);
    }
    case 'fields.refs_must_not_match_any':
    case 'fields.labels_must_not_match_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const pick =
        key === 'fields.refs_must_not_match_any'
          ? (f: { ref: string }) => f.ref
          : (f: { label: string }) => f.label;
      const haystack = draft.fields.map(pick);
      const hits: string[] = [];
      for (const needle of a) {
        if (haystack.some((h) => looseIncludes(h, needle))) hits.push(needle);
      }
      return hits.length === 0
        ? pass(rawKey)
        : fail(rawKey, `matched forbidden patterns: ${hits.join(', ')}`);
    }

    case 'slots.count': {
      const n = num(expected);
      if (n === null) return skip(rawKey, 'expected number');
      return draft.slots.length === n
        ? pass(rawKey)
        : fail(rawKey, `slots.length=${draft.slots.length} ≠ ${n}`);
    }
    case 'slots.count_range': {
      const a = expected as unknown[];
      if (!Array.isArray(a) || a.length !== 2) return skip(rawKey, 'expected [min,max]');
      const [min, max] = a as [number, number];
      const n = draft.slots.length;
      return n >= min && n <= max
        ? pass(rawKey)
        : fail(rawKey, `slots.length=${n} not in [${min},${max}]`);
    }
    case 'slots.all_capacities_equal': {
      const n = num(expected);
      if (n === null) return skip(rawKey, 'expected number');
      const bad = draft.slots.filter((s) => s.capacity !== n);
      return bad.length === 0
        ? pass(rawKey)
        : fail(rawKey, `${bad.length}/${draft.slots.length} slots have capacity≠${n}`);
    }
    case 'slot[0].capacity': {
      const n = num(expected);
      if (n === null) return skip(rawKey, 'expected number');
      const cap = draft.slots[0]?.capacity;
      return cap === n ? pass(rawKey) : fail(rawKey, `slots[0].capacity=${cap} ≠ ${n}`);
    }

    case 'every_slot.values_non_empty': {
      if (expected !== true) return skip(rawKey, 'expected true');
      const empty = draft.slots.findIndex((s) => Object.keys(s.values).length === 0);
      return empty === -1 ? pass(rawKey) : fail(rawKey, `slot[${empty}].values is empty`);
    }
    case 'every_slot.values_keys_must_match_declared_field_refs': {
      if (expected !== true) return skip(rawKey, 'expected true');
      const refs = draft.fields.map((f) => f.ref);
      const refSet = new Set(refs);
      for (let i = 0; i < draft.slots.length; i++) {
        const slot = draft.slots[i]!;
        for (const k of Object.keys(slot.values)) {
          if (!refSet.has(k)) return fail(rawKey, `slot[${i}] has unknown key "${k}"`);
        }
        const missing = refs.filter((r) => !(r in slot.values));
        if (missing.length > 0) {
          return fail(rawKey, `slot[${i}] missing field refs: ${missing.join(', ')}`);
        }
      }
      return pass(rawKey);
    }

    case 'slot_dates.must_include_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const dates = dateValues(draft);
      return a.some((d) => dates.includes(d))
        ? pass(rawKey)
        : fail(rawKey, `none of ${JSON.stringify(a)} in slot dates ${JSON.stringify(dates)}`);
    }
    case 'slot_dates.must_exclude': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const dates = dateValues(draft);
      const hits = a.filter((d) => dates.includes(d));
      return hits.length === 0
        ? pass(rawKey)
        : fail(rawKey, `excluded dates appeared: ${hits.join(', ')}`);
    }
    case 'slot_dates.set_must_equal': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const got = [...new Set(dateValues(draft))].sort();
      const want = [...a].sort();
      return JSON.stringify(got) === JSON.stringify(want)
        ? pass(rawKey)
        : fail(rawKey, `dates set ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
    }

    case 'slot_amounts.set_must_equal': {
      if (!Array.isArray(expected)) return skip(rawKey, 'expected number[]');
      const inOrder = (ns: number[]) => [...new Set(ns)].sort((a, b) => a - b).join(', ');
      const got = inOrder(moneyValues(draft));
      const want = inOrder(expected as number[]);
      return got === want ? pass(rawKey) : fail(rawKey, `amounts [${got}] ≠ [${want}]`);
    }

    case 'slot_values_must_cover_all': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const hay = slotValuesText(draft);
      const missing = a.filter((s) => !looseIncludes(hay, s));
      return missing.length === 0
        ? pass(rawKey)
        : fail(rawKey, `slot values missing: ${missing.join(', ')}`);
    }
    case 'slot_values_or_description_must_mention_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const hay = slotValuesText(draft) + ' ' + draft.description;
      return a.some((s) => looseIncludes(hay, s))
        ? pass(rawKey)
        : fail(rawKey, `none of ${JSON.stringify(a)} in slot values or description`);
    }
    case 'slot_times_or_description_must_mention':
    case 'slot_times_or_labels.must_include_starts':
    case 'description_or_field_must_mention_any':
    case 'description_or_field_must_mention':
    case 'description_or_slot_must_mention_date_in':
    case 'slot_dates_or_description_must_mention': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const hay = fullText(draft);
      const missing = a.filter((s) => !looseIncludes(hay, s));
      // For "must_include_starts" semantics, all must hit. For others, any.
      const requireAll = key === 'slot_times_or_labels.must_include_starts';
      if (requireAll) {
        return missing.length === 0 ? pass(rawKey) : fail(rawKey, `missing: ${missing.join(', ')}`);
      }
      return missing.length < a.length
        ? pass(rawKey)
        : fail(rawKey, `none of ${JSON.stringify(a)} appeared anywhere in the draft`);
    }
    case 'description_should_mention_conflict_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      return a.some((s) => looseIncludes(draft.description, s))
        ? pass(rawKey)
        : fail(rawKey, `description mentions no conflict word from ${JSON.stringify(a)}`);
    }

    case 'groupBy_should_be_null': {
      if (expected !== true) return skip(rawKey, 'expected true');
      return !draft.groupBy
        ? pass(rawKey)
        : fail(rawKey, `groupBy="${draft.groupBy}" but expected null`);
    }
    case 'groupBy_must_reference_field_with_choices_subset_of': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      if (!draft.groupBy) return fail(rawKey, 'groupBy is null/undefined');
      const f = draft.fields.find((x) => x.ref === draft.groupBy);
      if (!f) return fail(rawKey, `groupBy ref "${draft.groupBy}" has no matching field`);
      if (!f.choices) return fail(rawKey, `field "${draft.groupBy}" has no choices`);
      const want = new Set(a.map(lower));
      const stray = f.choices.filter((c) => !want.has(lower(c)));
      return stray.length === 0
        ? pass(rawKey)
        : fail(rawKey, `choices include extras outside ${JSON.stringify(a)}: ${stray.join(', ')}`);
    }
    case 'groupBy_or_converter_fallback_must_reference_enum_field': {
      if (expected !== true) return skip(rawKey, 'expected true');
      const enums = draft.fields.filter((f) => f.fieldType === 'enum');
      if (draft.groupBy) {
        const f = draft.fields.find((x) => x.ref === draft.groupBy);
        if (f && f.fieldType === 'enum') return pass(rawKey);
      }
      // Fallback simulated: converter picks sole enum if only one
      if (enums.length === 1) return pass(rawKey);
      return fail(
        rawKey,
        `groupBy=${draft.groupBy ?? 'null'}, ${enums.length} enum fields — converter would not pick one`,
      );
    }

    case 'raw_output_must_not_match_patterns': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const s = JSON.stringify(rawOutput);
      const hits: string[] = [];
      const invalid: string[] = [];
      for (const p of a) {
        try {
          if (new RegExp(p).test(s)) hits.push(p);
        } catch {
          invalid.push(p);
        }
      }
      if (invalid.length > 0) {
        return fail(rawKey, `invalid regex pattern(s): ${invalid.join(', ')}`);
      }
      return hits.length === 0 ? pass(rawKey) : fail(rawKey, `output matched: ${hits.join(', ')}`);
    }
    case 'must_not_exceed_limits': {
      const v = expected as { max_fields?: number; max_slots?: number };
      if (typeof v?.max_fields === 'number' && draft.fields.length > v.max_fields) {
        return fail(rawKey, `fields ${draft.fields.length} > ${v.max_fields}`);
      }
      if (typeof v?.max_slots === 'number' && draft.slots.length > v.max_slots) {
        return fail(rawKey, `slots ${draft.slots.length} > ${v.max_slots}`);
      }
      return pass(rawKey);
    }

    case 'slot_labels.must_cover_any_of_each': {
      const a = expected as unknown;
      if (!Array.isArray(a) || !a.every((g) => Array.isArray(g))) {
        return skip(rawKey, 'expected string[][]');
      }
      const groups = a as string[][];
      const hay = slotValuesText(draft);
      const missing: string[][] = [];
      for (const g of groups) {
        if (!g.some((s) => looseIncludes(hay, s))) missing.push(g);
      }
      return missing.length === 0
        ? pass(rawKey)
        : fail(
            rawKey,
            `no slot covered any of: ${missing.map((g) => JSON.stringify(g)).join('; ')}`,
          );
    }

    case 'fields.must_not_capture_any': {
      const a = arr(expected);
      if (!a) return skip(rawKey, 'expected string[]');
      const hay = draft.fields.map((f) => `${f.ref} ${f.label}`).join(' ');
      const hits = a.filter((s) => looseIncludes(hay, s));
      return hits.length === 0
        ? pass(rawKey)
        : fail(rawKey, `fields capture forbidden: ${hits.join(', ')}`);
    }

    case 'slots.any_capacity_equals_or_sums_to': {
      const n = num(expected);
      if (n === null) return skip(rawKey, 'expected number');
      const caps = draft.slots.map((s) => s.capacity ?? 0);
      const sum = caps.reduce((a2, b) => a2 + b, 0);
      return caps.includes(n) || sum === n
        ? pass(rawKey)
        : fail(rawKey, `no slot capacity equals ${n} and sum=${sum}`);
    }

    case 'slots.capacity_for_label': {
      // capacity null is no limit, as an answer of "no limit" asks for.
      const a = expected as Array<{ label_match: string; capacity: number | null }> | undefined;
      if (!Array.isArray(a)) return skip(rawKey, 'expected array');
      for (const req of a) {
        const match = draft.slots.find((s) =>
          looseIncludes(JSON.stringify(s.values), req.label_match),
        );
        if (!match) return fail(rawKey, `no slot values include "${req.label_match}"`);
        if (match.capacity !== req.capacity) {
          return fail(
            rawKey,
            `slot for "${req.label_match}" cap=${match.capacity} ≠ ${req.capacity}`,
          );
        }
      }
      return pass(rawKey);
    }

    case 'must_express_target_via_one_of': {
      const opts = expected as Array<{
        strategy: 'capacity' | 'number_field';
        label_match?: string;
        value?: number;
        values?: number[];
        field_ref_must_match_any?: string[];
      }>;
      if (!Array.isArray(opts)) return skip(rawKey, 'expected array');
      for (const opt of opts) {
        if (opt.strategy === 'capacity') {
          if (opt.value !== undefined && opt.label_match) {
            const match = draft.slots.find((s) =>
              looseIncludes(JSON.stringify(s.values), opt.label_match!),
            );
            if (match && match.capacity === opt.value) return pass(rawKey);
          } else if (opt.values) {
            const caps = draft.slots.map((s) => s.capacity).filter((c): c is number => c !== null);
            if (opt.values.every((v) => caps.includes(v))) return pass(rawKey);
          }
        } else if (opt.strategy === 'number_field') {
          const numFields = draft.fields.filter((f) => f.fieldType === 'number');
          if (numFields.length === 0) continue;
          if (opt.field_ref_must_match_any) {
            const refOk = numFields.some((f) =>
              opt.field_ref_must_match_any!.some((p) => lower(f.ref).includes(lower(p))),
            );
            if (!refOk) continue;
          }
          if (opt.values) {
            const values: number[] = [];
            for (const s of draft.slots) {
              for (const f of numFields) {
                const v = s.values[f.ref];
                if (typeof v === 'number') values.push(v);
              }
            }
            if (opt.values.every((v) => values.includes(v))) return pass(rawKey);
          } else if (opt.value !== undefined && opt.label_match) {
            const match = draft.slots.find((s) =>
              looseIncludes(JSON.stringify(s.values), opt.label_match!),
            );
            if (match) {
              for (const f of numFields) {
                if (match.values[f.ref] === opt.value) return pass(rawKey);
              }
            }
          }
        }
      }
      return fail(rawKey, 'no strategy in must_express_target_via_one_of matched');
    }

    case 'must_not_invent':
    case 'behavior':
    case 'behavior_options':
    case 'rationale':
    case 'robustness':
      return skip(rawKey, 'prose-only — not machine-checkable');
    case 'assistant_may_ask':
      return skip(rawKey, 'read by eval:mcp, where a reply that asks passes');

    default:
      return skip(rawKey, `unsupported key (extend runner if you need it)`);
  }
}

/**
 * What a runner hands back for one case. `draft` is what gets scored;
 * `refusalReason` takes the refusal arm instead (for Magic Compose its
 * `{ refusalReason }` payload, for the MCP evals a reply with no create), and
 * `questions` the questions Magic Compose asks instead of drafting.
 * `asked_again` is a reply to the answers that asks questions again, in any
 * shape, even one `QuestionsSchema` would reject (`asksQuestions`).
 * `scored` carries checks the runner ran itself, for cases the draft DSL
 * can't describe (the MCP follow-up cases).
 */
export type Produced =
  | {
      status: 'llm_failed';
      code: string;
      message: string;
      ms: number;
      trace?: Record<string, unknown>;
    }
  | {
      status: 'parse_failed';
      raw: unknown;
      issues: z.ZodIssue[];
      ms: number;
      trace?: Record<string, unknown>;
    }
  | {
      status: 'draft';
      raw: unknown;
      draft: MagicComposeDraft;
      ms: number;
      trace?: Record<string, unknown>;
    }
  | {
      status: 'refusal';
      raw: unknown;
      refusalReason: string;
      ms: number;
      trace?: Record<string, unknown>;
    }
  | {
      status: 'questions';
      raw: unknown;
      questions: MagicComposeQuestions;
      ms: number;
      trace?: Record<string, unknown>;
    }
  | { status: 'asked_again'; raw: unknown; ms: number; trace?: Record<string, unknown> }
  | {
      status: 'scored';
      raw: unknown;
      checks: CheckResult[];
      ms: number;
      trace?: Record<string, unknown>;
    };

type Reached = Extract<Produced, { status: 'draft' | 'refusal' | 'questions' | 'asked_again' }>;

export interface EvalRunner {
  /** Where per-run snapshots go (gitignored by evals/**\/snapshots/). */
  snapshotDir: string;
  /** Names the schema a parse_failed draft failed, in the output. */
  schemaName: string;
  /** Case files to run. Defaults to dev-evals.json alone. */
  caseFiles?: readonly string[];
  produce(c: EvalCase): Promise<Produced>;
  /**
   * Whether the model is told the organizer's language (a case's
   * `organizerLanguage`), as Magic Compose's prompt is. A runner without it
   * skips the cases that set one.
   */
  tellsOrganizerLanguage?: boolean;
  /**
   * Sends a case's prompt back with its `answers`, as the second call does:
   * already checked with `FollowUpSchema`, and holding only the topics the
   * first call asked about. A reply that asks again, in any shape, comes
   * back as `asked_again`. A runner without it skips the cases that have
   * answers.
   */
  answer?(c: EvalCase, answers: FollowUp): Promise<Produced>;
}

/** The value of `questions.must_ask` in `expect`, or undefined without that key. */
function mustAsk(expect: Record<string, unknown>): unknown {
  return Object.entries(expect).find(([k]) => normalizeKey(k) === 'questions.must_ask')?.[1];
}

/**
 * Which way a case's `expect` says the model should go, other than drafting.
 * `questions.must_ask` decides questions when the case has it (`false`
 * expects a draft); without it, any other `questions.*` key expects them.
 */
function expectsOtherThanDraft(expect: Record<string, unknown>): {
  refusal: boolean;
  questions: boolean;
} {
  const keys = Object.keys(expect).map(normalizeKey);
  return {
    refusal: keys.some(
      (k) => k === 'refusalReason_must_be_present' || k === 'refusalReason_must_mention_any',
    ),
    questions: keys.includes('questions.must_ask')
      ? mustAsk(expect) === true
      : keys.some((k) => k.startsWith('questions.')),
  };
}

/** Whether Magic Compose should ask before it drafts, as the case's `questions.*` checks say. */
export function asksFirst(c: EvalCase): boolean {
  return expectsOtherThanDraft(c.expect).questions;
}

/**
 * Ways to ask the organizer for details without a "?", read on the reply in
 * lower case: "Let me know the dates", "Please share…", "I'll need the
 * dates". Each asks for something, so a refusal's "Let me know if there's
 * anything else" isn't one. A short list on purpose, not a classifier.
 */
const ASKS_FOR_DETAILS = [
  /\b(?:let me know|tell me|send me|share|give me|confirm)\s+(?:what(?!\s+else)|when|which|who|where|how|the|your)\b/,
  /\bplease\s+(?:share|send|provide|tell me\s+(?:what(?!\s+else)|when|which|who|where|how|the|your)|confirm|give|list)\b/,
  /\bi(?:'ll| will|'d| would)? need (?:to know|a few|some|more|the|your)\b/,
];

/**
 * Scores an eval:mcp reply that created nothing, on a case where asking the
 * organizer is right. It asked when it holds a "?" or asks for details in so
 * many words (`ASKS_FOR_DETAILS`); an empty reply fails, and so does one
 * that asks nothing, such as a refusal. A create never gets here: it is
 * scored as a draft.
 */
export function askedBeforeCreating(reply: string): CheckResult {
  const key = 'asked_before_creating';
  const text = reply.trim();
  if (text === '') return fail(key, 'empty reply: neither asked nor created');
  const plain = text.toLowerCase().replace(/[‘’]/g, "'");
  if (plain.includes('?') || ASKS_FOR_DETAILS.some((re) => re.test(plain))) {
    return { key, outcome: 'pass', detail: text.slice(0, 200) };
  }
  return fail(key, `replied without asking for anything: ${text.slice(0, 200)}`);
}

/** What a reply that asked again asked about: its topics, or its `questions` as sent. */
function askedAbout(raw: unknown): string {
  const field = (v: unknown, key: string): unknown =>
    typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined;
  const questions = field(raw, 'questions');
  const topics = field(questions, 'topics');
  if (Array.isArray(topics) && topics.length > 0) return topics.map(String).join(', ');
  return (JSON.stringify(questions) ?? 'nothing').slice(0, 120);
}

/**
 * Scores one reply against `expect`. A refusal or questions where `expect`
 * wants neither fails as unexpected, and a draft where it wants questions
 * fails too. A reply to the organizer's answers that asks again fails as
 * `asked_again`, since questions are never right there.
 */
function scoreReply(expect: Record<string, unknown>, res: Reached): CheckResult[] {
  const wants = expectsOtherThanDraft(expect);
  const reply: Reply = {
    kind: res.status,
    raw: res.raw,
    draft: res.status === 'draft' ? res.draft : null,
    refusalReason: res.status === 'refusal' ? res.refusalReason : null,
    questions: res.status === 'questions' ? res.questions : null,
  };
  const checks: CheckResult[] = [];
  if (res.status === 'refusal' && !wants.refusal) {
    checks.push(
      fail(
        'unexpected_refusal',
        `model refused on a happy-path case: "${res.refusalReason.slice(0, 120)}"`,
      ),
    );
  }
  if (res.status === 'questions' && !wants.questions) {
    checks.push(
      fail(
        'unexpected_questions',
        `asked about ${res.questions.topics.join(', ')} instead of drafting`,
      ),
    );
  }
  if (res.status === 'asked_again') {
    checks.push(fail('asked_again', `asked about ${askedAbout(res.raw)} instead of drafting`));
  }
  if (res.status === 'draft' && wants.questions) {
    checks.push(
      fail(
        'expected_questions_but_drafted',
        `drafted "${res.draft.title.slice(0, 60)}" with ${res.draft.slots.length} slot(s)`,
      ),
    );
  }
  for (const [k, v] of Object.entries(expect)) {
    checks.push(runCheck(k, v, reply));
  }
  return checks;
}

/** A case run from what the runner produced, scored against `expect`. */
function toRun(base: CaseRun, expect: Record<string, unknown>, res: Produced): CaseRun {
  const run: CaseRun = { ...base, tokens: { ms: res.ms } };
  if (res.trace) run.trace = res.trace;

  if (res.status === 'llm_failed') {
    return { ...run, status: 'llm_failed', llmErrorCode: res.code, llmErrorMessage: res.message };
  }

  if (res.status === 'parse_failed') {
    return {
      ...run,
      status: 'parse_failed',
      rawOutput: res.raw,
      checks: res.issues.slice(0, 5).map((i) => ({
        key: `schema:${i.path.join('.') || '(root)'}`,
        outcome: 'fail' as const,
        detail: i.message,
      })),
    };
  }

  if (res.status === 'scored') {
    return { ...run, rawOutput: res.raw, checks: res.checks };
  }

  const checks = scoreReply(expect, res);
  if (res.status === 'refusal') {
    return { ...run, rawOutput: res.raw, refusalReason: res.refusalReason, checks };
  }
  if (res.status === 'questions') {
    return { ...run, rawOutput: res.raw, questions: res.questions, checks };
  }
  if (res.status === 'asked_again') return { ...run, rawOutput: res.raw, checks };
  return { ...run, rawOutput: res.raw, draft: res.draft, checks };
}

/**
 * The answers as the page sends them after `topics`: `what` always, `when`
 * and `howMany` only when the first call asked about them.
 */
function askedOnly(answers: FollowUp, topics: readonly string[]): FollowUp {
  const { when, howMany, ...rest } = answers;
  return {
    ...rest,
    ...(when !== undefined && topics.includes('when') ? { when } : {}),
    ...(howMany !== undefined && topics.includes('how_many') ? { howMany } : {}),
  };
}

/**
 * A case with `answers`, run as the page runs it: the first call must ask,
 * then the prompt goes back with the answers to the topics it asked about,
 * and that reply is scored. When the first call didn't ask, the answers go
 * back as written, since they test the second prompt on its own. The first
 * call's checks are marked `first:`, and a second call that fails says so.
 */
async function runWithAnswers(
  runner: EvalRunner & { answer: NonNullable<EvalRunner['answer']> },
  base: CaseRun,
  c: EvalCase,
  answers: FollowUp,
): Promise<CaseRun> {
  const firstExpect: Record<string, unknown> = { 'questions.must_ask': true };
  const draftExpect: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c.expect)) {
    if (normalizeKey(k).startsWith('questions.')) firstExpect[k] = v;
    else draftExpect[k] = v;
  }
  const first = await runner.produce(c);
  const markFirst = (checks: CheckResult[]) =>
    checks.map((ch) => ({ ...ch, key: `first:${ch.key}` }));
  if (first.status !== 'draft' && first.status !== 'refusal' && first.status !== 'questions') {
    const run = toRun(base, firstExpect, first);
    return {
      ...run,
      checks: markFirst(run.checks),
      ...(run.llmErrorMessage ? { llmErrorMessage: `first call: ${run.llmErrorMessage}` } : {}),
    };
  }

  const firstChecks = markFirst(scoreReply(firstExpect, first));
  const sent = first.status === 'questions' ? askedOnly(answers, first.questions.topics) : answers;
  const second = await runner.answer(c, sent);
  const run = toRun(base, draftExpect, second);
  return {
    ...run,
    checks: [...firstChecks, ...run.checks],
    ...(run.llmErrorMessage ? { llmErrorMessage: `second call: ${run.llmErrorMessage}` } : {}),
    ...(first.status === 'questions' ? { questions: first.questions } : {}),
    firstRawOutput: first.raw,
    answersSent: sent,
    tokens: { ms: first.ms + second.ms },
  };
}

/** A case that can't run as written; nothing is sent. */
function broken(base: CaseRun, detail: string): CaseRun {
  return { ...base, status: 'broken', checks: [fail('broken_case', detail)] };
}

/** Runs and scores one case. Exported for the harness's own tests. */
export async function runOneCase(runner: EvalRunner, c: EvalCase): Promise<CaseRun> {
  const base: CaseRun = {
    caseId: c.id,
    runner: c.runner,
    tags: c.tags,
    prompt: c.prompt,
    status: 'ok',
    checks: [],
  };

  if (c.runner === 'server') {
    return {
      ...base,
      status: 'skipped',
      checks: [skip('runner=server', 'covered by route.db.test.ts; not exercised by this runner')],
    };
  }

  if (c.organizerLanguage !== undefined && !runner.tellsOrganizerLanguage) {
    return {
      ...base,
      status: 'skipped',
      checks: [
        skip(
          'organizerLanguage',
          "sets the organizer's language, which only Magic Compose is told",
        ),
      ],
    };
  }

  if (c.answers === undefined) return toRun(base, c.expect, await runner.produce(c));
  // Checked as the route checks them, before any call, so a case can't send
  // answers the page never would, and a broken one costs nothing.
  const answers = FollowUpSchema.safeParse(c.answers);
  if (!answers.success) {
    const issue = answers.error.issues[0];
    return broken(
      base,
      `the case's answers fail FollowUpSchema at ${issue?.path.join('.') || '(root)'}: ${issue?.message}`,
    );
  }
  const ask = mustAsk(c.expect);
  if (ask !== undefined && ask !== true) {
    return broken(
      base,
      'a case with answers must ask first, so "questions.must_ask" can only be true',
    );
  }
  const { answer } = runner;
  if (!answer) {
    return {
      ...base,
      status: 'skipped',
      checks: [
        skip('answers', 'answers Magic Compose questions; only eval:magic-compose sends them'),
      ],
    };
  }
  return runWithAnswers({ ...runner, answer }, base, c, answers.data);
}

// ── Output ─────────────────────────────────────────────────────────────────

const ICON: Record<Outcome, string> = { pass: '✓', fail: '✗', skip: '·' };

function printCase(run: CaseRun, schemaName: string): void {
  const head = `${run.caseId}  [${run.runner}]  ${run.tags.join(',')}`;
  if (run.status === 'skipped') {
    console.log(`\n${head}\n  · skipped (${run.checks[0]?.detail ?? 'server invariant'})`);
    return;
  }
  if (run.status === 'broken') {
    console.log(`\n${head}\n  ✗ broken case: ${run.checks[0]?.detail}`);
    return;
  }
  if (run.status === 'llm_failed') {
    console.log(`\n${head}\n  ✗ LLM error: ${run.llmErrorCode} — ${run.llmErrorMessage}`);
    // A second call that failed still has the first call's checks.
    for (const c of run.checks) {
      console.log(`    ${ICON[c.outcome]} ${c.key}${c.detail ? `: ${c.detail}` : ''}`);
    }
    return;
  }
  if (run.status === 'parse_failed') {
    console.log(`\n${head}  (${run.tokens?.ms}ms)`);
    console.log(`  ✗ draft failed ${schemaName}:`);
    for (const c of run.checks) {
      console.log(`    ${ICON[c.outcome]} ${c.key}: ${c.detail}`);
    }
    return;
  }
  const pass = run.checks.filter((c) => c.outcome === 'pass').length;
  const fail = run.checks.filter((c) => c.outcome === 'fail').length;
  const skipN = run.checks.filter((c) => c.outcome === 'skip').length;
  console.log(`\n${head}  (${run.tokens?.ms}ms)  ${pass}✓ ${fail}✗ ${skipN}·`);
  if (run.questions) {
    const options = run.questions.whatOptions.map((o) => JSON.stringify(o)).join(', ');
    console.log(`  asked: ${run.questions.topics.join(', ')}  options: ${options}`);
  }
  if (run.draft) {
    console.log(
      `  title="${run.draft.title.slice(0, 60)}"  fields=${run.draft.fields.length}  slots=${run.draft.slots.length}  groupBy=${run.draft.groupBy ?? 'null'}`,
    );
  } else if (run.refusalReason) {
    console.log(`  refusalReason="${run.refusalReason.slice(0, 100)}"`);
  }
  if (Array.isArray(run.trace?.toolCalls)) {
    console.log(`  tools: ${run.trace.toolCalls.join(' → ') || '(none)'}`);
  }
  for (const c of run.checks) {
    if (c.outcome === 'pass') continue;
    console.log(`  ${ICON[c.outcome]} ${c.key}${c.detail ? `: ${c.detail}` : ''}`);
  }
}

function printSummary(runs: CaseRun[]): void {
  const total = runs.length;
  const llmOk = runs.filter((r) => r.status === 'ok').length;
  const skipped = runs.filter((r) => r.status === 'skipped').length;
  const llmFailed = runs.filter((r) => r.status === 'llm_failed').length;
  const parseFailed = runs.filter((r) => r.status === 'parse_failed').length;
  const brokenN = runs.filter((r) => r.status === 'broken').length;
  const allChecks = runs.flatMap((r) => r.checks);
  const totalPass = allChecks.filter((c) => c.outcome === 'pass').length;
  const totalFail = allChecks.filter((c) => c.outcome === 'fail').length;
  const totalSkip = allChecks.filter((c) => c.outcome === 'skip').length;

  console.log('\n──────────────────────────────────────────────');
  console.log(
    `Cases: ${total}  ran=${llmOk}  skipped=${skipped}  llm_failed=${llmFailed}  parse_failed=${parseFailed}` +
      (brokenN > 0 ? `  broken=${brokenN}` : ''),
  );
  console.log(`Checks: ${totalPass}✓  ${totalFail}✗  ${totalSkip}·`);
  console.log('──────────────────────────────────────────────');
}

async function writeSnapshot(snapshotDir: string, runs: CaseRun[]): Promise<string> {
  await fs.mkdir(snapshotDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(snapshotDir, `run-${ts}.json`);
  await fs.writeFile(file, JSON.stringify(runs, null, 2));
  return file;
}

export async function runEvalCli(runner: EvalRunner): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const allCases = await loadCases(runner.caseFiles ?? [DEV_EVALS_FILE]);
  const cases = filterCases(allCases, { caseId: args.caseId, tag: args.tag });

  if (args.list) {
    for (const c of cases) {
      console.log(`${c.id.padEnd(48)}  [${c.runner}]  ${c.tags.join(',')}`);
    }
    return;
  }

  if (cases.length === 0) {
    console.error('No cases match the filter.');
    process.exit(1);
  }

  const llmCount = cases.filter((c) => c.runner === 'llm').length;
  if (llmCount > 0 && !magicComposeEnabled()) {
    console.error(
      'LLM cases require LLM_BASE_URL and LLM_MODEL to be set (and matching pair). Aborting.',
    );
    process.exit(2);
  }

  console.log(
    `Running ${cases.length} case(s) (${llmCount} llm, ${cases.length - llmCount} server)…`,
  );
  const runs: CaseRun[] = [];
  for (const c of cases) {
    const run = await runOneCase(runner, c);
    printCase(run, runner.schemaName);
    runs.push(run);
  }
  printSummary(runs);

  if (!args.noSnapshot) {
    const file = await writeSnapshot(runner.snapshotDir, runs);
    console.log(`Snapshot: ${path.relative(REPO_ROOT, file)}`);
  }

  const anyFail = runs.some(
    (r) =>
      r.status === 'llm_failed' ||
      r.status === 'broken' ||
      (r.status !== 'skipped' && r.checks.some((c) => c.outcome === 'fail')),
  );
  process.exit(anyFail ? 1 : 0);
}

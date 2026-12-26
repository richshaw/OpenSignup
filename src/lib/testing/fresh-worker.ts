import { vi } from 'vitest';

/**
 * Lets test files share a worker without seeing each other.
 *
 * A worker of its own for every file (Vitest's `isolate`) means loading React,
 * jsdom and Testing Library again for each, which took longer than running
 * many of them. So the unit tests share workers (`isolate: false` in
 * vitest.config.ts), and `vitest.setup.ts` calls `startFresh` before each file
 * loads; the database tests do the same (vitest.db.config.ts and
 * vitest.db.setup.ts). The packages stay loaded; everything of ours, and
 * everything a test can change by hand, goes back to how the worker started:
 *
 * - our own modules, which load again with this file's mocks, or none. Vitest
 *   keeps them otherwise, so a file could get a module an earlier one mocked;
 * - stubbed variables and globals, and fake timers;
 * - `process.env`;
 * - with a page (`@vitest-environment jsdom`), what is in it, its address,
 *   storage and cookies, and what tests add to `navigator`, `document` and the
 *   elements' prototypes.
 *
 * A property added straight to `globalThis` stays, since packages keep their
 * own there and set them only once. Stub one with `vi.stubGlobal`, which is
 * undone, or delete it when the test ends.
 */
export function startFresh(): void {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();

  const worker = globalThis as { [STARTED]?: WorkerStart };
  if (worker[STARTED]) restore(worker[STARTED]);
  else worker[STARTED] = remember();
}

/** On `globalThis`, because this module is loaded again for each file too. */
const STARTED = Symbol.for('opensignup.testWorkerStart');

type Properties = Map<PropertyKey, PropertyDescriptor>;

interface WorkerStart {
  env: NodeJS.ProcessEnv;
  variables: NodeJS.ProcessEnv;
  page: { body: HTMLElement; address: string; objects: Map<object, Properties> } | null;
}

function remember(): WorkerStart {
  return {
    env: process.env,
    variables: { ...process.env },
    page:
      typeof document === 'undefined'
        ? null
        : {
            body: document.body,
            address: window.location.href,
            objects: new Map(pageObjects().map((object) => [object, propertiesOf(object)])),
          },
  };
}

function restore({ env, variables, page }: WorkerStart): void {
  // The object itself first: Node reads a change to TZ only on its own, not on
  // a copy a test put in its place.
  process.env = env;
  for (const name of Object.keys(env)) {
    if (!(name in variables) && !isVitests(name)) delete env[name];
  }
  for (const [name, value] of Object.entries(variables)) {
    if (env[name] !== value && !isVitests(name)) env[name] = value;
  }

  if (!page) return;
  for (const [object, properties] of page.objects) restoreProperties(object, properties);
  // The same body, emptied: Testing Library's `screen` looks in the one that
  // was there when it loaded.
  if (document.body !== page.body) document.body = page.body;
  for (const element of [document.head, document.body]) element.replaceChildren();
  for (const element of [document.documentElement, document.body]) {
    for (const name of element.getAttributeNames()) element.removeAttribute(name);
  }
  document.getSelection()?.removeAllRanges();
  window.history.replaceState(null, '', page.address);
  window.localStorage.clear();
  window.sessionStorage.clear();
  for (const cookie of document.cookie.split('; ')) {
    document.cookie = `${cookie.split('=')[0]}=; max-age=0; path=/`;
  }
}

/** Vitest numbers each file it hands a worker, in variables of its own. */
function isVitests(name: string): boolean {
  return name.startsWith('VITEST');
}

/** What a test gives a browser feature jsdom lacks, or takes one from. */
function pageObjects(): object[] {
  const interfaces = Object.getOwnPropertyNames(window)
    .filter((name) => /^[A-Z]/.test(name))
    .map((name) => (window as unknown as Record<string, unknown>)[name])
    .filter((value) => typeof value === 'function')
    .map((value) => value.prototype as unknown)
    .filter((prototype) => prototype instanceof EventTarget);
  return [navigator, document, window.history, URL, ...interfaces];
}

function propertiesOf(object: object): Properties {
  return new Map(
    Reflect.ownKeys(object).map((key) => [key, Object.getOwnPropertyDescriptor(object, key)!]),
  );
}

function restoreProperties(object: object, properties: Properties): void {
  for (const key of Reflect.ownKeys(object)) {
    // React's mark that it listens to this document already, which it does.
    if (typeof key === 'string' && key.startsWith('_reactListening')) continue;
    if (!properties.has(key)) Reflect.deleteProperty(object, key);
  }
  for (const [key, before] of properties) {
    const now = Object.getOwnPropertyDescriptor(object, key);
    if (now?.value !== before.value || now?.get !== before.get || now?.set !== before.set) {
      Reflect.defineProperty(object, key, before);
    }
  }
}

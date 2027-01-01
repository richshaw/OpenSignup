import type { ComponentType } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import type { HelpSlug } from './articles';
import type { UiSources } from './ui-names';
import {
  CreateAndPublishASignup,
  UI as createAndPublishUi,
} from './articles/create-and-publish-a-signup';
import {
  ConnectAnAiAssistant,
  UI as connectAnAiAssistantUi,
} from './articles/connect-an-ai-assistant';
import {
  TakeSomeoneOffASlot,
  UI as takeSomeoneOffASlotUi,
} from './articles/take-someone-off-a-slot';
import {
  CloseOrReopenASignup,
  UI as closeOrReopenASignupUi,
} from './articles/close-or-reopen-a-signup';
import { FROM_CATALOG as createAndPublishFromCatalog } from './articles/create-and-publish-a-signup.ui';
import { FROM_CATALOG as connectAnAiAssistantFromCatalog } from './articles/connect-an-ai-assistant.ui';
import { FROM_CATALOG as takeSomeoneOffASlotFromCatalog } from './articles/take-someone-off-a-slot.ui';
import { FROM_CATALOG as closeOrReopenASignupFromCatalog } from './articles/close-or-reopen-a-signup.ui';
import { RunASignupAgain, UI as runASignupAgainUi } from './articles/run-a-signup-again';
import { FROM_CATALOG as runASignupAgainFromCatalog } from './articles/run-a-signup-again.ui';
import {
  PutASignupOnYourWebsite,
  UI as putASignupOnYourWebsiteUi,
} from './articles/put-a-signup-on-your-website';
import { FROM_CATALOG as putASignupOnYourWebsiteFromCatalog } from './articles/put-a-signup-on-your-website.ui';
import { GroupYourSlots, UI as groupYourSlotsUi } from './articles/group-your-slots';
import { FROM_CATALOG as groupYourSlotsFromCatalog } from './articles/group-your-slots.ui';
import {
  DownloadWhoSignedUp,
  UI as downloadWhoSignedUpUi,
} from './articles/download-who-signed-up';
import { FROM_CATALOG as downloadWhoSignedUpFromCatalog } from './articles/download-who-signed-up.ui';

export interface HelpBody {
  /**
   * The article, in `locale`. Only an article marked `translated` in
   * ./articles.ts reads it; the rest are English whatever they're given.
   */
  Body: ComponentType<{ locale: CatalogLocale }>;
  /** The on-screen names the article may print in bold, in English; see `Ui`. */
  ui: Readonly<Record<string, string>>;
  /** Where each of those names is in the catalog, which src/help/ui-names.test.ts checks. */
  fromCatalog: UiSources<string>;
}

export const HELP_BODIES: Record<HelpSlug, HelpBody> = {
  'create-and-publish-a-signup': {
    Body: CreateAndPublishASignup,
    ui: createAndPublishUi,
    fromCatalog: createAndPublishFromCatalog,
  },
  'connect-an-ai-assistant': {
    Body: ConnectAnAiAssistant,
    ui: connectAnAiAssistantUi,
    fromCatalog: connectAnAiAssistantFromCatalog,
  },
  'take-someone-off-a-slot': {
    Body: TakeSomeoneOffASlot,
    ui: takeSomeoneOffASlotUi,
    fromCatalog: takeSomeoneOffASlotFromCatalog,
  },
  'close-or-reopen-a-signup': {
    Body: CloseOrReopenASignup,
    ui: closeOrReopenASignupUi,
    fromCatalog: closeOrReopenASignupFromCatalog,
  },
  'run-a-signup-again': {
    Body: RunASignupAgain,
    ui: runASignupAgainUi,
    fromCatalog: runASignupAgainFromCatalog,
  },
  'put-a-signup-on-your-website': {
    Body: PutASignupOnYourWebsite,
    ui: putASignupOnYourWebsiteUi,
    fromCatalog: putASignupOnYourWebsiteFromCatalog,
  },
  'group-your-slots': {
    Body: GroupYourSlots,
    ui: groupYourSlotsUi,
    fromCatalog: groupYourSlotsFromCatalog,
  },
  'download-who-signed-up': {
    Body: DownloadWhoSignedUp,
    ui: downloadWhoSignedUpUi,
    fromCatalog: downloadWhoSignedUpFromCatalog,
  },
};

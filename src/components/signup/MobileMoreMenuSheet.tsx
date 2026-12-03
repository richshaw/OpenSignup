'use client';

import { useState, type ReactNode } from 'react';
import { XCircle } from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import type { CatalogLocale } from '@/i18n/config';
import type { SignupStatus } from '@/schemas/signups';
import { CloseSignupConfirm } from './CloseSignupConfirm';
import { SHEET_ITEM } from './header-buttons';
import type { SignupHeaderText } from './header-text';
import { useAnnouncedStatusChange } from './HeaderAnnouncer';
import { ReopenSheetItem } from './ReopenButton';
import { StatusActionScope, type StatusChangeAction } from './StatusActionForm';

type MobileMoreMenuSheetProps = {
  open: boolean;
  onClose: () => void;
  status: SignupStatus;
  title: string;
  /** The title's `lang`: the signup's language, where it isn't the header's. */
  titleLang?: CatalogLocale;
  /** `PhonePreviewItem`, and `PhoneRunAgainItem` on a finished signup, rendered on the server. */
  linkItems: ReactNode;
  /** The words of its ✕ and its items, from the server. */
  text: SignupHeaderText;
  closeQuestion: string;
  closeAction: StatusChangeAction;
  reopenAction: StatusChangeAction;
};

/**
 * The phone's More actions: Preview, which a computer has beside Publish and
 * share, and Run it again on a finished signup, then on an open signup Close
 * signup, which asks first, or on a closed one Reopen signup, which doesn't.
 * Publish and Share are in the bar at the bottom of the screen. Close signup
 * runs in a scope of its own here, and Reopen signup in another.
 */
export function MobileMoreMenuSheet({
  open,
  onClose,
  status,
  title,
  titleLang,
  linkItems,
  text,
  closeQuestion,
  closeAction,
  reopenAction,
}: MobileMoreMenuSheetProps) {
  // Close signup asks first, in the sheet, as it does in the ⋯ panel on a
  // computer. The next time the sheet opens, it starts from the menu again,
  // including after Close signup itself shut it by closing the signup.
  const [confirming, setConfirming] = useState(false);
  if (!open && confirming) setConfirming(false);
  const closeSignup = useAnnouncedStatusChange(closeAction, 'closed');

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={titleLang ? <span lang={titleLang}>{title}</span> : title}
      closeLabel={text.closeSheet}
      compact
    >
      <StatusActionScope action={closeSignup}>
        {confirming ? (
          <CloseSignupConfirm phone question={closeQuestion} onNotYet={onClose} text={text.close} />
        ) : (
          <div className="flex flex-col">
            {/* Preview opens a new tab, and Run it again goes to the
                Settings tab, so the sheet closes behind either. */}
            <div onClick={onClose}>{linkItems}</div>
            {status === 'open' ? (
              <button type="button" onClick={() => setConfirming(true)} className={SHEET_ITEM}>
                <XCircle size={16} aria-hidden="true" />
                <span>{text.close.action}</span>
              </button>
            ) : null}
            {status === 'closed' ? (
              <ReopenSheetItem reopenAction={reopenAction} text={text.reopen} />
            ) : null}
          </div>
        )}
      </StatusActionScope>
    </BottomSheet>
  );
}

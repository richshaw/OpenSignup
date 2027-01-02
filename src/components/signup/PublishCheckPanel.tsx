'use client';

import { useId, useRef, type KeyboardEvent, type RefObject } from 'react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { Popover } from '@/components/ui/Popover';
import type { PublishCheckAnswer } from '@/lib/publish-check';
import { OUTLINED, PRIMARY } from './header-buttons';

export interface PublishCheckPanelProps {
  variant: 'desktop' | 'phone';
  /** What Publish's check found, while the panel is open here; null closes it. */
  answer: PublishCheckAnswer | null;
  /** Publish and share, where focus goes back to. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  /** Opens the slot the check is about; false when it can't, and focus comes back here. */
  onFix: () => boolean;
  /** Publishes with an answer to the site's own question, which closes this. */
  onAnswer: (answer: string) => void;
  /** The sheet's ✕ on a phone, from the server. */
  closeLabel: string;
}

/**
 * What Publish's check found, by the button: a popover on a computer, a
 * sheet over the bar on a phone, named by its title and described by its
 * text, focus on its first button. Escape, the sheet's ✕ or Not now puts
 * focus back on Publish and share; the fix leaves it where the fix puts it,
 * or gives it back when the slot isn't one this page has. A refusal by the
 * site's own rule shows here too: its fix is a link (`answer.href`), and when it
 * asks something, either button can be an answer that publishes
 * (`answer.answers`).
 */
export function PublishCheckPanel({
  variant,
  answer,
  triggerRef,
  onClose,
  onFix,
  onAnswer,
  closeLabel,
}: PublishCheckPanelProps) {
  const first = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  // Off once the fix has sent focus to the slot it opens.
  const giveFocusBack = useRef(true);
  const titleId = useId();
  const textId = useId();
  const phone = variant === 'phone';

  // The text and the buttons, below the popover's heading or the sheet's title.
  const body = answer ? (
    <>
      <p
        id={textId}
        className={`${phone ? 'text-[15px]' : 'text-[13.5px]'} leading-normal text-ink`}
      >
        {answer.copy.text}
      </p>
      <CheckActions
        answer={answer}
        phone={phone}
        first={first}
        onFix={() => {
          giveFocusBack.current = !onFix();
        }}
        onClose={onClose}
        onAnswer={onAnswer}
      />
    </>
  ) : null;

  if (!phone) {
    return (
      <Popover
        open={answer !== null}
        onClose={onClose}
        triggerRef={triggerRef}
        initialFocusRef={first}
        labelledBy={titleId}
        describedBy={textId}
        className="flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2.5 p-4"
      >
        <h2 id={titleId} className="text-sm font-semibold text-ink">
          {answer?.copy.title}
        </h2>
        {body}
      </Popover>
    );
  }

  return (
    <BottomSheet
      open={answer !== null}
      onClose={onClose}
      title={answer?.copy.title}
      closeLabel={closeLabel}
      describedBy={textId}
      compact
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        giveFocusBack.current = true;
        first.current?.focus();
      }}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (giveFocusBack.current) triggerRef.current?.focus();
      }}
    >
      <div className="space-y-[18px]">{body}</div>
    </BottomSheet>
  );
}

/**
 * The check's buttons: on a computer the other choice, then the fix (as the
 * mock-up has them); on a phone the fix first, both full width and 48px
 * tall. A site writes its own labels, of any length: on a computer two that
 * don't fit side by side take a line each, and a button grows for a label
 * longer than one line. `first` is the fix, or the other choice when there's
 * no fix. With an `href` the fix is a link: a plain one, since the page is the
 * site's own and can have a root layout of its own, which closes the panel, as
 * it can lead to a part of this very page. A held Enter's repeats press nothing,
 * as on Publish and share: the press that opened the panel put the focus here,
 * and a button can be an answer that publishes.
 */
function CheckActions({
  answer: { copy, href, answers },
  phone,
  first,
  onFix,
  onClose,
  onAnswer,
}: {
  answer: PublishCheckAnswer;
  phone: boolean;
  first: RefObject<(HTMLButtonElement & HTMLAnchorElement) | null>;
  onFix: () => void;
  onClose: () => void;
  onAnswer: (answer: string) => void;
}) {
  const fixAnswer = answers?.fix;
  const otherAnswer = answers?.secondary;
  const button = `inline-flex items-center justify-center rounded-lg px-3.5 py-1.5 text-center [overflow-wrap:anywhere] ${
    phone ? 'min-h-12 w-full text-[15px]' : 'min-h-[34px] text-[13px]'
  }`;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat && e.key === 'Enter') e.preventDefault();
  };
  const fixButton = !copy.fix ? null : href ? (
    <a
      ref={first}
      href={href}
      onClick={onClose}
      onKeyDown={onKeyDown}
      className={`${button} ${PRIMARY}`}
    >
      {copy.fix}
    </a>
  ) : (
    <button
      ref={first}
      type="button"
      onClick={fixAnswer === undefined ? onFix : () => onAnswer(fixAnswer)}
      onKeyDown={onKeyDown}
      className={`${button} ${PRIMARY}`}
    >
      {copy.fix}
    </button>
  );
  const other = (
    <button
      ref={copy.fix ? undefined : first}
      type="button"
      onClick={otherAnswer === undefined ? onClose : () => onAnswer(otherAnswer)}
      onKeyDown={onKeyDown}
      className={`${button} ${OUTLINED} text-ink`}
    >
      {copy.secondary}
    </button>
  );
  return (
    <div className="flex flex-wrap justify-end gap-2 pt-0.5">
      {phone ? fixButton : other}
      {phone ? other : fixButton}
    </div>
  );
}

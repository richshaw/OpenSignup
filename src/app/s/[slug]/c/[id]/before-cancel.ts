/**
 * The element a site's own line about cancelling stands in (`beforeCancel`,
 * src/site/edit-page.tsx): beside the Cancel button, or under it on a phone.
 *
 * It also lays out the row it is in, so the form's JavaScript, which every
 * site sends, says nothing about a line most sites don't have. From `sm` up,
 * Cancel, the line and Save share one row, however long the site's words are:
 * they wrap inside their own boxes, and Save not at all. The selectors stop
 * matching once the form asks if they're sure, with no Save after the line, so
 * the line then goes under the question.
 */
export const BEFORE_CANCEL = {
  id: 'before-cancel',
  className:
    'min-w-0 basis-full break-words text-sm text-ink-muted sm:flex-1 sm:basis-48 sm:[&+button]:shrink-0 sm:[:has(>&+button)]:flex-nowrap',
};

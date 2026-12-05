import { describe, expect, it } from 'vitest';
import { ACTIVITY_EVENTS } from '@/db/schema/activity';
import { DRAFT_UNCHANGED_BY } from './signups';

describe('the activity rows that leave a draft as Magic Compose made it', () => {
  it('are its creation, and looking at it, copying or sharing its link, or a refused publish', () => {
    expect([...DRAFT_UNCHANGED_BY].sort()).toEqual([
      'signup.created',
      'signup.editor_opened',
      'signup.link_copied',
      'signup.link_shared',
      'signup.previewed',
      'signup.publish_refused',
      'signup.viewed',
    ]);
  });

  it('leave out every row a change to its title, description, settings, fields or slots writes', () => {
    const changes = ACTIVITY_EVENTS.filter(
      (event) =>
        event === 'signup.updated' || event.startsWith('field.') || event.startsWith('slot.'),
    );
    expect(changes.length).toBeGreaterThan(0);
    for (const event of changes) expect(DRAFT_UNCHANGED_BY, event).not.toContain(event);
  });

  it('leave out the status changes, a publish among them', () => {
    for (const event of [
      'signup.published',
      'signup.closed',
      'signup.reopened',
      'signup.archived',
      'signup.deleted',
    ] as const) {
      expect(DRAFT_UNCHANGED_BY, event).not.toContain(event);
    }
  });
});

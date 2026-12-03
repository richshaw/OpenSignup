import { describe, expect, it } from 'vitest';
import {
  type Actor,
  canWriteWorkspace,
  requireOrganizerId,
  requireWorkspaceAccess,
  requireWorkspaceWrite,
  workspaceRole,
} from './policy';

function organizer(workspaces: Record<string, 'owner' | 'admin' | 'editor' | 'viewer'>): Actor {
  return {
    kind: 'organizer',
    id: 'org_123',
    email: 'a@b.c',
    workspaceIds: Object.keys(workspaces),
    workspaceRoles: workspaces,
  };
}

describe('policy', () => {
  it('workspaceRole returns the role for a member', () => {
    const a = organizer({ ws_one: 'editor' });
    expect(workspaceRole(a, 'ws_one')).toBe('editor');
  });

  it('requireWorkspaceAccess allows owner', () => {
    const a = organizer({ ws_one: 'owner' });
    expect(() => requireWorkspaceAccess(a, 'ws_one')).not.toThrow();
  });

  it('requireWorkspaceAccess rejects non-member', () => {
    const a = organizer({ ws_one: 'owner' });
    expect(() => requireWorkspaceAccess(a, 'ws_other')).toThrow(/not a member/);
  });

  it('requireWorkspaceWrite blocks viewer', () => {
    const a = organizer({ ws_one: 'viewer' });
    expect(() => requireWorkspaceWrite(a, 'ws_one')).toThrow(/cannot modify/);
  });

  it('requireWorkspaceWrite allows editor', () => {
    const a = organizer({ ws_one: 'editor' });
    expect(() => requireWorkspaceWrite(a, 'ws_one')).not.toThrow();
  });

  it('anonymous cannot access workspace', () => {
    const anon: Actor = { kind: 'anonymous' };
    expect(() => requireWorkspaceAccess(anon, 'ws_any')).toThrow(/sign in required/);
  });

  it('anonymous cannot write to workspace', () => {
    const anon: Actor = { kind: 'anonymous' };
    expect(() => requireWorkspaceWrite(anon, 'ws_any')).toThrow(/sign in required/);
  });

  it('organizer from different workspace cannot write', () => {
    const a = organizer({ ws_one: 'owner' });
    expect(() => requireWorkspaceWrite(a, 'ws_other')).toThrow(/not a member/);
  });

  it('workspaceRole returns null for anon and unknown ws', () => {
    const a = organizer({ ws_one: 'owner' });
    expect(workspaceRole(a, 'ws_unknown')).toBeNull();
    expect(workspaceRole({ kind: 'anonymous' }, 'ws_one')).toBeNull();
  });

  it('requireOrganizerId returns the organizer id', () => {
    const a = organizer({ ws_one: 'owner' });
    expect(requireOrganizerId(a)).toBe('org_123');
  });

  it('requireOrganizerId throws for anonymous actor', () => {
    const anon: Actor = { kind: 'anonymous' };
    expect(() => requireOrganizerId(anon)).toThrow(/sign in required/);
  });

  it('requireOrganizerId throws for participant actor', () => {
    const participant: Actor = {
      kind: 'participant',
      signupId: 'sig_1',
      participantId: 'par_1',
      commitmentId: 'com_1',
    };
    expect(() => requireOrganizerId(participant)).toThrow(/sign in required/);
  });

  // What a screen asks before it offers a change, so a viewer isn't shown a
  // control they'd be refused on pressing. The write itself still goes
  // through requireWorkspaceWrite.
  describe('canWriteWorkspace', () => {
    it.each(['owner', 'admin', 'editor'] as const)('says an %s can write', (role) => {
      expect(canWriteWorkspace(organizer({ ws_one: role }), 'ws_one')).toBe(true);
    });

    it('says a viewer can’t, as requireWorkspaceWrite refuses one', () => {
      expect(canWriteWorkspace(organizer({ ws_one: 'viewer' }), 'ws_one')).toBe(false);
    });

    it('says nobody can write to a workspace they aren’t in, or a row with none', () => {
      const a = organizer({ ws_one: 'owner' });
      expect(canWriteWorkspace(a, 'ws_other')).toBe(false);
      expect(canWriteWorkspace(a, null)).toBe(false);
      expect(canWriteWorkspace({ kind: 'anonymous' }, 'ws_one')).toBe(false);
    });
  });

  describe('a row with no workspace', () => {
    const participant: Actor = {
      kind: 'participant',
      signupId: 'sig_1',
      participantId: 'par_1',
      commitmentId: 'com_1',
    };

    it('is refused to an anonymous actor', () => {
      const anon: Actor = { kind: 'anonymous' };
      expect(() => requireWorkspaceAccess(anon, null)).toThrow(/sign in required/);
      expect(() => requireWorkspaceWrite(anon, null)).toThrow(/sign in required/);
    });

    it('is refused to a participant', () => {
      expect(() => requireWorkspaceAccess(participant, null)).toThrow(/sign in required/);
      expect(() => requireWorkspaceWrite(participant, null)).toThrow(/sign in required/);
    });

    it('is refused to an organizer, member of nothing or of other workspaces', () => {
      for (const a of [organizer({}), organizer({ ws_one: 'owner' })]) {
        expect(() => requireWorkspaceAccess(a, null)).toThrow(/not a member/);
        expect(() => requireWorkspaceWrite(a, null)).toThrow(/not a member/);
      }
    });
  });
});

import { and, eq, inArray, like } from 'drizzle-orm';
import { decodeJwt } from 'jose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The seam derives issuer and resource from AUTH_URL; point it at this
// test's provider rather than the local dev origin. Everything else
// (DATABASE_URL, AUTH_SECRET) comes from the real env.
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...actual,
    getEnv: () => ({ ...actual.getEnv(), AUTH_URL: 'https://signup.example.org' }),
  };
});
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { organizers } from '@/db/schema/organizers';
import { oauthRecords, oauthSigningKeys } from '@/db/schema/oauth';
import { signups } from '@/db/schema/signups';
import { workspaceMembers } from '@/db/schema/members';
import { workspaces } from '@/db/schema/workspaces';
import { rateLimits } from '@/db/schema/rate-limits';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { RateLimits, chargeRateLimit } from '@/lib/rate-limit';
import { POST as mcpRoute } from '@/app/api/mcp/route';
import { createVerifier, resolveBearerActor } from '@/auth/bearer';
import { TOOLS } from '@/mcp/tools';
import { readRpc } from '@/mcp/testing/rpc';
import { createSignup } from '@/services/signups';
import { loadOrganizerSessionById, toActor } from '@/auth/organizer-session';
import { DrizzleOidcAdapter } from './adapter';
import { OAUTH_TTL } from './config';
import {
  ensureGrant,
  findGrantIdFor,
  listConnectedApps,
  revokeConnectedApp,
  touchGrantUsed,
} from './grants';
import { allowCimdFetch } from './instance';
import { loadOrCreateSigningKeys } from './keys';
import { buildProvider, type ProviderDeps } from './provider';
import { RESOURCE_SCOPES, isScope } from './scopes';
import {
  codeFromRedirect,
  createDriver,
  exchangeCode,
  finishInteraction,
  interactionDetails,
  pkcePair,
  refresh,
  resume,
  startAuthorization,
  type Driver,
} from './testing/flow-driver';
import { OTHER_LOCALE } from '@/i18n/testing/locales';

/**
 * The authorization code flow against real Postgres: the Drizzle adapter,
 * database-backed signing keys, grant listing/revocation, and the bearer
 * seam producing the same Actor the cookie path does.
 */

const ISSUER = 'https://signup.example.org';
const RESOURCE = `${ISSUER}/api/mcp`;
const CLIENT = 'https://client.example/oauth/metadata.json';
/** Serves CLIENT's document, so the `client_id` inside it does not match. */
const MISMATCHED_CLIENT = 'https://client.example/other.json';
/** A client on a host of its own, so its origin's fetch budget is its test's alone. */
const CONNECTED_CLIENT = 'https://connected.example/oauth/client.json';
const REDIRECT = 'http://localhost/callback';
/** The `dispatcher` oidc-provider handed the fetch stub, by URL. */
const fetchDispatchers = new Map<string, unknown>();

const db = getDb();
let d: Driver;
/** What `d`'s provider was built from, for a second provider with a fresh CIMD cache. */
let providerDeps: ProviderDeps;
let organizerId: string;
let workspaceId: string;
let organizerActor: Actor;

const cimdDocument = {
  client_id: CLIENT,
  client_name: 'Example Assistant',
  redirect_uris: ['http://localhost/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

/** ChatGPT's document names `private_key_jwt` but also supports `none`. */
const CHATGPT = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const chatgptDocument = {
  client_id: CHATGPT,
  client_name: 'ChatGPT',
  redirect_uris: [CHATGPT_REDIRECT],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'private_key_jwt',
  token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
  token_endpoint_auth_signing_alg: 'RS256',
  jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
};

beforeAll(async () => {
  await db.delete(oauthRecords);
  await db.delete(oauthSigningKeys);
  organizerId = makeId('org');
  workspaceId = makeId('ws');
  await db.insert(organizers).values({
    id: organizerId,
    email: `${organizerId}@example.com`,
    defaultWorkspaceId: workspaceId,
  });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: organizerId.toLowerCase(),
    name: 'Flow',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
  organizerActor = toActor(await loadOrganizerSessionById(db, organizerId));

  const keys = await loadOrCreateSigningKeys(db);
  providerDeps = {
    issuer: ISSUER,
    resource: RESOURCE,
    jwks: { keys: keys.privateKeys },
    cookieKeys: ['test'],
    adapter: DrizzleOidcAdapter,
    staticClients: [],
    organizerExists: async (id) =>
      Boolean(
        (await db.select({ id: organizers.id }).from(organizers).where(eq(organizers.id, id)))[0],
      ),
    findGrantId: (a, c) => findGrantIdFor(db, a, c),
    allowCimdFetch: async () => true,
    onGrantUsed: (g) => touchGrantUsed(db, g),
    errorPageLocale: 'en',
    // Serve the CIMD document without a network. MISMATCHED_CLIENT gets the
    // same document, whose `client_id` is CLIENT, so its test reaches the
    // provider's id check instead of stopping at a 404.
    fetch: async (url, init) => {
      fetchDispatchers.set(String(url), (init as { dispatcher?: unknown } | undefined)?.dispatcher);
      if (String(url) === CLIENT || String(url) === MISMATCHED_CLIENT) {
        return new Response(JSON.stringify(cimdDocument), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (String(url) === CONNECTED_CLIENT) {
        return new Response(JSON.stringify({ ...cimdDocument, client_id: CONNECTED_CLIENT }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (String(url) === CHATGPT) {
        return new Response(JSON.stringify(chatgptDocument), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  };
  d = createDriver(buildProvider(providerDeps), ISSUER);
});

afterAll(async () => {
  await db.delete(oauthRecords);
  await db.delete(oauthSigningKeys);
  await db.delete(activity).where(like(activity.eventType, 'oauth.%'));
  // Like the oauth.* rows, a failed call's row has no signup or workspace to
  // cascade from.
  await db
    .delete(activity)
    .where(and(eq(activity.eventType, 'mcp.call_failed'), eq(activity.actorId, organizerId)));
  // Signups first: `signups.organizer_id` is ON DELETE restrict, so the
  // organizer below cannot go while a signup a tool created still points at
  // it. Their activity rows cascade from the signup and workspace deletes.
  await db.delete(signups).where(eq(signups.workspaceId, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
});

/** Run a full authorization for `scopes` and return the token response. */
async function mintToken(
  scopes: string[],
  clientId = CLIENT,
): Promise<{ access_token: string; refresh_token?: string }> {
  const { verifier, challenge } = pkcePair();
  const started = await startAuthorization(d, {
    clientId,
    redirectUri: REDIRECT,
    scope: scopes.join(' '),
    resource: RESOURCE,
    challenge,
  });
  await approve(started.uid, scopes);
  const { code } = codeFromRedirect(await resume(d, started.uid));
  const res = await exchangeCode(d, {
    clientId,
    redirectUri: REDIRECT,
    code,
    verifier,
    resource: RESOURCE,
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
}

/** POST a JSON-RPC body to the real MCP route with a bearer token. */
function callMcp(token: string, body: unknown): Promise<Response> {
  return mcpRoute(
    new Request(RESOURCE, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
    }),
  );
}

async function approve(uid: string, scopes: string[]): Promise<string> {
  const details = await interactionDetails(d, uid);
  const clientId = String(details.params.client_id);
  // The same split the consent decision makes before it calls ensureGrant.
  const { grantId } = await ensureGrant(db, d.provider, {
    accountId: organizerId,
    clientId,
    clientName: 'Example Assistant',
    resource: RESOURCE,
    oidcScopes: scopes.filter((s) => isScope(s) || s === 'openid'),
    resourceScopes: scopes.filter((s) => (RESOURCE_SCOPES as readonly string[]).includes(s)),
  });
  const r = await finishInteraction(d, uid, {
    login: { accountId: organizerId },
    consent: { grantId },
  });
  expect(r.status).toBe(303);
  return grantId;
}

describe('authorization code flow on Postgres', () => {
  it('identifies a CIMD client with no pre-registration and fetches its document once', async () => {
    const { verifier, challenge } = pkcePair();
    const first = await startAuthorization(d, {
      clientId: CLIENT,
      redirectUri: 'http://localhost:61000/callback',
      scope: 'signups:read signups:write',
      resource: RESOURCE,
      challenge,
    });
    expect(first.response.status).toBe(303);
    expect(first.response.headers.get('location')).toMatch(/^\/oauth\/consent\//);

    const grantId = await approve(first.uid, ['signups:read', 'signups:write']);
    const { code } = codeFromRedirect(await resume(d, first.uid));
    const tokenRes = await exchangeCode(d, {
      clientId: CLIENT,
      redirectUri: 'http://localhost:61000/callback',
      code,
      verifier,
      resource: RESOURCE,
    });
    expect(tokenRes.status, await tokenRes.clone().text()).toBe(200);
    const tokens = await tokenRes.json();
    expect(decodeJwt(tokens.access_token).sub).toBe(organizerId);

    // The verifier alone maps the token to the organizer…
    const v = createVerifier({
      issuer: ISSUER,
      resource: RESOURCE,
      loadKeys: async () => ({ keys: (await loadOrCreateSigningKeys(db)).publicKeys }),
    });
    const info = await v.verifyAccessToken(tokens.access_token);
    expect(toActor(await loadOrganizerSessionById(db, String(info.extra?.sub)))).toEqual(
      organizerActor,
    );

    // …and the seam itself, given a real request, yields the same Actor the
    // cookie path builds, the token's scopes, and the SDK's challenges.
    const bearer = (token?: string) =>
      new Request(RESOURCE, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    const seam = await resolveBearerActor(bearer(tokens.access_token));
    expect(seam.ok).toBe(true);
    if (seam.ok) {
      // Same actor the cookie path builds, plus the app that carried it.
      expect(seam.organizer.actor).toEqual({ ...organizerActor, via: { clientId: CLIENT } });
      expect(seam.organizer.scopes).toEqual(['signups:read', 'signups:write']);
      expect(seam.organizer.clientId).toBe(CLIENT);
      expect(seam.organizer.defaultWorkspaceId).toBe(workspaceId);
      expect(seam.organizer.workspaces).toEqual([
        { id: workspaceId, slug: organizerId.toLowerCase(), name: 'Flow', role: 'owner' },
      ]);
      expect(seam.authInfo).toMatchObject({
        token: tokens.access_token,
        clientId: CLIENT,
        scopes: ['signups:read', 'signups:write'],
      });
      expect(seam.organizer.locale).toBeNull();
    }
    // The organizer's saved language rides along raw, even one that names no
    // language, and stays off the actor: the cookie path's actor still matches.
    for (const saved of [OTHER_LOCALE, 'not a language at all']) {
      await db.update(organizers).set({ locale: saved }).where(eq(organizers.id, organizerId));
      const withLocale = await resolveBearerActor(bearer(tokens.access_token));
      expect(withLocale.ok).toBe(true);
      if (withLocale.ok) {
        expect(withLocale.organizer.locale).toBe(saved);
        expect(withLocale.organizer.actor).toEqual({
          ...organizerActor,
          via: { clientId: CLIENT },
        });
      }
      expect(toActor(await loadOrganizerSessionById(db, organizerId))).toEqual(organizerActor);
    }
    await db.update(organizers).set({ locale: null }).where(eq(organizers.id, organizerId));
    const noHeader = await resolveBearerActor(bearer());
    expect(noHeader.ok).toBe(false);
    if (!noHeader.ok) {
      expect(noHeader.response.status).toBe(401);
      expect(noHeader.response.headers.get('www-authenticate')).toContain(
        'resource_metadata="https://signup.example.org/.well-known/oauth-protected-resource/api/mcp"',
      );
    }
    const garbage = await resolveBearerActor(bearer('not.a.jwt'));
    expect(garbage.ok).toBe(false);
    if (!garbage.ok) expect(garbage.response.status).toBe(401);
    const stepUp = await resolveBearerActor(bearer(tokens.access_token), {
      requiredScopes: ['commitments:read'],
    });
    expect(stepUp.ok).toBe(false);
    if (!stepUp.ok) {
      expect(stepUp.response.status).toBe(403);
      const challenge = stepUp.response.headers.get('www-authenticate') ?? '';
      expect(challenge).toContain('error="insufficient_scope"');
      expect(challenge).toContain('scope="commitments:read"');
      expect(challenge).toContain(
        'resource_metadata="https://signup.example.org/.well-known/oauth-protected-resource/api/mcp"',
      );
    }

    // Grant bookkeeping.
    const apps = await listConnectedApps(db, organizerActor);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      grantId,
      client: { domain: 'client.example', name: 'Example Assistant', isUrl: true },
      scopes: ['signups:read', 'signups:write'],
    });
    // `onGrantUsed` runs off the provider's grant.success event without
    // being awaited by the token response; give it a moment.
    await expect
      .poll(async () => (await listConnectedApps(db, organizerActor))[0]?.lastUsedAt, {
        timeout: 2000,
      })
      .toBeInstanceOf(Date);
    expect(apps[0]!.expiresAt!.getTime() - Date.now()).toBeGreaterThan(
      (OAUTH_TTL.GRANT_MAX - 60) * 1000,
    );

    // Re-approving extends the same grant rather than creating a second one.
    const second = await startAuthorization(d, {
      clientId: CLIENT,
      redirectUri: REDIRECT,
      scope: 'signups:read signups:write commitments:read',
      resource: RESOURCE,
      challenge: pkcePair().challenge,
    });
    const sameGrant = await approve(second.uid, [
      'signups:read',
      'signups:write',
      'commitments:read',
    ]);
    expect(sameGrant).toBe(grantId);
    expect((await listConnectedApps(db, organizerActor))[0]?.scopes).toEqual([
      'signups:read',
      'signups:write',
      'commitments:read',
    ]);

    // The earlier refresh token does not gain the new scope.
    const r1 = await refresh(d, { clientId: CLIENT, refreshToken: tokens.refresh_token });
    expect(r1.status).toBe(200);
    expect(decodeJwt((await r1.json()).access_token).scope).toBe('signups:read signups:write');

    // Nobody else can see or revoke it.
    const stranger: Actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'x@example.com',
      workspaceIds: [],
      workspaceRoles: {},
    };
    expect(await listConnectedApps(db, stranger)).toEqual([]);
    await expect(revokeConnectedApp(db, d.provider, stranger, grantId)).rejects.toMatchObject({
      serviceError: { code: 'not_found' },
    });
    await expect(
      revokeConnectedApp(db, d.provider, { kind: 'anonymous' }, grantId),
    ).rejects.toMatchObject({ serviceError: { code: 'unauthorized' } });

    // Disconnect: grant gone, refresh tokens gone, activity written.
    await revokeConnectedApp(db, d.provider, organizerActor, grantId);
    expect(await listConnectedApps(db, organizerActor)).toEqual([]);
    // Only the consumed Interaction (a 15-minute record) may still carry the grant id.
    const rows = await db
      .select({ model: oauthRecords.model })
      .from(oauthRecords)
      .where(eq(oauthRecords.grantId, grantId));
    expect(rows.filter((r) => r.model !== 'Interaction')).toEqual([]);
    expect(
      await db
        .select({ id: oauthRecords.id })
        .from(oauthRecords)
        .where(eq(oauthRecords.id, grantId)),
    ).toEqual([]);
    const events = await db
      .select({ e: activity.eventType, actorType: activity.actorType, payload: activity.payload })
      .from(activity)
      .where(eq(activity.actorId, organizerId));
    const revoked = events.find((r) => r.e === 'oauth.grant_revoked');
    // The organizer did this from their own Connected apps page, not through a
    // token, so the row names them and no connected app.
    expect(revoked?.actorType).toBe('organizer');
    expect(revoked?.payload).not.toHaveProperty('viaClientId');
  });

  it('serves the MCP tools over the real endpoint with a real token', async () => {
    const tokens = await mintToken(['signups:read', 'signups:write']);

    const listed = await callMcp(tokens.access_token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(listed.status).toBe(200);
    const listedBody = await readRpc<{ result: { tools: { name: string }[] } }>(listed);
    expect(listedBody?.result.tools.map((t) => t.name).sort()).toEqual(
      TOOLS.map((t) => t.name).sort(),
    );

    const created = await callMcp(tokens.access_token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'create_signup',
        arguments: {
          title: 'Token test',
          fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
          slots: [{ values: { a: 'x' } }],
        },
      },
    });
    expect(created.status).toBe(200);
    const createdResult = (
      await readRpc<{
        result: { isError?: boolean; structuredContent: { signup: { id: string } } };
      }>(created)
    )?.result;
    expect(createdResult?.isError, JSON.stringify(createdResult)).toBeFalsy();
    const signupId = createdResult!.structuredContent.signup.id;
    expect(signupId).toMatch(/^sig_/);

    // The change is attributed to the app that made it.
    const [createdRow] = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.created')));
    expect(createdRow?.payload).toMatchObject({ viaClientId: CLIENT, templateId: 'mcp' });
  });

  it('records a refused tool call as mcp.call_failed, with nothing the call sent', async () => {
    const tokens = await mintToken(['signups:read', 'signups:write']);
    // Only this call's row: start from none.
    const failedCall = and(
      eq(activity.eventType, 'mcp.call_failed'),
      eq(activity.actorId, organizerId),
    );
    await db.delete(activity).where(failedCall);

    const refused = await callMcp(tokens.access_token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'create_signup',
        arguments: {
          title: 'a',
          fields: [{ ref: 'what', label: 'What to bring', fieldType: 'text' }],
          slots: [{ values: { what: 'Lemon bars' } }],
        },
      },
    });
    expect(refused.status).toBe(200);
    const result = (
      await readRpc<{
        result: { isError?: boolean; structuredContent: { error: { code: string } } };
      }>(refused)
    )?.result;
    expect(result?.isError).toBe(true);
    expect(result?.structuredContent.error.code).toBe('invalid_input');

    expect(
      await db
        .select({
          actorId: activity.actorId,
          actorType: activity.actorType,
          signupId: activity.signupId,
          workspaceId: activity.workspaceId,
          payload: activity.payload,
        })
        .from(activity)
        .where(failedCall),
    ).toEqual([
      {
        actorId: organizerId,
        actorType: 'organizer',
        signupId: null,
        workspaceId: null,
        payload: {
          tool: 'create_signup',
          code: 'invalid_input',
          reason: 'title_too_short',
          viaClientId: CLIENT,
        },
      },
    ]);
  });

  it('answers a read-only token with the step-up challenge for a write tool, and still serves reads', async () => {
    // Seed the row this test reads back. Asserting on a signup an earlier test
    // happened to create made this one fail when run alone or reordered.
    const seeded = await createSignup(db, organizerActor, workspaceId, {
      title: 'Read-only listing',
    });
    expect(seeded.ok, JSON.stringify(seeded)).toBe(true);

    // The grant already carries write from the tests above; the issued
    // token's scope follows the request, not the grant.
    const readOnly = await mintToken(['signups:read']);
    expect(decodeJwt(readOnly.access_token).scope).toBe('signups:read');

    const stepUp = await callMcp(readOnly.access_token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_signup', arguments: {} },
    });
    expect(stepUp.status).toBe(403);
    expect(stepUp.headers.get('www-authenticate')).toContain('scope="signups:write"');

    const read = await callMcp(readOnly.access_token, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_signups', arguments: {} },
    });
    expect(read.status).toBe(200);
    const readResult = (
      await readRpc<{
        result: { isError?: boolean; structuredContent: { signups: { title: string }[] } };
      }>(read)
    )?.result;
    expect(readResult?.isError, JSON.stringify(readResult)).toBeFalsy();
    expect(readResult!.structuredContent.signups.map((s) => s.title)).toContain(
      'Read-only listing',
    );
  });

  it('connects a ChatGPT-shaped CIMD client as a public client', async () => {
    const { verifier, challenge } = pkcePair();
    const started = await startAuthorization(d, {
      clientId: CHATGPT,
      redirectUri: CHATGPT_REDIRECT,
      scope: 'signups:read',
      resource: RESOURCE,
      challenge,
    });
    expect(started.response.status, await started.response.clone().text()).toBe(303);
    expect(started.response.headers.get('location')).toMatch(/^\/oauth\/consent\//);

    await approve(started.uid, ['signups:read']);
    const { code } = codeFromRedirect(await resume(d, started.uid));
    const tokenRes = await exchangeCode(d, {
      clientId: CHATGPT,
      redirectUri: CHATGPT_REDIRECT,
      code,
      verifier,
      resource: RESOURCE,
    });
    expect(tokenRes.status, await tokenRes.clone().text()).toBe(200);
    const tokens = await tokenRes.json();
    expect(decodeJwt(tokens.access_token)).toMatchObject({ sub: organizerId, client_id: CHATGPT });

    const r1 = await refresh(d, { clientId: CHATGPT, refreshToken: tokens.refresh_token });
    expect(r1.status, await r1.clone().text()).toBe(200);
  });

  it('rejects a CIMD client whose document does not match its id', async () => {
    const { challenge } = pkcePair();
    const r = await startAuthorization(d, {
      clientId: MISMATCHED_CLIENT,
      redirectUri: REDIRECT,
      scope: 'signups:read',
      challenge,
    });
    const body = await r.response.text();
    expect(r.response.status).toBe(400);
    expect(body).toContain('<code>invalid_client</code>');
    expect(body).toContain(
      'client_id metadata document client_id does not match the expected value',
    );
  });

  // What rejects this client is the 404 from this file's `fetch` stub, not
  // anything about loopback. The defence against fetching a special-use
  // address (localhost, private ranges) is oidc-provider's own: in 9.12.2 its
  // fetch helper (lib/helpers/fetch_request.js) hands `configuration.fetch` a
  // dispatcher that destroys any socket to such an address, when it can set
  // one up (it only warns otherwise). Production passes no `fetch`
  // (src/oauth/instance.ts), so the library's default fetch uses that
  // dispatcher. The stub here never opens a socket, so this test only checks
  // that the dispatcher was handed over, not that it blocks anything; nothing
  // in this repo guards a loopback id before the fetch either.
  it('rejects a client id whose metadata document cannot be fetched', async () => {
    const { challenge } = pkcePair();
    const loopbackId = 'https://localhost/metadata.json';
    const r = await startAuthorization(d, {
      clientId: loopbackId,
      redirectUri: REDIRECT,
      scope: 'signups:read',
      challenge,
    });
    const body = await r.response.text();
    expect(r.response.status).toBe(400);
    expect(body).toContain('invalid_client');
    expect(body).toContain('client_id metadata document fetch failed');
    expect(fetchDispatchers.get(loopbackId)).toBeDefined();
  });
});

describe("a connected client's metadata document", () => {
  const origin = new URL(CONNECTED_CLIENT).origin;
  const clearOriginBudget = () =>
    db
      .delete(rateLimits)
      .where(
        and(
          inArray(rateLimits.bucket, [
            RateLimits.oauthCimdPerOrigin.bucket,
            RateLimits.oauthCimdConnectedPerOrigin.bucket,
          ]),
          eq(rateLimits.subject, origin),
        ),
      );
  beforeEach(clearOriginBudget);
  afterEach(clearOriginBudget);

  /**
   * A provider behind the real fetch gate whose cache holds no client's
   * document yet, as on another machine, after a restart, or once a cached
   * copy has expired.
   */
  function freshProvider(): Driver {
    return createDriver(
      buildProvider({ ...providerDeps, allowCimdFetch: (id) => allowCimdFetch(db, id) }),
      ISSUER,
    );
  }

  it("isn't refused while the client has a live grant, when its origin's budget is spent", async () => {
    const tokens = await mintToken(['signups:read'], CONNECTED_CLIENT);
    const grantId = await findGrantIdFor(db, organizerId, CONNECTED_CLIENT);
    expect(grantId).toBeDefined();
    // Every fetch from the client's host for this hour is used up.
    await chargeRateLimit(
      db,
      RateLimits.oauthCimdPerOrigin,
      origin,
      RateLimits.oauthCimdPerOrigin.max,
    );

    // The token still renews where the document has to be fetched again.
    const renewed = await refresh(freshProvider(), {
      clientId: CONNECTED_CLIENT,
      refreshToken: tokens.refresh_token!,
    });
    expect(renewed.status, await renewed.clone().text()).toBe(200);

    // A client on the same host that nobody has approved is still refused…
    const unapproved = await startAuthorization(freshProvider(), {
      clientId: `${origin}/oauth/unapproved.json`,
      redirectUri: REDIRECT,
      scope: 'signups:read',
      challenge: pkcePair().challenge,
    });
    expect(unapproved.response.status).toBe(400);
    expect(await unapproved.response.text()).toContain(
      'client_id metadata document fetch not allowed',
    );

    // …and so is this one once the organizer disconnects it.
    await revokeConnectedApp(db, d.provider, organizerActor, grantId!);
    const disconnected = await startAuthorization(freshProvider(), {
      clientId: CONNECTED_CLIENT,
      redirectUri: REDIRECT,
      scope: 'signups:read',
      challenge: pkcePair().challenge,
    });
    expect(disconnected.response.status).toBe(400);
    expect(await disconnected.response.text()).toContain(
      'client_id metadata document fetch not allowed',
    );
  });
});

describe('ensureGrant', () => {
  it('serializes concurrent approvals so one organizer + client ends with exactly one grant', async () => {
    const clientId = 'https://racer.example/meta.json';
    const input = {
      accountId: organizerId,
      clientId,
      clientName: 'Racer',
      resource: RESOURCE,
      oidcScopes: [] as string[],
      resourceScopes: ['signups:read'],
    };
    const results = await Promise.all([
      ensureGrant(db, d.provider, input),
      ensureGrant(db, d.provider, { ...input, resourceScopes: ['signups:write'] }),
      ensureGrant(db, d.provider, input),
    ]);
    const ids = new Set(results.map((r) => r.grantId));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.extended)).toHaveLength(2);
    const rows = await db
      .select({ id: oauthRecords.id })
      .from(oauthRecords)
      .where(and(eq(oauthRecords.model, 'Grant'), eq(oauthRecords.clientId, clientId)));
    expect(rows).toHaveLength(1);
    const apps = await listConnectedApps(db, organizerActor);
    // Which racer wins decides the order; only the union is deterministic.
    expect(
      [...(apps.find((a) => a.client.domain === 'racer.example')?.scopes ?? [])].sort(),
    ).toEqual(['signups:read', 'signups:write']);
    await revokeConnectedApp(db, d.provider, organizerActor, [...ids][0]!);
  });
});

describe('resolveBearerActor for an organizer that no longer exists', () => {
  it('rejects the token as invalid rather than producing an anonymous actor', async () => {
    const ghostId = makeId('org');
    await db.insert(organizers).values({ id: ghostId, email: `${ghostId}@example.com` });
    // A fresh browser: the shared jar carries the first organizer's provider session.
    const g = createDriver(d.provider, ISSUER);
    const { verifier, challenge } = pkcePair();
    const { uid } = await startAuthorization(g, {
      clientId: CLIENT,
      redirectUri: REDIRECT,
      scope: 'signups:read',
      challenge,
    });
    const details = await interactionDetails(g, uid);
    const grant = new g.provider.Grant({
      accountId: ghostId,
      clientId: String(details.params.client_id),
    });
    grant.addOIDCScope('signups:read');
    grant.addResourceScope(RESOURCE, 'signups:read');
    const grantId = await grant.save();
    await finishInteraction(g, uid, { login: { accountId: ghostId }, consent: { grantId } });
    const { code } = codeFromRedirect(await resume(g, uid));
    const exchanged = await exchangeCode(g, {
      clientId: CLIENT,
      redirectUri: REDIRECT,
      code,
      verifier,
    });
    const tokens = await exchanged.json();
    expect(exchanged.status, JSON.stringify(tokens)).toBe(200);
    await db.delete(organizers).where(eq(organizers.id, ghostId));
    const r = await resolveBearerActor(
      new Request(RESOURCE, { headers: { authorization: `Bearer ${tokens.access_token}` } }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(401);
      expect(
        r.response.headers.get('www-authenticate'),
        r.response.headers.get('www-authenticate') ?? '',
      ).toContain('unknown account');
    }
  });
});

import Provider, {
  errors,
  interactionPolicy,
  type AdapterConstructor,
  type AdapterFactory,
  type ClientMetadata,
  type Configuration,
  type KoaContextWithOIDC,
} from 'oidc-provider';
import type { JWK } from 'jose';
import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { log } from '@/lib/log';
import {
  OAUTH_COOKIES,
  OAUTH_ROUTES,
  OAUTH_SESSION_COOKIE_PATH,
  OAUTH_TTL,
  PROVIDER_SCOPES,
  RESOURCE_SCOPE_STRING,
  SIGNING_ALG,
  consentPath,
} from './config';
import type { StaticClient } from './static-clients';

/**
 * Everything the provider needs from the outside world, so the configuration
 * can be exercised in a unit test with an in-memory adapter and no database.
 * `getProvider()` in `./instance.ts` wires the real dependencies.
 */
export interface ProviderDeps {
  issuer: string;
  /** The MCP endpoint URL; the only resource tokens are ever bound to. */
  resource: string;
  /** Private signing keys, newest first. */
  jwks: { keys: JWK[] };
  /** Keys used to sign the provider's cookies. */
  cookieKeys: string[];
  adapter?: AdapterConstructor | AdapterFactory;
  staticClients: StaticClient[];
  /** Whether the organizer behind `sub` still exists; false invalidates tokens. */
  organizerExists(id: string): Promise<boolean>;
  /** An existing grant to extend rather than duplicate, if any. */
  findGrantId(accountId: string, clientId: string): Promise<string | undefined>;
  /** Rate-limit gate in front of every CIMD metadata fetch. */
  allowCimdFetch(clientId: string): Promise<boolean>;
  /** Called after any successful token-endpoint use of a grant. */
  onGrantUsed(grantId: string): Promise<void>;
  /**
   * The language of the error page a browser is shown (`renderErrorPage`):
   * the instance's (`signInLocale`), since the provider doesn't know who is
   * signed in.
   */
  errorPageLocale: CatalogLocale;
  /**
   * Override outbound HTTP (CIMD documents) — tests only. oidc-provider passes
   * `init.dispatcher`, the agent that refuses loopback and private addresses;
   * a `fetch` that opens real sockets must forward it, or that protection is
   * silently off.
   */
  fetch?: Configuration['fetch'];
}

export function buildProvider(deps: ProviderDeps): Provider {
  const config: Configuration = {
    adapter: deps.adapter,
    jwks: deps.jwks,
    clients: deps.staticClients.map(toClientMetadata),
    clientDefaults: {
      // RFC 8252 §7.3: loopback redirect URIs match on any port. Every MCP
      // client we care about is a native app with an ephemeral callback port
      // and a CIMD document that lists the port-less form.
      application_type: 'native',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      // Also the default alg for JWT access tokens; our keystore is EC only.
      id_token_signed_response_alg: SIGNING_ALG,
    },
    clientAuthMethods: ['none'],
    extraClientMetadata: {
      properties: ['token_endpoint_auth_methods_supported'],
      validator: publicIfNoneSupported,
    },
    responseTypes: ['code'],
    scopes: PROVIDER_SCOPES,
    claims: { openid: ['sub'] },
    pkce: { required: () => true },
    routes: OAUTH_ROUTES,
    cookies: {
      keys: deps.cookieKeys,
      names: OAUTH_COOKIES,
      long: { path: OAUTH_SESSION_COOKIE_PATH, sameSite: 'lax', httpOnly: true },
      short: { sameSite: 'lax', httpOnly: true },
    },
    ttl: {
      AccessToken: OAUTH_TTL.ACCESS_TOKEN,
      AuthorizationCode: OAUTH_TTL.AUTHORIZATION_CODE,
      Interaction: OAUTH_TTL.INTERACTION,
      Session: OAUTH_TTL.SESSION,
      Grant: OAUTH_TTL.GRANT_MAX,
      // Rotation hands out a fresh window each time, but never past
      // GRANT_MAX from the original approval: `iiat` is copied across
      // rotations, so this is the hard ceiling regardless of activity.
      RefreshToken: (_ctx, token) => {
        const now = Math.floor(Date.now() / 1000);
        const first = (token as { iiat?: number; iat?: number }).iiat ?? token.iat ?? now;
        const remaining = first + OAUTH_TTL.GRANT_MAX - now;
        return Math.max(1, Math.min(OAUTH_TTL.REFRESH_TOKEN, remaining));
      },
    },
    rotateRefreshToken: true,
    // Every client is a long-lived agent; `offline_access` is accepted but not
    // required, since not every MCP client sends it.
    issueRefreshToken: async () => true,
    // Refresh tokens outlive the provider's login session. Without this a
    // refresh silently fails once the OP session (a day, see SESSION) ends.
    expiresWithSession: async () => false,
    interactions: {
      policy: alwaysConsentPolicy(),
      url: (_ctx, interaction) => consentPath(interaction.uid),
    },
    async loadExistingGrant(ctx) {
      const fromResult = ctx.oidc.result?.consent?.grantId;
      if (typeof fromResult === 'string') return ctx.oidc.provider.Grant.find(fromResult);
      const accountId = ctx.oidc.session?.accountId;
      const clientId = ctx.oidc.client?.clientId;
      if (!accountId || !clientId) return undefined;
      const grantId = await deps.findGrantId(accountId, clientId);
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    async findAccount(_ctx, sub) {
      if (!(await deps.organizerExists(sub))) return undefined;
      return { accountId: sub, claims: async () => ({ sub }) };
    },
    renderError: async (ctx, out) => {
      ctx.type = 'html';
      ctx.body = renderErrorPage(out, deps.errorPageLocale);
    },
    fetch: deps.fetch,
    features: {
      // The library's built-in login page accepts any credentials. Off.
      devInteractions: { enabled: false },
      dPoP: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      userinfo: { enabled: false },
      introspection: { enabled: false },
      registration: { enabled: false },
      revocation: { enabled: true },
      pushedAuthorizationRequests: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-02',
        allowFetch: (_ctx, clientId) => deps.allowCimdFetch(clientId),
        cacheDuration: { min: 300, max: 3600 },
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => deps.resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx, resourceIndicator) => {
          if (resourceIndicator !== deps.resource) {
            throw new errors.InvalidTarget('unknown resource');
          }
          return {
            scope: RESOURCE_SCOPE_STRING,
            audience: deps.resource,
            accessTokenTTL: OAUTH_TTL.ACCESS_TOKEN,
            accessTokenFormat: 'jwt',
            jwt: { sign: { alg: SIGNING_ALG } },
          };
        },
      },
    },
  };

  const provider = new Provider(deps.issuer, config);
  provider.proxy = true;

  provider.on('server_error', (ctx: KoaContextWithOIDC, err: Error) => {
    log.error({ err, path: ctx.path }, 'oauth: server error');
  });
  provider.on('authorization.error', (ctx: KoaContextWithOIDC, err: OidcError) => {
    log.warn(
      {
        error: err.error,
        description: err.error_description,
        detail: err.error_detail,
        clientId: ctx.oidc?.params?.client_id,
      },
      'oauth: authorization error',
    );
  });
  provider.on('grant.error', (_ctx: KoaContextWithOIDC, err: OidcError) => {
    log.warn(
      { error: err.error, description: err.error_description, detail: err.error_detail },
      'oauth: token error',
    );
  });
  provider.on('grant.success', (ctx: KoaContextWithOIDC) => {
    const grantId = ctx.oidc.entities.Grant?.jti;
    if (grantId) {
      deps.onGrantUsed(grantId).catch((err) => log.warn({ err }, 'oauth: onGrantUsed failed'));
    }
  });

  return provider;
}

/**
 * The library only forces a consent screen for native clients; a client
 * whose metadata says `web` could be re-authorized silently from the
 * provider's own login session — which outlives an OpenSignup sign-out.
 * Every authorization here goes through a person, so the organizer signed
 * in *right now* is always the one who approves, and the provider session
 * is re-pointed at them on each decision.
 */
function alwaysConsentPolicy() {
  const policy = interactionPolicy.base();
  const consent = policy.get('consent');
  if (!consent) throw new Error('oidc-provider base policy has no consent prompt');
  consent.checks.add(
    new interactionPolicy.Check(
      'always_prompt',
      'every connection needs the organizer to approve it',
      'interaction_required',
      (ctx) =>
        ctx.oidc.result?.consent
          ? interactionPolicy.Check.NO_NEED_TO_PROMPT
          : interactionPolicy.Check.REQUEST_PROMPT,
    ),
  );
  return policy;
}

/**
 * ChatGPT's CIMD document names `private_key_jwt` as its
 * `token_endpoint_auth_method` but lists `none` in
 * `token_endpoint_auth_methods_supported` (its own field, not RFC 7591). A
 * client that says it can be public is treated as one, so it gets PKCE and
 * rotating refresh tokens like every other client. The library calls this
 * before its own checks, for every client, static ones included.
 *
 * This holds only while `clientAuthMethods` is `['none']`: the library then
 * drops a `client_assertion` from token requests. Enable `private_key_jwt`
 * and a client switched here that still sends one is rejected, as is a
 * `none` client whose document carries `token_endpoint_auth_signing_alg`.
 */
function publicIfNoneSupported(
  _ctx: unknown,
  key: string,
  value: unknown,
  metadata: ClientMetadata,
): void {
  if (key !== 'token_endpoint_auth_methods_supported' || !Array.isArray(value)) return;
  if (value.includes('none')) metadata.token_endpoint_auth_method = 'none';
}

interface OidcError {
  error?: string;
  error_description?: string;
  /** The library's internal reason; more specific than the public description. */
  error_detail?: string;
}

/**
 * A static client names only who it is and where it may redirect. Its auth
 * method, grant types and response types come from `clientDefaults`, which
 * the provider applies to static clients too, so a change there reaches every
 * client.
 */
function toClientMetadata(c: StaticClient): ClientMetadata {
  return {
    client_id: c.client_id,
    client_name: c.client_name,
    redirect_uris: c.redirect_uris,
    application_type: c.application_type ?? 'native',
  };
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

/** Where the home page link's tags sit while the sentence around them is escaped. */
const HOME_LINK_OPEN = '\uE000';
const HOME_LINK_CLOSE = '\uE001';

/**
 * Shown to a browser when the authorization request itself is broken — a bad
 * redirect URI, an unknown client — and the error cannot be sent back to
 * the client. Deliberately plain and self-contained: at this point nothing
 * about the request can be trusted, so it renders no user-supplied value
 * except the escaped error code and description.
 *
 * Its own words are in `locale`, from `auth.oauthErrors`, and so is its
 * `lang`. The code and the description are shown as given: the provider's
 * own descriptions are its English for developers, the same a client reads,
 * and this app's callers pass theirs already in `locale`.
 */
export function renderErrorPage(out: OidcError, locale: CatalogLocale): string {
  const t = getServerTranslator(locale, 'auth.oauthErrors');
  const code = escapeHtml(out.error ?? 'error');
  const description = escapeHtml(out.error_description ?? t('noDescription'));
  const nothingConnected = escapeHtml(
    t.markup('nothingConnected', {
      home: (chunks) => `${HOME_LINK_OPEN}${chunks}${HOME_LINK_CLOSE}`,
    }),
  )
    .replace(HOME_LINK_OPEN, '<a href="/">')
    .replace(HOME_LINK_CLOSE, '</a>');
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(t('tabTitle'))}</title>
<style>
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f7f8fa; color: #0b1220; }
  main { max-width: 32rem; margin: 15vh auto; padding: 0 1.5rem; }
  h1 { font-size: 1.5rem; margin: 0 0 .75rem; }
  p { line-height: 1.5; color: #5b6474; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; background: #eef1f5; padding: .1em .35em; border-radius: .25rem; }
  a { color: #1f6feb; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(t('heading'))}</h1>
  <p>${escapeHtml(t('intro'))}</p>
  <p><code>${code}</code> — ${description}</p>
  <p>${nothingConnected}</p>
</main>
</body>
</html>`;
}

/**
 * The error page as a response: the one place the HTML error replies outside
 * the provider (the rate-limit page, the consent decision's failures) get
 * their headers. Never cached, since each says something about this request.
 */
export function errorPageResponse(
  out: OidcError,
  locale: CatalogLocale,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(renderErrorPage(out, locale), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

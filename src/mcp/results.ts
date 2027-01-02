import type { CallToolResult } from '@modelcontextprotocol/server';
import { errorEnvelope } from '@/lib/api-response';
import {
  INTERNAL_ERROR,
  serviceError,
  serviceErrorFromThrown,
  type ServiceError,
} from '@/lib/errors';
import { log } from '@/lib/log';
import { parseInputSafe } from '@/lib/parse';
import type { ToolContext } from './context';
import { recordFailedCall } from './failed-calls';
import type { ToolDefinition } from './registry';
import { siteNoticeOn } from './site-notice';

/** `structuredContent` plus the same JSON as one compact text block, which is what current clients render. */
export function toolSuccess(value: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

/**
 * The same body `api-response.ts` sends over REST, so a model that has read
 * the API docs recognises it: code, message, and the field / suggestion /
 * details that tell it what to change before retrying.
 */
export function toolFailure(error: ServiceError): CallToolResult {
  const body = errorEnvelope(error);
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

/**
 * Runs one tool call end to end: the scope check, zod parse (the SDK's
 * validator only checks the JSON Schema and hands over raw arguments, so
 * defaults and transforms happen here), the handler, and the mapping of
 * every outcome to a tool result. A refused parse names the reason its
 * service would (the tool's `inputReasons`), so the error matches the REST
 * API's. Unknown errors are logged with the tool name and returned as a
 * generic `internal` — never a stack or a database message.
 *
 * Every failure, whichever of those steps refused it, goes through `fail`:
 * logged like every call, then recorded as `mcp.call_failed`
 * (`recordFailedCall`: best effort, capped per organizer, and never with
 * anything the call sent), so every tool is covered without a change of its
 * own. A call that succeeds records nothing here; a change writes its own
 * activity row.
 *
 * The route already turns a missing scope into the OAuth 403 challenge
 * before the SDK runs; this second check makes the registry safe on its own,
 * so any other way in (a test client, a future transport) cannot run a
 * write tool for a read-only token.
 */
export async function runTool(
  def: ToolDefinition,
  ctx: ToolContext,
  args: unknown,
): Promise<CallToolResult> {
  const started = Date.now();
  const finish = (outcome: string, result: CallToolResult) => {
    log.info(
      {
        tool: def.name,
        organizerId: ctx.actor.id,
        clientId: ctx.clientId,
        outcome,
        ms: Date.now() - started,
      },
      'mcp tool call',
    );
    return result;
  };
  const fail = async (error: ServiceError) => {
    const result = finish(error.code, toolFailure(error));
    await recordFailedCall(ctx, def.name, error);
    return result;
  };
  if (!ctx.scopes.includes(def.scope)) {
    return fail(
      serviceError('forbidden', `this tool needs the ${def.scope} permission`, {
        suggestion: 'reconnect the app and approve that permission',
        details: { requiredScope: def.scope },
      }),
    );
  }
  const parsed = parseInputSafe(def.inputSchema, args, def.inputReasons);
  if (!parsed.ok) return fail(parsed.error);
  try {
    const withSiteNotice = await siteNoticeOn(ctx, def.name, parsed.value);
    const result = await def.handler(ctx, parsed.value);
    return result.ok
      ? finish('ok', toolSuccess(await withSiteNotice(result.value)))
      : await fail(result.error);
  } catch (error) {
    const se = serviceErrorFromThrown(error);
    if (se) return fail(se);
    log.error({ err: error, tool: def.name }, 'mcp tool threw');
    return fail(INTERNAL_ERROR);
  }
}

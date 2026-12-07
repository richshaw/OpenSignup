import { activityActor, recordActivity } from '@/lib/activity';
import type { ErrorCode, ErrorReason, ServiceError } from '@/lib/errors';
import { log } from '@/lib/log';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import type { ToolContext } from './context';

/** What an `mcp.call_failed` row keeps about the call, besides the app that made it. */
type FailedCallPayload = { tool: string; code: ErrorCode; reason?: ErrorReason };

/**
 * The tool, the error's code, and `details.reason` when it has one. Nothing
 * else from the error: its `message` and `suggestion` can quote the input,
 * its `field` can be a slot field's ref the assistant made from the
 * organizer's words, and its other `details` can carry ids the assistant
 * sent. The code and reason say what kind of mistake it was.
 */
export function failedCallPayload(tool: string, error: ServiceError): FailedCallPayload {
  const reason = error.details?.reason;
  return typeof reason === 'string'
    ? { tool, code: error.code, reason }
    : { tool, code: error.code };
}

/**
 * Records a tool call that failed as `mcp.call_failed`, as the organizer
 * through the connected app (so the payload gets `viaClientId`), with no
 * signup or workspace: those ids are the assistant's input and can name a
 * signup that doesn't exist or isn't theirs.
 *
 * Telemetry only, so best effort and outside any transaction: a failed
 * charge or insert is logged and swallowed, and never changes what the tool
 * returns. Capped at `mcpFailedCallsPerOrganizer`, charged first; past the
 * cap the call is still logged by `runTool`, just not recorded.
 */
export async function recordFailedCall(
  ctx: ToolContext,
  tool: string,
  error: ServiceError,
): Promise<void> {
  try {
    const actor = activityActor(ctx.actor);
    const overCap = await chargeRateLimit(
      ctx.db,
      RateLimits.mcpFailedCallsPerOrganizer,
      ctx.actor.id,
    );
    if (overCap !== null) return;
    await recordActivity(ctx.db, {
      actor,
      eventType: 'mcp.call_failed',
      payload: failedCallPayload(tool, error),
    });
  } catch (err) {
    log.warn({ err, eventType: 'mcp.call_failed', tool }, 'recording a failed tool call failed');
  }
}

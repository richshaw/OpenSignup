import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { serviceError, ServiceException, type ServiceError } from '@/lib/errors';
import { err, ok } from '@/lib/result';
import type { ToolContext } from './context';
import { defineTool } from './registry';
import { runTool, toolFailure, toolSuccess } from './results';

// The record has its own tests (failed-calls.test.ts); these check runTool
// hands it every failure, and nothing else.
const recordFailedCall = vi.fn(async (..._args: unknown[]) => {});
vi.mock('./failed-calls', () => ({
  recordFailedCall: (...a: unknown[]) => recordFailedCall(...a),
}));

const ctx = {
  actor: { id: 'org_1' },
  clientId: 'c',
  scopes: ['signups:read', 'signups:write'],
} as ToolContext;

beforeEach(() => recordFailedCall.mockClear());

describe('tool results', () => {
  it('success carries the value as structuredContent and as JSON text', () => {
    const r = toolSuccess({ a: 1 });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({ a: 1 });
    expect(r.content).toEqual([{ type: 'text', text: '{"a":1}' }]);
  });

  it('failure keeps code, message, field, suggestion and details', () => {
    const r = toolFailure(
      serviceError('invalid_input', 'bad', {
        field: 'title',
        suggestion: 'shorten it',
        details: { max: 120 },
      }),
    );
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({
      error: {
        code: 'invalid_input',
        message: 'bad',
        field: 'title',
        suggestion: 'shorten it',
        details: { max: 120 },
      },
    });
  });

  it('failure adds details.reason last and leaves the rest of the body as it was', () => {
    const without = serviceError('invalid_input', 'Invalid email', {
      field: 'email',
      suggestion: 'Check the value of "email".',
    });
    const before = toolFailure(without);
    const after = toolFailure({ ...without, details: { reason: 'email_invalid' } });
    expect(after.isError).toBe(true);
    expect(after.structuredContent).toEqual({
      error: {
        code: 'invalid_input',
        message: 'Invalid email',
        field: 'email',
        suggestion: 'Check the value of "email".',
        details: { reason: 'email_invalid' },
      },
    });
    const text = (r: typeof before) => (r.content[0] as { text: string }).text;
    expect(text(before)).toBe(
      '{"error":{"code":"invalid_input","message":"Invalid email","field":"email","suggestion":"Check the value of \\"email\\"."}}',
    );
    expect(text(after)).toBe(`${text(before).slice(0, -2)},"details":{"reason":"email_invalid"}}}`);
  });

  it('runTool parses arguments with the zod schema before calling the handler', async () => {
    const handler = vi.fn(async (_c: ToolContext, input: { n: number }) =>
      ok({ doubled: input.n * 2 }),
    );
    const def = defineTool({
      name: 'double',
      scope: 'signups:read',
      title: 'Double',
      description: 'x',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ n: z.number().int() }),
      handler,
    });
    expect((await runTool(def, ctx, { n: 2 })).structuredContent).toEqual({ doubled: 4 });
    const bad = await runTool(def, ctx, { n: 'two' });
    expect(bad.isError).toBe(true);
    expect(
      (bad.structuredContent as { error: { code: string; field?: string } }).error,
    ).toMatchObject({
      code: 'invalid_input',
      field: 'n',
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('runTool refuses a tool the token has no scope for, before parsing', async () => {
    const handler = vi.fn(async () => ok({}));
    const def = defineTool({
      name: 'w',
      scope: 'signups:write',
      title: 'w',
      description: 'w',
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: z.object({}),
      handler,
    });
    const r = await runTool(def, { ...ctx, scopes: ['signups:read'] }, {});
    expect(r.isError).toBe(true);
    expect(
      (r.structuredContent as { error: { code: string; details: unknown } }).error,
    ).toMatchObject({
      code: 'forbidden',
      details: { requiredScope: 'signups:write' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('runTool maps err results, thrown ServiceException, and unknown errors', async () => {
    const mk = (h: () => Promise<unknown>) =>
      defineTool({
        name: 't',
        scope: 'signups:read',
        title: 't',
        description: 't',
        annotations: { readOnlyHint: true },
        inputSchema: z.object({}),
        handler: h as never,
      });
    const a = await runTool(
      mk(async () => err(serviceError('not_found', 'gone'))),
      ctx,
      {},
    );
    expect((a.structuredContent as { error: { code: string } }).error.code).toBe('not_found');
    const b = await runTool(
      mk(async () => {
        throw new ServiceException(serviceError('forbidden', 'no'));
      }),
      ctx,
      {},
    );
    expect((b.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    const c = await runTool(
      mk(async () => {
        throw new Error('db exploded');
      }),
      ctx,
      {},
    );
    expect(c.structuredContent).toEqual({
      error: { code: 'internal', message: 'something went wrong' },
    });
    expect(JSON.stringify(c)).not.toContain('exploded');
  });

  it('runTool records every failure with the error it returns, and no success', async () => {
    const mk = (scope: 'signups:read' | 'signups:write', h: () => Promise<unknown>) =>
      defineTool({
        name: 'probe',
        scope,
        title: 'probe',
        description: 'probe',
        annotations: { readOnlyHint: true },
        inputSchema: z.object({ n: z.number().optional() }),
        handler: h as never,
      });
    const error = (r: Awaited<ReturnType<typeof runTool>>) =>
      (r.structuredContent as { error: { code: string } }).error;

    await runTool(
      mk('signups:read', async () => ok({ fine: true })),
      ctx,
      {},
    );
    expect(recordFailedCall).not.toHaveBeenCalled();

    const cases: [string, Awaited<ReturnType<typeof runTool>>][] = [
      [
        'forbidden',
        await runTool(
          mk('signups:write', async () => ok({})),
          { ...ctx, scopes: ['signups:read'] },
          {},
        ),
      ],
      [
        'invalid_input',
        await runTool(
          mk('signups:read', async () => ok({})),
          ctx,
          { n: 'two' },
        ),
      ],
      [
        'not_found',
        await runTool(
          mk('signups:read', async () => err(serviceError('not_found', 'gone'))),
          ctx,
          {},
        ),
      ],
      [
        'conflict',
        await runTool(
          mk('signups:read', async () => {
            throw new ServiceException(serviceError('conflict', 'taken'));
          }),
          ctx,
          {},
        ),
      ],
      [
        'internal',
        await runTool(
          mk('signups:read', async () => {
            throw new Error('db exploded');
          }),
          ctx,
          {},
        ),
      ],
    ];
    expect(recordFailedCall).toHaveBeenCalledTimes(cases.length);
    cases.forEach(([code, result], i) => {
      expect(error(result).code).toBe(code);
      const [givenCtx, tool, given] = recordFailedCall.mock.calls[i]!;
      expect(givenCtx).toMatchObject({ actor: { id: 'org_1' } });
      expect(tool).toBe('probe');
      expect(toolFailure(given as ServiceError).structuredContent).toEqual(
        result.structuredContent,
      );
    });
  });
});

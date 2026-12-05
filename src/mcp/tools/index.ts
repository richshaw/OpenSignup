import type { Scope } from '@/oauth/scopes';
import { compileTools, type CompiledTool, type ToolDefinition } from '../registry';
import { addFieldTool, deleteFieldTool, reorderFieldsTool, updateFieldTool } from './fields';
import { getSignup, listSignups } from './signups-read';
import {
  archiveSignupTool,
  closeSignupTool,
  copySignupTool,
  createSignupTool,
  deleteSignupTool,
  publishSignupTool,
  reopenSignupTool,
  updateSignupTool,
} from './signups-write';
import {
  addSlotsTool,
  deleteSlotTool,
  reorderSlotsTool,
  updateSlotsTool,
  updateSlotTool,
} from './slots';
import { listWorkspaces } from './workspaces';

/** Every tool the server exposes, in the order `tools/list` returns them. */
export const TOOLS: readonly ToolDefinition[] = [
  listWorkspaces,
  listSignups,
  getSignup,
  createSignupTool,
  copySignupTool,
  updateSignupTool,
  publishSignupTool,
  closeSignupTool,
  reopenSignupTool,
  archiveSignupTool,
  deleteSignupTool,
  addFieldTool,
  updateFieldTool,
  reorderFieldsTool,
  deleteFieldTool,
  addSlotsTool,
  updateSlotTool,
  updateSlotsTool,
  reorderSlotsTool,
  deleteSlotTool,
];

/** Converted once; see `compileTools`. */
export const COMPILED_TOOLS: readonly CompiledTool[] = compileTools(TOOLS);

const SCOPE_BY_NAME = new Map(TOOLS.map((t) => [t.name, t.scope]));

export function toolScope(name: string): Scope | null {
  return SCOPE_BY_NAME.get(name) ?? null;
}

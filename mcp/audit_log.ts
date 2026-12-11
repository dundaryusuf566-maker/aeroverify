/**
 * In-memory audit log of recent MCP tool calls.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */


export interface McpAuditEntry {
  id: string;
  timestamp: string;
  method: string;
  toolName?: string;
  durationMs: number;
  ok: boolean;
  summary: string;
}

export const recentAuditLog: McpAuditEntry[] = [];

export function recordAudit(entry: McpAuditEntry): void {
  recentAuditLog.unshift(entry);
  if (recentAuditLog.length > 40) {
    recentAuditLog.length = 40;
  }
}

export function getRecentMcpAuditLog(): McpAuditEntry[] {
  return [...recentAuditLog];
}

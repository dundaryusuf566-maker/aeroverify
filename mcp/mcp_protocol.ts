import { L } from './i18n.ts';
/**
 * MCP / JSON-RPC 2.0 protocol constants, message types and helpers.
 * Part of the MCP control plane (see mcp/control_plane.ts for the public facade).
 */


export const MCP_PROTOCOL_VERSION = '2024-11-05';
/** Protocol revisions this server can speak; the client's requested version is echoed when supported. */
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18'];

/** JSON-RPC 2.0: a request without an `id` member is a notification and must not be answered. */
export function isJsonRpcNotification(req: unknown): boolean {
  return Boolean(req && typeof req === 'object' && !Array.isArray(req) && !('id' in (req as object)));
}

/** Returns the human-readable error text from either a JSON-RPC error or an MCP `isError` tool result. */
export function getMcpErrorMessage(res: JsonRpcResponse): string | null {
  if (res.error) return res.error.message;
  const result = res.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  if (result?.isError) return result.content?.[0]?.text ?? L('The MCP tool call failed.', 'MCP araç çağrısı başarısız oldu.');
  return null;
}
export const MCP_SERVER_INFO = {
  name: 'aeroverify-mcp-control-plane',
  version: '1.18.1',
};


export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

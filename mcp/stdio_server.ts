#!/usr/bin/env npx tsx
/**
 * Standalone stdio MCP (Model Context Protocol) JSON-RPC 2.0 Server for AeroVerify.
 *
 * Usage:
 *   npx tsx mcp/stdio_server.ts
 *
 * Compatible with any MCP host (Claude Desktop, Cursor, Gemini CLI, etc.).
 *
 * stdout is reserved exclusively for JSON-RPC messages; all diagnostics go to stderr.
 */

import readline from 'node:readline';
import { handleMcpJsonRpc, isJsonRpcNotification, type JsonRpcRequest } from './control_plane.ts';

// Any stray console.log from imported modules would corrupt the protocol stream.
console.log = (...args: unknown[]) => console.error(...args);

function write(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false,
});

rl.on('line', async (line: string) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } });
    return;
  }

  if (!req || typeof req !== 'object' || Array.isArray(req) || typeof req.method !== 'string') {
    write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    return;
  }

  try {
    const response = await handleMcpJsonRpc(req);
    // JSON-RPC 2.0: notifications (requests without an id) never receive a reply.
    if (!isJsonRpcNotification(req)) write(response);
  } catch (err) {
    if (!isJsonRpcNotification(req)) {
      write({
        jsonrpc: '2.0',
        id: req.id ?? null,
        error: { code: -32603, message: err instanceof Error ? err.message : 'Internal error' },
      });
    }
  }
});

console.error('[aeroverify-mcp] stdio server ready');

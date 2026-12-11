import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createApiRouter } from '../server.ts';

async function withApi(fn: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use('/api/aeroverify', createApiRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}/api/aeroverify`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('HTTP API: health, status, scenarios and JSON 404 for unknown endpoints', async () => {
  await withApi(async (base) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal(((await health.json()) as { ok: boolean }).ok, true);

    const status = (await (await fetch(`${base}/status`)).json()) as { tools: unknown[]; stack: unknown };
    assert.ok(Array.isArray(status.tools) && status.tools.length >= 27);
    assert.ok(status.stack);

    const scen = (await (await fetch(`${base}/scenarios`)).json()) as { scenarios: unknown[] };
    assert.equal(scen.scenarios.length, 6);

    const missing = await fetch(`${base}/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('content-type') ?? '', /json/);
  });
});

test('HTTP API: rejects cross-origin writes and foreign Host headers (DNS rebinding)', async () => {
  await withApi(async (base) => {
    const crossOrigin = await fetch(`${base}/archive/record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ releaseTag: 'x' }),
    });
    assert.equal(crossOrigin.status, 403);

    const { request } = await import('node:http');
    const url = new URL(`${base}/health`);
    const statusCode = await new Promise<number>((resolve, reject) => {
      const req = request(
        { hostname: url.hostname, port: url.port, path: url.pathname, headers: { Host: 'attacker.example:80' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(statusCode, 403);
  });
});

test('HTTP API: MCP endpoint answers requests, acknowledges notifications with 202, maps tool errors to 400', async () => {
  await withApi(async (base) => {
    const list = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const listJson = (await list.json()) as { result: { tools: unknown[] } };
    assert.ok(listJson.result.tools.length >= 27);

    const note = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(note.status, 202);

    const invalid = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([1, 2, 3]),
    });
    assert.equal(invalid.status, 400);

    const blocked = await fetch(`${base}/udp/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '8.8.8.8', port: 14550 }),
    });
    assert.equal(blocked.status, 400);
    assert.match(((await blocked.json()) as { error: string }).error, /loopback/);

    const badJson = await fetch(`${base}/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken": ',
    });
    assert.equal(badJson.status, 400);
  });
});

test('HTTP API: real SITL run through the bounded job queue returns kernel telemetry', async () => {
  await withApi(async (base) => {
    const runs = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        fetch(`${base}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'nominal_hover' }),
        })
      )
    );
    for (const res of runs) {
      assert.equal(res.status, 200);
      const json = (await res.json()) as { ok: boolean; data: { metrics?: unknown } };
      assert.equal(json.ok, true);
      assert.ok(json.data.metrics);
    }
  });
});

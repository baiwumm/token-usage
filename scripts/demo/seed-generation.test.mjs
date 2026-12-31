import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bumpDatasetGeneration } from './seed.mjs';

test('bumps the dataset generation after a demo seed', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });

    return new Response(JSON.stringify(2), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const generation = await bumpDatasetGeneration(
      'https://abcdefghijklmnopqrst.supabase.co',
      'fake-secret-key',
    );

    assert.equal(generation, 2);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://abcdefghijklmnopqrst.supabase.co/rest/v1/rpc/bump_token_dataset_generation',
    );
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.body, '{}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fails the seed when the generation RPC returns an invalid value', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ raw: 'not a generation' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  try {
    await assert.rejects(
      bumpDatasetGeneration(
        'https://abcdefghijklmnopqrst.supabase.co',
        'fake-secret-key',
      ),
      /invalid generation/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
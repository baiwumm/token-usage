import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { assertDemoTarget } from './seed.mjs';

const ENV_KEYS = [
  'TOKEN_USAGE_DEMO',
  'TOKEN_USAGE_DASHBOARD_URL',
  'TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF',
];
const original = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalArgv = [...process.argv];

beforeEach(() => {
  process.env.TOKEN_USAGE_DEMO = 'on';
  process.env.TOKEN_USAGE_DASHBOARD_URL = 'https://demo.token-usage.test/';
  process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF = 'abcdefghijklmnopqrst';
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  process.argv = [...originalArgv];
});

test('accepts only the exact hosted demo project ref', () => {
  assert.equal(
    assertDemoTarget('https://abcdefghijklmnopqrst.supabase.co'),
    'https://demo.token-usage.test',
  );
});

test('requires the demo flag unless explicitly forced', () => {
  delete process.env.TOKEN_USAGE_DEMO;

  assert.throws(() => assertDemoTarget('https://abcdefghijklmnopqrst.supabase.co'), /TOKEN_USAGE_DEMO=on/);
});

test('requires an explicit project ref even with --force', () => {
  process.argv.push('--force');
  delete process.env.TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF;

  assert.throws(
    () => assertDemoTarget('https://abcdefghijklmnopqrst.supabase.co'),
    /TOKEN_USAGE_DEMO_SUPABASE_PROJECT_REF/,
  );
});

test('rejects a production project ref before any network call', () => {
  assert.throws(
    () => assertDemoTarget('https://zyxwvutsrqponmlkjihg.supabase.co'),
    /project ref mismatch/,
  );
});

test('--force cannot bypass a project ref mismatch', () => {
  process.argv.push('--force');

  assert.throws(
    () => assertDemoTarget('https://zyxwvutsrqponmlkjihg.supabase.co'),
    /project ref mismatch/,
  );
});

test('rejects opaque self-hosted Supabase URLs', () => {
  assert.throws(
    () => assertDemoTarget('https://supabase.example.test'),
    /hosted HTTPS demo project/,
  );
});

for (const protocol of ['http', 'ftp']) {
  test(`rejects ${protocol} Supabase URLs before credentials can cross the network`, () => {
    assert.throws(
      () => assertDemoTarget(`${protocol}://abcdefghijklmnopqrst.supabase.co`),
      /hosted HTTPS demo project/,
    );
  });
}

test('rejects malformed Supabase URLs', () => {
  assert.throws(
    () => assertDemoTarget('not a url'),
    /hosted HTTPS demo project/,
  );
});

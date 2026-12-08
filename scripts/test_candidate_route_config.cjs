const test = require('node:test');
const assert = require('node:assert/strict');

const configPath = require.resolve('../next.config.js');

async function rewritesWith(values) {
  const saved = {};
  for (const name of ['ITWEB_OPS_INTERNAL_ORIGIN', 'ITWEB_SUPABASE_INTERNAL_ORIGIN']) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  Object.assign(process.env, values);
  delete require.cache[configPath];
  try {
    return await require(configPath).rewrites();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete require.cache[configPath];
  }
}

test('production defaults preserve current local gateways', async () => {
  const routes = await rewritesWith({});
  assert.equal(routes.find((route) => route.source === '/auth/v1/:path*').destination,
    'http://127.0.0.1:18569/auth/v1/:path*');
  assert.equal(routes.find((route) => route.source === '/ops-status').destination,
    'http://127.0.0.1:18101/public/index.html');
});

test('staging can select only the isolated local gateway ports', async () => {
  const routes = await rewritesWith({
    ITWEB_SUPABASE_INTERNAL_ORIGIN: 'http://localhost:8080',
    ITWEB_OPS_INTERNAL_ORIGIN: 'http://127.0.0.1:18081',
  });
  assert.equal(routes.find((route) => route.source === '/storage/v1/:path*').destination,
    'http://127.0.0.1:8080/storage/v1/:path*');
  assert.equal(routes.find((route) => route.source === '/ops-status').destination,
    'http://127.0.0.1:18081/public/index.html');
});

for (const invalid of [
  'https://supabase.example.net:8080',
  'http://203.158.101.98:18569',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:8080/path',
  'http://user:pass@127.0.0.1:8080',
]) {
  test(`rejects unsafe Supabase origin ${invalid}`, async () => {
    await assert.rejects(
      () => rewritesWith({ ITWEB_SUPABASE_INTERNAL_ORIGIN: invalid }),
      /Unsafe ITWEB_SUPABASE_INTERNAL_ORIGIN/,
    );
  });
}

test('rejects unapproved Ops upstream instead of routing externally', async () => {
  await assert.rejects(
    () => rewritesWith({ ITWEB_OPS_INTERNAL_ORIGIN: 'http://203.158.101.98:18101' }),
    /Unsafe ITWEB_OPS_INTERNAL_ORIGIN/,
  );
});

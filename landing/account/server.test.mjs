import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { startAccountServer } from './server.mjs';

const alice = { name: 'Alice', email: 'Alice@example.test', password: 'Night sky over a blue mountain' };

function client(server) {
  return (route, { data, cookie, origin = server.url, method = data ? 'POST' : 'GET' } = {}) => fetch(`${server.url}/account/api/${route}`, {
    method,
    headers: {
      ...(data ? { 'Content-Type': 'application/json', Origin: origin } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
}

const cookieOf = response => response.headers.get('set-cookie').split(';')[0];

async function setup(t, options = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'invariant-web-account-'));
  let server = await startAccountServer({ ...options, dataDir, port: 0 });
  t.after(async () => {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return {
    get server() { return server; }, dataDir,
    async restart() {
      await server.close();
      server = await startAccountServer({ ...options, dataDir, port: 0 });
      return client(server);
    },
  };
}

test('register, authenticate after restart, rotate, and revoke an actual SQLite session', async t => {
  const setupResult = await setup(t);
  let call = client(setupResult.server);
  const empty = await call('session');
  assert.deepEqual(await empty.json(), { account: null, signup: true });
  assert.equal(empty.headers.get('cache-control'), 'no-store');
  const register = await call('register', { data: alice });
  assert.equal(register.status, 201);
  assert.match(register.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=43200/);
  const { account } = await register.json();
  assert.deepEqual(account, { id: account.id, name: 'Alice', email: 'alice@example.test' });
  const cookie = cookieOf(register);
  const db = new DatabaseSync(join(setupResult.dataDir, 'accounts.sqlite'));
  const storedPassword = db.prepare('select password from accounts').get().password;
  const storedToken = db.prepare('select digest from sessions').get().digest;
  assert.match(storedPassword, /^scrypt-v1\$[\w-]{22}\$[\w-]{43}$/);
  assert.match(storedToken, /^[\da-f]{64}$/);
  assert.ok(!storedPassword.includes(alice.password));
  assert.ok(!cookie.includes(storedToken));
  db.close();

  call = await setupResult.restart();
  assert.deepEqual((await (await call('session', { cookie })).json()).account, account);
  const wrong = await call('login', { data: { ...alice, password: 'Incorrect strong passphrase' } });
  const unknown = await call('login', { data: { ...alice, email: 'nonexistent@example.test' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
  const login = await call('login', { data: alice, cookie });
  const replacement = cookieOf(login);
  assert.equal(login.status, 200);
  assert.notEqual(replacement, cookie);
  assert.equal((await (await call('session', { cookie })).json()).account, null);
  const signout = await call('logout', { data: {}, cookie: replacement });
  assert.match(signout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await (await call('session', { cookie: replacement })).json()).account, null);
});

test('same-origin registration, password validation, and session expiry', async t => {
  const { server, dataDir } = await setup(t);
  const call = client(server);
  const foreign = await call('register', { data: alice, origin: 'https://other.example.test' });
  assert.equal(foreign.status, 403);
  const short = await call('register', { data: { ...alice, password: 'too short' } });
  assert.deepEqual(await short.json(), { error: 'password_length' });
  const register = await call('register', { data: alice });
  assert.equal(register.status, 201);
  const duplicate = await call('register', { data: alice });
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), { error: 'signup_unavailable' });
  const cookie = cookieOf(register);
  const db = new DatabaseSync(join(dataDir, 'accounts.sqlite'));
  db.exec('update sessions set expires = 1');
  db.close();
  const expired = await call('session', { cookie });
  assert.equal((await expired.json()).account, null);
  assert.match(expired.headers.get('set-cookie'), /Max-Age=0/);
});

test('allowlisted account and media routes serve the expected content and byte ranges', async t => {
  const { server } = await setup(t);
  const redirect = await fetch(`${server.url}/account?lang=sv`, { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), '/account/?lang=sv');
  for (const [path, contentType] of [['/', 'text/html'], ['/account/', 'text/html'], ['/account/account.js', 'text/javascript'], ['/account/threshold.svg', 'image/svg+xml']]) {
    const response = await fetch(server.url + path, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(contentType));
  }
  for (const path of ['/account/server.mjs', '/account/README.md', '/account/accounts.sqlite', '/synchack/package.json']) {
    assert.equal((await fetch(server.url + path)).status, 404);
  }
  const clip = await fetch(`${server.url}/assets/vague.webp`, { headers: { Range: 'bytes=0-31' } });
  assert.equal(clip.status, 206);
  assert.match(clip.headers.get('content-range'), /^bytes 0-31\//);
  assert.equal((await clip.arrayBuffer()).byteLength, 32);
});

test('HTTPS proxy configuration enforces its origin and issues a Secure host-only cookie', async t => {
  const origin = 'https://invariant.example.test';
  const { server } = await setup(t, { origin });
  const response = await new Promise((ok, fail) => {
    const req = request(`${server.url}/account/api/register`, {
      method: 'POST', headers: { Host: new URL(origin).host, Origin: origin, 'Content-Type': 'application/json' },
    }, res => { res.resume(); res.once('end', () => ok(res)); });
    req.once('error', fail);
    req.end(JSON.stringify(alice));
  });
  assert.equal(response.statusCode, 201);
  assert.match(response.headers['set-cookie'][0], /^__Host-invariant=[\w-]+; Path=\/; HttpOnly; SameSite=Strict; Secure;/);
  assert.equal(response.headers['strict-transport-security'], 'max-age=31536000');
  assert.equal((await client(server)('session')).status, 400);
});

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const site = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const api = '/account/api/';
const publicFiles = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/en.html', 'en.html'], ['/sv.html', 'sv.html'],
  ['/identite.html', 'identite.html'], ['/identite-en.html', 'identite-en.html'], ['/identite-sv.html', 'identite-sv.html'],
  ['/invariant.css', 'invariant.css'], ['/invariant.js', 'invariant.js'],
  ['/site.css', 'site.css'], ['/site.js', 'site.js'], ['/account/', 'account/index.html'],
  ['/account/index.html', 'account/index.html'], ['/account/account.css', 'account/account.css'],
  ['/account/account.js', 'account/account.js'], ['/account/threshold.svg', 'account/threshold.svg'],
]);
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.avif': 'image/avif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.zip': 'application/zip',
};
const ttlSeconds = 12 * 60 * 60;
const limitWindow = 10 * 60 * 1000;
const passwordKey = promisify(scrypt);
const saltForMissingAccount = randomBytes(16);
const neverMatches = randomBytes(32);
const binding = '127.0.0.1';
const defaultData = process.platform === 'darwin'
  ? join(homedir(), 'Library', 'Application Support', 'INVARIANT', 'WebAccount')
  : join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'invariant', 'account');

const digest = value => createHash('sha256').update(value).digest('hex');
const derive = (password, salt) => passwordKey(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 });
const encode = value => Buffer.from(value).toString('base64url');
const decode = value => Buffer.from(value, 'base64url');

class RouteError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

async function body(req) {
  if (req.headers['content-type']?.split(';', 1)[0].trim() !== 'application/json') throw new RouteError(415, 'invalid_input');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 4096) {
      req.resume();
      throw new RouteError(413, 'invalid_input');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Invalid object');
    return value;
  } catch {
    throw new RouteError(400, 'invalid_input');
  }
}

function parseCredentials(value, registration) {
  const email = typeof value.email === 'string' ? value.email.trim().toLowerCase() : '';
  const name = registration && typeof value.name === 'string' ? value.name.trim().normalize('NFC') : '';
  const password = typeof value.password === 'string' ? value.password.normalize('NFC') : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ||
      (registration && (!name || name.length > 80 || /[\u0000-\u001f\u007f]/u.test(name)))) {
    throw new RouteError(400, 'invalid_input');
  }
  if ([...password].length < 15 || [...password].length > 128) {
    throw new RouteError(registration ? 400 : 401, registration ? 'password_length' : 'invalid_credentials');
  }
  return { email, name, password };
}

function inSite(file) {
  const child = relative(site, file);
  return child !== '..' && !child.startsWith('../') && !isAbsolute(child);
}

function openData(dataDir) {
  const path = resolve(dataDir);
  if (inSite(path)) throw new Error('Set INVARIANT_ACCOUNT_DIR outside the public site.');
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const canonical = realpathSync(path);
  const stat = lstatSync(canonical);
  if (inSite(canonical) || (stat.mode & 0o077)) throw new Error('Set INVARIANT_ACCOUNT_DIR to a private directory outside the site (mode 0700).');
  const db = new DatabaseSync(join(canonical, 'accounts.sqlite'));
  db.exec(`
    pragma journal_mode = wal;
    pragma busy_timeout = 5000;
    create table if not exists accounts (
      id text primary key, email text not null unique, name text not null, password text not null
    );
    create table if not exists sessions (
      digest text primary key, account_id text not null references accounts(id) on delete cascade,
      expires integer not null
    );
    create index if not exists sessions_by_expiry on sessions(expires);
  `);
  return db;
}

function publicPath(path) {
  if (publicFiles.has(path)) return publicFiles.get(path);
  if (/^\/assets\/(\w[\w.-]*\/)*\w[\w.-]*$/.test(path) && extname(path) !== '.html' && Object.hasOwn(types, extname(path))) return path.slice(1);
  if (/^\/downloads\/\w[\w.-]*\.zip$/.test(path)) return path.slice(1);
}

function byteRange(header, size) {
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return null;
  return { start, end };
}

function serveFile(req, res, path) {
  const name = publicPath(path);
  if (!name) return send(res, 404, { error: 'not_found' });
  const file = join(site, name);
  let stat;
  try {
    stat = lstatSync(file);
    if (!stat.isFile() || realpathSync(file) !== file) return send(res, 404, { error: 'not_found' });
  } catch {
    return send(res, 404, { error: 'not_found' });
  }
  const headers = { 'Content-Type': types[extname(name)], 'Content-Length': stat.size, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
  if (extname(name) === '.zip') headers['Content-Disposition'] = `attachment; filename="${name.split('/').at(-1)}"`;
  const range = typeof req.headers.range === 'string' ? byteRange(req.headers.range, stat.size) : undefined;
  if (range === null) {
    res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
    return res.end();
  }
  if (range) {
    headers['Content-Length'] = range.end - range.start + 1;
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
  }
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file, range);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function limitAttempts() {
  const buckets = new Map();
  return (key, limit) => {
    const now = Date.now();
    for (const [id, bucket] of buckets) if (bucket.until <= now) buckets.delete(id);
    const current = buckets.get(key);
    if (current) return ++current.count <= limit;
    if (buckets.size >= 1000) return false;
    buckets.set(key, { count: 1, until: now + limitWindow });
    return true;
  };
}

export async function startAccountServer({ port = 4173, origin, dataDir = defaultData, signup = true } = {}) {
  const published = origin === undefined ? undefined : new URL(origin);
  if (published && (published.protocol !== 'https:' || published.origin !== origin)) {
    throw new Error('INVARIANT_ACCOUNT_ORIGIN must be the exact public HTTPS origin, without a path.');
  }
  const db = openData(dataDir);
  const cookie = published ? '__Host-invariant' : 'invariant_local';
  const attrs = `Path=/; HttpOnly; SameSite=Strict${published ? '; Secure' : ''}`;
  const writeCookie = (res, token, age) => res.setHeader('Set-Cookie', `${cookie}=${token}; ${attrs}; Max-Age=${age}`);
  const selectAccount = db.prepare('select id, name, email, password from accounts where email = ?');
  const insertAccount = db.prepare('insert into accounts(id, name, email, password) values (?, ?, ?, ?) on conflict(email) do nothing');
  const insertSession = db.prepare('insert into sessions(digest, account_id, expires) values (?, ?, ?)');
  const selectSession = db.prepare(`select accounts.id, accounts.name, accounts.email from sessions
    inner join accounts on accounts.id = sessions.account_id where sessions.digest = ? and sessions.expires > ?`);
  const removeSession = db.prepare('delete from sessions where digest = ?');
  const pruneSessions = db.prepare('delete from sessions where expires <= ?');
  const consume = limitAttempts();
  let hashing = 0;
  let expected;

  const tokenOf = req => {
    const value = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookie}=`))?.slice(cookie.length + 1);
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : null;
  };

  function loginSession(accountId, oldToken) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    if (oldToken) removeSession.run(oldToken);
    pruneSessions.run(now);
    insertSession.run(digest(token), accountId, now + ttlSeconds * 1000);
    return token;
  }

  const transactionalSession = (account, oldToken, encoded) => {
    db.exec('begin immediate');
    try {
      if (encoded && !insertAccount.run(account.id, account.name, account.email, encoded).changes) {
        throw new RouteError(409, 'signup_unavailable');
      }
      const token = loginSession(account.id, oldToken);
      db.exec('commit');
      return token;
    } catch (error) {
      db.exec('rollback');
      throw error;
    }
  };

  async function handle(req, res) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (published) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (req.headers.host !== expected.host || !req.url?.startsWith('/')) return send(res, 400, { error: 'invalid_host' });
    const url = new URL(req.url, expected);
    if (url.origin !== expected.origin) return send(res, 400, { error: 'invalid_host' });
    const path = url.pathname;
    if (path === '/account' && ['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(308, { Location: `/account/${url.search}` });
      return res.end();
    }
    if (!path.startsWith(api)) {
      return ['GET', 'HEAD'].includes(req.method) ? serveFile(req, res, path) : send(res, 405, { error: 'not_found' });
    }
    const route = path.slice(api.length);
    const oldToken = tokenOf(req);
    if (route === 'session' && req.method === 'GET') {
      const account = oldToken ? selectSession.get(oldToken, Date.now()) : null;
      if (oldToken && !account) writeCookie(res, '', 0);
      return send(res, 200, { account: account ?? null, signup });
    }
    if (!['register', 'login', 'logout'].includes(route)) return send(res, 404, { error: 'not_found' });
    if (req.method !== 'POST') return send(res, 405, { error: 'not_found' });
    if (req.headers.origin !== expected.origin) throw new RouteError(403, 'invalid_origin');
    if (route === 'logout') {
      if (oldToken) removeSession.run(oldToken);
      writeCookie(res, '', 0);
      return send(res, 200, { account: null, signup });
    }
    const registration = route === 'register';
    if (registration && !signup) throw new RouteError(403, 'signup_disabled');
    if (!consume(`peer:${req.socket.remoteAddress}`, 100)) throw new RouteError(429, 'rate_limited');
    const { email, name, password } = parseCredentials(await body(req), registration);
    if (!consume(`account:${digest(email)}`, 12) || hashing >= 3) throw new RouteError(429, 'rate_limited');
    hashing++;
    let account;
    let encoded;
    try {
      if (registration) {
        const salt = randomBytes(16);
        const hash = await derive(password, salt);
        encoded = `scrypt-v1$${encode(salt)}$${encode(hash)}`;
        account = { id: randomUUID(), name, email };
      } else {
        const record = selectAccount.get(email);
        const [version, salt, hash] = record?.password.split('$') ?? [];
        const known = version === 'scrypt-v1';
        const candidate = await derive(password, known ? decode(salt) : saltForMissingAccount);
        const expectedHash = known ? decode(hash) : neverMatches;
        if (expectedHash.length !== candidate.length || !timingSafeEqual(expectedHash, candidate) || !known) {
          throw new RouteError(401, 'invalid_credentials');
        }
        account = { id: record.id, name: record.name, email: record.email };
      }
    } finally {
      hashing--;
    }
    const token = transactionalSession(account, oldToken, encoded);
    writeCookie(res, token, ttlSeconds);
    send(res, registration ? 201 : 200, { account, signup });
  }

  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, (req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      if (!(error instanceof RouteError)) console.error('INVARIANT account request failed', error.code ?? error.name);
      if (error.status === 429) res.setHeader('Retry-After', String(limitWindow / 1000));
      send(res, error.status ?? 500, { error: error instanceof RouteError ? error.message : 'unavailable' });
    });
  });
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(port, binding, ok));
  } catch (error) {
    db.close();
    throw error;
  }
  const localURL = `http://${binding}:${server.address().port}`;
  expected = published ?? new URL(localURL);
  return {
    url: localURL,
    async close() {
      await new Promise((ok, fail) => server.close(error => error ? fail(error) : ok()));
      db.close();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await startAccountServer({
    port: process.env.PORT === undefined ? undefined : Number(process.env.PORT),
    origin: process.env.INVARIANT_ACCOUNT_ORIGIN,
    dataDir: process.env.INVARIANT_ACCOUNT_DIR,
    signup: process.env.INVARIANT_ACCOUNT_SIGNUP !== '0',
  });
  console.log(`INVARIANT · ${server.url}/account/`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}

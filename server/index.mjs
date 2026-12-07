import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { one, run, atomic, initialize, ApiError, requireThat, value, password, hashPassword, verifyPassword, sessionHash, publicUser, roles } from './db.mjs';
import { management } from './management.mjs';
import { finance } from './finance.mjs';
import { seedDemo } from './demo.mjs';

const routes = [];
const tokenName = 'bluemoon_session';
const sessionAge = 8 * 60 * 60;
const secureCookie = process.env.BLUEMOON_SECURE_COOKIE === '1';
const port = Number(process.env.PORT || 8080);
const media = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/icons.js': ['icons.js', 'text/javascript; charset=utf-8'],
  '/ui.js': ['ui.js', 'text/javascript; charset=utf-8'],
  '/people.js': ['people.js', 'text/javascript; charset=utf-8'],
  '/finance.js': ['finance.js', 'text/javascript; charset=utf-8'],
  '/offline.js': ['offline.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8']
};

function route(method, path, permitted, handle) {
  const keys = [];
  const regex = new RegExp('^' + path.replace(/:([a-z]+)/g, (_, key) => {
    keys.push(key);
    return key === 'receipt' ? '([A-Z0-9-]+)' : '([1-9][0-9]*)';
  }) + '$');
  routes.push({ method, regex, keys, permitted, handle });
}
function cookie(token, age) {
  return tokenName + '=' + token + '; Path=/; Max-Age=' + age + '; HttpOnly; SameSite=Strict' + (secureCookie ? '; Secure' : '');
}
function tokenFrom(request) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)bluemoon_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token ? sessionHash(token) : null;
}
function session(request) {
  const key = tokenFrom(request);
  return key && one(`SELECT u.* FROM sessions s JOIN users u ON s.user_id=u.id
    WHERE s.token=? AND s.expiry>? AND u.status='ACTIVE'`, key, Date.now());
}
async function jsonBody(request) {
  if (!Number(request.headers['content-length']) && !request.headers['transfer-encoding']) return {};
  requireThat(request.headers['content-type']?.split(';')[0] === 'application/json', 'Dữ liệu yêu cầu phải ở định dạng JSON.', undefined, 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 65536) chunks.push(chunk);
  }
  requireThat(size <= 65536, 'Dữ liệu gửi lên quá lớn.', undefined, 413);
  let result;
  try { result = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new ApiError(400, 'JSON không hợp lệ.'); }
  requireThat(result && typeof result === 'object' && !Array.isArray(result), 'Dữ liệu không hợp lệ.');
  return result;
}

const loginCounts = new Map();
const dummyHash = hashPassword(randomBytes(16).toString('hex'));
route('GET', '/api/health', null, () => ({ online: true, storage: 'SQLite', demo: process.argv.includes('--demo') }));
route('POST', '/api/auth/login', null, ({ body, request, response }) => {
  const username = value(body, 'username', 'Tên đăng nhập', { required: true, max: 32 });
  requireThat(typeof body.password === 'string' && body.password.length > 0 && body.password.length <= 128, 'Mật khẩu không hợp lệ.', 'password');
  const now = Date.now();
  const address = request.socket.remoteAddress;
  if (loginCounts.size > 500) {
    for (const [key, item] of loginCounts) if (item.until <= now) loginCounts.delete(key);
  }
  const attempts = loginCounts.get(address);
  requireThat(!attempts || now >= attempts.until || attempts.count < 20, 'Quá nhiều lần thử. Vui lòng thử lại sau 5 phút.', undefined, 429);
  const user = one('SELECT * FROM users WHERE username=?', username);
  if (!verifyPassword(body.password, user?.password ?? dummyHash) || !user) {
    if (attempts?.until > now) attempts.count++;
    else loginCounts.set(address, { count: 1, until: now + 300000 });
    throw new ApiError(401, 'Tên đăng nhập hoặc mật khẩu không đúng.');
  }
  requireThat(user.status === 'ACTIVE', user.status === 'PENDING' ? 'Tài khoản đang chờ quản trị viên phê duyệt.' : 'Tài khoản đã bị khóa.', undefined, 403);
  loginCounts.delete(address);
  const token = randomBytes(32).toString('hex');
  atomic(() => {
    run('DELETE FROM sessions WHERE expiry<=? OR token=?', now, tokenFrom(request));
    run('INSERT INTO sessions(token,user_id,expiry) VALUES (?,?,?)', sessionHash(token), user.id, now + sessionAge * 1000);
  });
  response.setHeader('Set-Cookie', cookie(token, sessionAge));
  return publicUser(user);
});
route('GET', '/api/auth/me', roles, ({ user }) => publicUser(user));
route('POST', '/api/auth/logout', null, ({ request, response }) => {
  run('DELETE FROM sessions WHERE token=?', tokenFrom(request));
  response.setHeader('Set-Cookie', cookie('', 0));
});
route('PUT', '/api/profile/password', roles, ({ body, user, request }) => {
  requireThat(typeof body.current === 'string' && body.current.length <= 128 &&
    verifyPassword(body.current, user.password), 'Mật khẩu hiện tại không đúng.', 'current');
  const replacement = hashPassword(password(body));
  atomic(() => {
    run('UPDATE users SET password=? WHERE id=?', replacement, user.id);
    run('DELETE FROM sessions WHERE user_id=? AND token<>?', user.id, tokenFrom(request));
  });
});
management(route);
finance(route);

const constraintMessages = {
  'households.apartment': ['Căn hộ đã tồn tại.', 'apartment'],
  'residents.identity': ['CCCD đã được sử dụng.', 'identity'],
  'residents.household': ['Căn hộ đã có chủ hộ. Hãy cập nhật chủ hộ hiện tại trước.', 'relationship'],
  'users.username': ['Tên đăng nhập đã tồn tại.', 'username'],
  'vehicles.plate': ['Biển số đã tồn tại.', 'plate'],
  'fees.code': ['Mã phí đã tồn tại.', 'code'],
  'periods.code': ['Mã đợt thu đã tồn tại.', 'code']
};
function respond(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}
async function handle(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const url = new URL(request.url, 'http://localhost');
  if (request.method === 'GET' && Object.hasOwn(media, url.pathname)) {
    const [file, type] = media[url.pathname];
    const data = await readFile(new URL('../public/' + file, import.meta.url));
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    response.end(data);
    return;
  }
  const selected = routes.find(entry => entry.method === request.method && entry.regex.test(url.pathname));
  requireThat(selected, 'Không tìm thấy đường dẫn.', undefined, 404);
  if (!['GET','HEAD'].includes(request.method)) {
    const { origin, host, 'sec-fetch-site': fetchSite } = request.headers;
    const expected = process.env.BLUEMOON_ORIGIN || ((secureCookie ? 'https://' : 'http://') + host);
    requireThat((!origin || origin === expected) && fetchSite !== 'cross-site', 'Nguồn yêu cầu không hợp lệ.', undefined, 403);
  }
  const body = request.method === 'GET' ? {} : await jsonBody(request);
  const user = session(request);
  if (selected.permitted) {
    requireThat(user, 'Vui lòng đăng nhập.', undefined, 401);
    requireThat(selected.permitted.includes(user.role), 'Bạn không có quyền thực hiện thao tác này.', undefined, 403);
  }
  const params = selected.regex.exec(url.pathname).slice(1);
  const path = Object.fromEntries(selected.keys.map((key, i) => [key, key === 'receipt' ? params[i] : Number(params[i])]));
  const result = await selected.handle({ request, response, body, user, query: Object.fromEntries(url.searchParams), ...path });
  if (result?.download) {
    response.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="' + result.filename + '"', 'Cache-Control': 'no-store' });
    response.end(result.download);
    return;
  }
  respond(response, ['POST'].includes(request.method) ? 201 : 200, result ?? { ok: true });
}

export async function handleRequest(request, response) {
  try { await handle(request, response); }
  catch (error) {
    if (response.headersSent) return response.end();
    const duplicate = Object.entries(constraintMessages).find(([column]) => error.message === 'UNIQUE constraint failed: ' + column)?.[1];
    if (duplicate) return respond(response, 409, { error: duplicate[0], field: duplicate[1] });
    if (error.message.includes('FOREIGN KEY constraint failed')) return respond(response, 409, { error: 'Bản ghi đang được sử dụng. Hãy xử lý dữ liệu liên quan trước.' });
    if (error instanceof ApiError) return respond(response, error.status, { error: error.message, field: error.field });
    console.error(error);
    respond(response, 500, { error: 'Lỗi hệ thống. Vui lòng thử lại.' });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    initialize(seedDemo);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const host = process.env.HOST || '127.0.0.1';
  createServer(handleRequest).listen(port, host, () => console.log('BlueMoon đang chạy tại http://' + host + ':' + port));
}

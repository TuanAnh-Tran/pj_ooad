import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const demo = process.argv.includes('--demo');
const file = process.env.BLUEMOON_DB || resolve('data', demo ? 'demo.sqlite' : 'bluemoon.sqlite');
if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true });
export const db = new DatabaseSync(file);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));

export const all = (sql, ...params) => db.prepare(sql).all(...params);
export const one = (sql, ...params) => db.prepare(sql).get(...params);
export const run = (sql, ...params) => db.prepare(sql).run(...params);

export function atomic(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export class ApiError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}
export function requireThat(condition, message, field, status = 400) {
  if (!condition) throw new ApiError(status, message, field);
}
export function value(input, field, label, { required = false, max = 150 } = {}) {
  const raw = input[field] ?? '';
  requireThat(typeof raw === 'string', label + ' không hợp lệ.', field);
  const str = raw.trim();
  requireThat((!required || str.length > 0) && str.length <= max,
    label + ' phải ' + (required ? 'có từ 1 đến ' : 'có tối đa ') + max + ' ký tự.', field);
  return str;
}
export function number(input, field, label, { min = 0, max = 1e12, whole = true, optional = false } = {}) {
  const raw = input[field];
  if (raw === '' || raw == null) {
    if (optional) return null;
    throw new ApiError(400, label + ' là bắt buộc.', field);
  }
  const num = typeof raw === 'number' || typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  requireThat(Number.isFinite(num) && num >= min && num <= max && (!whole || Number.isInteger(num)),
    label + ' không hợp lệ.', field);
  return num;
}
export function choice(input, field, options, fallback) {
  const val = input[field] ?? fallback;
  requireThat(options.includes(val), 'Vui lòng chọn giá trị hợp lệ.', field);
  return val;
}
export function find(table, id) {
  const row = one('SELECT * FROM ' + table + ' WHERE id = ?', id);
  requireThat(row, 'Không tìm thấy bản ghi.', undefined, 404);
  return row;
}
export function page(query, rows) {
  return pagination(query, rows.length, (size, offset) => rows.slice(offset, offset + size));
}
export function sqlPage(query, sql, params = []) {
  const { total } = one('SELECT count(*) AS total FROM (' + sql + ')', ...params);
  return pagination(query, total, (size, offset) => all(sql + ' LIMIT ? OFFSET ?', ...params, size, offset));
}
function pagination(query, total, items) {
  const size = Math.max(1, Math.min(100, Number.parseInt(query.size) || 12));
  const totalPages = Math.ceil(total / size);
  const index = Math.max(0, Math.min(Math.max(0, totalPages - 1), Number.parseInt(query.page) || 0));
  return { items: items(size, index * size), total, page: index, size, totalPages };
}
export function where(query, filters, searchFields = []) {
  const clauses = [];
  const params = [];
  for (const [key, column] of Object.entries(filters)) {
    if (query[key] !== undefined && query[key] !== '') {
      clauses.push(column + ' = ?');
      params.push(query[key]);
    }
  }
  if (query.search?.trim() && searchFields.length) {
    clauses.push('(' + searchFields.map(column => "instr(fold(coalesce(" + column + ",'')), ?) > 0").join(' OR ') + ')');
    params.push(...searchFields.map(() => fold(query.search.trim())));
  }
  return { sql: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', params };
}
const fold = input => String(input).toLowerCase().normalize('NFD').replace(/\p{Mark}/gu, '').replaceAll('đ', 'd');
db.function('fold', { deterministic: true }, fold);

export function log(user, action, target, id, detail) {
  run('INSERT INTO activity(actor,action,target,target_id,detail) VALUES (?,?,?,?,?)', user.username, action, target, id, detail);
}
export function notify(household, title, content) {
  run("INSERT INTO notifications(user_id,title,content) SELECT id,?,? FROM users WHERE role='RESIDENT' AND household=?", title, content, household);
}
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function verifyPassword(password, hash) {
  const [salt, stored] = hash.split(':');
  return timingSafeEqual(Buffer.from(stored, 'hex'), scryptSync(password, salt, 64));
}
export function password(input, key = 'password') {
  const str = input[key];
  requireThat(typeof str === 'string' && str.length >= (demo ? 6 : 8) && str.length <= 128,
    'Mật khẩu cần từ ' + (demo ? '6' : '8') + ' đến 128 ký tự.', key);
  return str;
}
export const publicUser = ({ password: ignored, ...user }) => user;
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
export const sessionHash = token => createHash('sha256').update(token).digest('hex');
export const roles = ['ADMIN','ACCOUNTANT','RESIDENT'];
export const staff = ['ADMIN','ACCOUNTANT'];
export const admin = ['ADMIN'];

export function initialize(seedDemo) {
  atomic(() => {
    if (one('SELECT id FROM users LIMIT 1')) return;
    const initial = process.env.BLUEMOON_ADMIN_PASSWORD;
    if (!demo && initial) {
      run("INSERT INTO users(username,password,name,role,status) VALUES (?,?,?,?,?)",
        'admin', hashPassword(password({ password: initial })), 'Quản trị BlueMoon', 'ADMIN', 'ACTIVE');
    } else if (demo) {
      seedDemo();
    } else {
      throw new Error('Thiết lập BLUEMOON_ADMIN_PASSWORD (ít nhất 8 ký tự) hoặc chạy npm run demo.');
    }
  });
}

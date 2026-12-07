import { randomUUID } from 'node:crypto';
import { all, one, run, atomic, requireThat, value, number, choice, find, page, where, log, notify, today, roles, staff, admin } from './db.mjs';
import { download } from './xlsx.mjs';

export const methods = ['FIXED','PER_PERSON','PER_M2','PER_MOTORCYCLE','PER_CAR','CONSUMPTION'];
const utilities = ['ELECTRIC','WATER'];
const assignmentSelect = `SELECT a.*,h.apartment,h.owner,p.name AS period_name,p.status AS period_status,
  CASE WHEN a.carried_to IS NOT NULL THEN 'CARRIED'
       WHEN a.method='CONSUMPTION' AND NOT EXISTS (
         SELECT 1 FROM utility_records u WHERE u.household=a.household AND u.period=a.period AND u.type=a.utility
       ) THEN 'WAITING'
       WHEN a.paid>=a.required THEN 'PAID' WHEN a.paid>0 THEN 'PARTIAL' ELSE 'UNPAID' END AS status,
  CASE WHEN a.carried_to IS NULL THEN a.required-a.paid ELSE 0 END AS remaining
  FROM assignments a JOIN households h ON h.id=a.household JOIN periods p ON p.id=a.period`;
const receiptSelect = `SELECT r.*,a.household,a.period,a.fee_name,a.fee_type,h.apartment,h.owner,p.name AS period_name
  FROM receipts r JOIN assignments a ON a.id=r.assignment JOIN households h ON h.id=a.household
  JOIN periods p ON p.id=a.period`;

function scoped(query, user) {
  return user.role === 'RESIDENT' ? { ...query, household: user.household ?? -1 } : query;
}
function assignments(query, user) {
  const filter = where(scoped(query, user), { household: 'household', period: 'period', status: 'status', feeType: 'fee_type' },
    ['apartment','owner','fee_name','period_name']);
  return all('SELECT * FROM (' + assignmentSelect + ')' + filter.sql + ' ORDER BY period DESC, apartment, id', ...filter.params);
}
function dateBound(input, end) {
  const pattern = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?)?$/;
  const match = input?.match(pattern);
  const calendar = match ? new Date(match[1] + 'T00:00:00Z') : new Date(NaN);
  requireThat(!isNaN(calendar) && calendar.toISOString().slice(0,10) === match[1], 'Ngày không hợp lệ.', end ? 'to' : 'from');
  const full = input.length === 10 ? input + (end ? 'T23:59:59.999+07:00' : 'T00:00:00+07:00') :
    (/(?:Z|[+-]\d\d:\d\d)$/.test(input) ? input : input + '+07:00');
  const date = new Date(full);
  requireThat(!isNaN(date), 'Ngày không hợp lệ.', end ? 'to' : 'from');
  return date.toISOString();
}
function receipts(query, user) {
  const filter = where(scoped(query, user), { household: 'a.household', period: 'a.period' }, ['r.id','h.apartment','a.fee_name','r.actor']);
  const clauses = filter.sql ? [filter.sql.slice(7)] : [];
  const from = query.from ? dateBound(query.from, false) : null;
  const to = query.to ? dateBound(query.to, true) : null;
  requireThat(!from || !to || from <= to, 'Ngày kết thúc phải từ ngày bắt đầu trở đi.', 'to');
  if (from) { clauses.push('r.paid_at>=?'); filter.params.push(from); }
  if (to) { clauses.push('r.paid_at<=?'); filter.params.push(to); }
  return all(receiptSelect + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') +
    ' ORDER BY r.paid_at DESC,r.rowid DESC', ...filter.params);
}

export function quantityFor(method, household) {
  const quantities = { FIXED: 1, PER_M2: household.area, PER_PERSON: household.members,
    PER_MOTORCYCLE: household.motorcycles, PER_CAR: household.cars, CONSUMPTION: 0 };
  return quantities[method];
}
function insertAssignment(household, period, fee, quantity, price = fee.price) {
  const required = Math.round(quantity * price);
  requireThat(Number.isSafeInteger(required) && required >= 0 && required <= 1e15, 'Số tiền phải thu vượt giới hạn.');
  return run(`INSERT INTO assignments(household,period,fee,fee_code,fee_name,fee_type,method,utility,price,quantity,required)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, household, period, fee.id, fee.code, fee.name, fee.type,
    fee.method, fee.utility, price, quantity, required).lastInsertRowid;
}

export function createPeriod(body, user) {
  const code = value(body, 'code', 'Mã đợt', { required: true, max: 35 });
  const title = value(body, 'name', 'Tên đợt', { required: true });
  requireThat(Array.isArray(body.feeIds) && body.feeIds.length <= 500 &&
    body.feeIds.every(id => Number.isSafeInteger(id) && id > 0), 'Danh sách khoản phí không hợp lệ.', 'feeIds');
  const fees = [...new Set(body.feeIds)].map(id => find('fees', id));
  requireThat(!fees.some(fee => fee.code === 'FEE_DEBT'), 'Khoản nợ cũ được tạo tự động.', 'feeIds');
  const id = run('INSERT INTO periods(code,name) VALUES (?,?)', code, title).lastInsertRowid;
  const households = all(`SELECT h.*,
    (SELECT count(*) FROM residents WHERE household=h.id AND status<>'MOVED_OUT') AS members,
    (SELECT count(*) FROM vehicles WHERE household=h.id AND type='MOTORCYCLE') AS motorcycles,
    (SELECT count(*) FROM vehicles WHERE household=h.id AND type='CAR') AS cars FROM households h`);
  let count = 0;
  for (const household of households) {
    const oldDebt = all(`SELECT id,required-paid AS remaining FROM assignments WHERE household=? AND period<>?
      AND fee_type='MANDATORY' AND carried_to IS NULL AND required>paid`, household.id, id);
    if (oldDebt.length) {
      run("INSERT OR IGNORE INTO fees(code,name,type,method,price) VALUES ('FEE_DEBT','Công nợ chuyển kỳ','MANDATORY','FIXED',0)");
      const fee = one("SELECT * FROM fees WHERE code='FEE_DEBT'");
      const carried = insertAssignment(household.id, id, fee, 1, oldDebt.reduce((sum, row) => sum + row.remaining, 0));
      for (const item of oldDebt) run('UPDATE assignments SET carried_to=? WHERE id=?', carried, item.id);
      count++;
    }
    if (household.status !== 'VACANT') {
      for (const fee of fees) {
        insertAssignment(household.id, id, fee, quantityFor(fee.method, household));
        count++;
      }
    }
    if (oldDebt.length || (household.status !== 'VACANT' && fees.length)) {
      notify(household.id, 'Đợt thu mới', title + ' đã mở. Xem các khoản phải nộp trong mục Hóa đơn.');
    }
  }
  log(user, 'CREATE', 'PERIOD', id, 'Tạo đợt ' + title + ' và gán ' + count + ' khoản phí');
  return { ...find('periods', id), assigned: count, warning: count ? '' : 'Đợt thu chưa có khoản phí nào được gán.' };
}

function saveFee(body, id, user) {
  const code = value(body, 'code', 'Mã phí', { required: true, max: 35 }).toUpperCase();
  requireThat(code !== 'FEE_DEBT', 'Mã FEE_DEBT dành cho công nợ chuyển kỳ.', 'code');
  const method = choice(body, 'method', methods);
  const values = [code, value(body, 'name', 'Tên khoản phí', { required: true }),
    choice(body, 'type', ['MANDATORY','VOLUNTARY']), method, method === 'CONSUMPTION' ? choice(body, 'utility', utilities) : null,
    number(body, 'price', 'Đơn giá')];
  return atomic(() => {
    if (id) {
      requireThat(find('fees', id).code !== 'FEE_DEBT', 'Không thể sửa phí công nợ chuyển kỳ.', undefined, 409);
      run('UPDATE fees SET code=?,name=?,type=?,method=?,utility=?,price=? WHERE id=?', ...values, id);
    } else {
      id = run('INSERT INTO fees(code,name,type,method,utility,price) VALUES (?,?,?,?,?,?)', ...values).lastInsertRowid;
    }
    log(user, 'UPDATE', 'FEE', id, 'Lưu khoản phí ' + values[1]);
    return find('fees', id);
  });
}

export function setUtility(body, user) {
  const household = number(body, 'household', 'Căn hộ', { min: 1 });
  const period = number(body, 'period', 'Đợt thu', { min: 1 });
  const type = choice(body, 'type', utilities);
  const oldIndex = number(body, 'oldIndex', 'Chỉ số cũ', { max: 1e9 });
  const newIndex = number(body, 'newIndex', 'Chỉ số mới', { min: oldIndex, max: 1e9 });
  requireThat(find('periods', period).status === 'OPEN', 'Đợt thu đã đóng.', 'period', 409);
  const room = find('households', household);
  const linked = all("SELECT * FROM assignments WHERE household=? AND period=? AND method='CONSUMPTION' AND utility=?", household, period, type);
  const quantity = newIndex - oldIndex;
  for (const row of linked) {
    const required = Math.round(quantity * row.price);
    requireThat(Number.isSafeInteger(required) && required <= 1e15, 'Số tiền phải thu vượt giới hạn.', 'newIndex');
    requireThat(!row.carried_to, 'Khoản phí đã chuyển kỳ.', 'period', 409);
    requireThat(required >= row.paid, 'Số tiền mới thấp hơn số đã nộp.', 'newIndex', 409);
    run('UPDATE assignments SET quantity=?,required=? WHERE id=?', quantity, required, row.id);
  }
  const row = one(`INSERT INTO utility_records(household,period,type,old_index,new_index) VALUES (?,?,?,?,?)
    ON CONFLICT(household,period,type) DO UPDATE SET old_index=excluded.old_index,new_index=excluded.new_index
    RETURNING *`, household, period, type, oldIndex, newIndex);
  run('INSERT INTO utility_history(record,old_index,new_index,actor) VALUES (?,?,?,?)', row.id, oldIndex, newIndex, user.username);
  log(user, 'UPDATE', 'UTILITY', row.id, 'Cập nhật chỉ số ' + (type === 'WATER' ? 'nước' : 'điện') + ' của ' + room.apartment);
  return row;
}

export function collect(body, user, when = new Date().toISOString()) {
  const assignment = number(body, 'assignment', 'Khoản phí', { min: 1 });
  const requestId = value(body, 'requestId', 'Mã yêu cầu', { max: 80 }) || null;
  const note = value(body, 'note', 'Ghi chú', { max: 500 });
  const method = choice(body, 'method', ['CASH','TRANSFER'], 'CASH');
  const asked = number(body, 'amount', 'Số tiền', { optional: true, max: 1e15 });
  if (requestId) {
    const prior = one('SELECT * FROM receipts WHERE request_id=?', requestId);
    if (prior) {
      requireThat(prior.assignment === assignment && prior.actor === user.username && prior.note === note &&
        prior.method === method && (!asked || asked === prior.amount), 'Mã yêu cầu thanh toán đã được sử dụng.', undefined, 409);
      return one(receiptSelect + ' WHERE r.id=?', prior.id);
    }
  }
  const row = one('SELECT * FROM (' + assignmentSelect + ') WHERE id=?', assignment);
  requireThat(row, 'Không tìm thấy khoản phí.', 'assignment', 404);
  requireThat(row.period_status === 'OPEN', 'Đợt thu đã đóng.', undefined, 409);
  requireThat(['UNPAID','PARTIAL'].includes(row.status), 'Khoản phí chưa sẵn sàng hoặc đã được xử lý.', undefined, 409);
  const amount = asked || row.remaining;
  requireThat(amount <= row.remaining, 'Số tiền vượt quá phần còn phải nộp.', 'amount');
  const id = 'BL-' + randomUUID().toUpperCase();
  run('UPDATE assignments SET paid=paid+? WHERE id=?', amount, assignment);
  run('INSERT INTO receipts(id,assignment,amount,paid_at,note,actor,method,balance,request_id) VALUES (?,?,?,?,?,?,?,?,?)',
    id, assignment, amount, when, note, user.username, method, row.remaining - amount, requestId);
  notify(row.household, 'Đã ghi nhận thanh toán', row.fee_name + ' — ' + new Intl.NumberFormat('vi-VN').format(amount) + ' ₫.');
  log(user, 'PAY', 'RECEIPT', assignment, 'Ghi nhận thanh toán ' + row.apartment + ' · ' + row.fee_name);
  return one(receiptSelect + ' WHERE r.id=?', id);
}

function stats(query, user) {
  const year = number(query, 'year', 'Năm', { min: 2000, max: 2200, optional: true }) ?? Number(today().slice(0,4));
  const rows = assignments(query, user);
  const transactionRows = receipts(query, user);
  const summary = {
    required: 0, debt: 0, received: 0,
    households: user.role === 'RESIDENT' ? Number(Boolean(user.household)) : one('SELECT count(*) AS n FROM households').n,
    residents: user.role === 'RESIDENT' ? one('SELECT count(*) AS n FROM residents WHERE household=?', user.household).n :
      one('SELECT count(*) AS n FROM residents').n,
    paidHouseholds: 0, partialHouseholds: 0, unpaidHouseholds: 0
  };
  const householdState = new Map();
  for (const row of rows) {
    if (row.status === 'CARRIED' || row.fee_type === 'VOLUNTARY' || row.status === 'WAITING') continue;
    summary.required += row.required;
    summary.debt += row.remaining;
    if (!row.required) continue;
    const state = householdState.get(row.household) ?? { paid: 0, remaining: 0 };
    state.paid += row.paid;
    state.remaining += row.remaining;
    householdState.set(row.household, state);
  }
  for (const state of householdState.values()) {
    if (!state.remaining) summary.paidHouseholds++;
    else if (state.paid) summary.partialHouseholds++;
    else summary.unpaidHouseholds++;
  }
  const months = Array.from({length:12}, (_, i) => ({ month: i + 1, amount: 0 }));
  const categories = new Map();
  const feeTypes = new Map();
  const periods = new Map();
  const monthFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' });
  for (const row of transactionRows) {
    summary.received += row.amount;
    const [paidYear, month] = monthFormat.format(new Date(row.paid_at)).split('-').map(Number);
    if (paidYear === year) months[month - 1].amount += row.amount;
    const category = categories.get(row.fee_name) ?? { name: row.fee_name, type: row.fee_type, amount: 0 };
    category.amount += row.amount;
    categories.set(row.fee_name, category);
    feeTypes.set(row.fee_type, (feeTypes.get(row.fee_type) ?? 0) + row.amount);
    const period = periods.get(row.period) ?? { id: row.period, name: row.period_name, amount: 0 };
    period.amount += row.amount;
    periods.set(row.period, period);
  }
  return { ...summary, months, categories: [...categories.values()].sort((a,b) => b.amount-a.amount),
    feeTypes: [...feeTypes].map(([type,amount]) => ({type,amount})),
    periods: [...periods.values()], recent: user.role === 'ADMIN' ?
      all('SELECT * FROM activity ORDER BY id DESC LIMIT 7') :
      transactionRows.slice(0,7).map(row => ({ detail: row.fee_name + ' · ' + row.apartment, actor: row.actor, created: row.paid_at })),
    unread: one('SELECT count(*) AS total FROM notifications WHERE user_id=? AND is_read=0', user.id).total };
}

const receiptHeaders = ['Mã biên lai','Căn hộ','Đợt thu','Khoản phí','Số tiền (VND)','Thời điểm thu','Phương thức','Người thu','Ghi chú'];
const htmlDate = time => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(time));
const receiptRows = rows => rows.map(row => [row.id,row.apartment,row.period_name,row.fee_name,row.amount,htmlDate(row.paid_at),
  row.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản',row.actor,row.note]);

export function finance(route) {
  route('GET', '/api/fees', staff, ({ query }) => {
    const filter = where(query, { type: 'type', method: 'method' }, ['code','name']);
    return page(query, all('SELECT * FROM fees' + filter.sql + ' ORDER BY id DESC', ...filter.params).filter(row => row.code !== 'FEE_DEBT'));
  });
  route('POST', '/api/fees', admin, ({ body, user }) => saveFee(body, null, user));
  route('PUT', '/api/fees/:id', admin, ({ body, id, user }) => saveFee(body, id, user));
  route('DELETE', '/api/fees/:id', admin, ({ id, user }) => atomic(() => {
    const fee = find('fees', id);
    requireThat(fee.code !== 'FEE_DEBT', 'Không thể xóa phí công nợ chuyển kỳ.', undefined, 409);
    run('DELETE FROM fees WHERE id=?', id);
    log(user, 'DELETE', 'FEE', id, 'Xóa khoản phí ' + fee.name);
  }));
  route('GET', '/api/payments/periods', roles, ({ query }) => {
    const filter = where(query, { status: 'status' }, ['code','name']);
    return page(query, all('SELECT * FROM periods' + filter.sql + ' ORDER BY id DESC', ...filter.params));
  });
  route('POST', '/api/payments/periods', admin, ({ body, user }) => atomic(() => createPeriod(body, user)));
  for (const [action, status] of [['close','CLOSED'],['reopen','OPEN']]) {
    route('POST', '/api/payments/periods/:id/' + action, admin, ({ id, user }) => atomic(() => {
      const period = find('periods', id);
      run('UPDATE periods SET status=? WHERE id=?', status, id);
      log(user, 'UPDATE', 'PERIOD', id, (action === 'close' ? 'Đóng ' : 'Mở lại ') + period.name);
      return find('periods', id);
    }));
  }
  route('GET', '/api/utility-records', staff, ({ query }) => {
    const filter = where(query, { period: 'u.period', household: 'u.household', type: 'u.type' }, ['h.apartment','p.name']);
    return page(query, all(`SELECT u.*,h.apartment,p.name AS period_name FROM utility_records u JOIN households h
      ON h.id=u.household JOIN periods p ON p.id=u.period` + filter.sql + ' ORDER BY u.id DESC', ...filter.params));
  });
  route('POST', '/api/utility-records/update', staff, ({ body, user }) => atomic(() => setUtility(body, user)));
  route('GET', '/api/utility-records/history', staff, ({ query }) => {
    const filter = where(query, { period: 'u.period', household: 'u.household', type: 'u.type', record: 'x.record' }, ['h.apartment','x.actor','p.name']);
    return page(query, all(`SELECT x.*,u.type,h.apartment,p.name AS period_name FROM utility_history x
      JOIN utility_records u ON u.id=x.record JOIN households h ON h.id=u.household JOIN periods p ON p.id=u.period` +
      filter.sql + ' ORDER BY x.id DESC', ...filter.params));
  });
  route('GET', '/api/payments/assignments', roles, ({ query, user }) => page(query, assignments(query, user)));
  route('GET', '/api/payments/unpaid', roles, ({ query, user }) =>
    page(query, assignments(query, user).filter(row => row.remaining > 0 && row.fee_type === 'MANDATORY')));
  route('GET', '/api/payments/by-period/:id', roles, ({ id, query, user }) => {
    find('periods', id);
    return page(query, assignments({ ...query, period: id }, user));
  });
  route('POST', '/api/payments', staff, ({ body, user }) => atomic(() => collect(body, user)));
  route('GET', '/api/receipts', roles, ({ query, user }) => page(query, receipts(query, user)));
  route('GET', '/api/receipts/:receipt', roles, ({ receipt, user }) => {
    const row = one(receiptSelect + ' WHERE r.id=?', receipt);
    requireThat(row, 'Không tìm thấy biên lai.', undefined, 404);
    requireThat(user.role !== 'RESIDENT' || row.household === user.household, 'Bạn không có quyền xem biên lai này.', undefined, 403);
    return row;
  });
  route('GET', '/api/dashboard', roles, ({ query, user }) => stats(query, user));
  route('GET', '/api/statistics/overview', staff, ({ query, user }) => stats(query, user));
  route('GET', '/api/statistics/monthly', staff, ({ query, user }) => stats(query, user).months);
  route('GET', '/api/statistics/by-fee-type', staff, ({ query, user }) => all(
    'SELECT a.fee_type AS type,sum(r.amount) AS amount FROM receipts r JOIN assignments a ON a.id=r.assignment' +
    (query.period ? ' WHERE a.period=?' : '') + ' GROUP BY a.fee_type', ...(query.period ? [query.period] : [])));
  route('GET', '/api/statistics/by-period/:id', staff, ({ id, query, user }) => { find('periods', id); return stats({ ...query, period: id }, user); });
  route('GET', '/api/reports/receipts/by-period/:id', staff, ({ id, query, user }) => {
    find('periods', id);
    return download('Biên lai', 'bien-lai-theo-dot', receiptHeaders, receiptRows(receipts({ ...query, period: id }, user)));
  });
  route('GET', '/api/reports/receipts/by-date', staff, ({ query, user }) => {
    requireThat(query.from && query.to, 'Cần chọn cả ngày bắt đầu và ngày kết thúc.');
    return download('Biên lai', 'bien-lai-theo-ngay', receiptHeaders, receiptRows(receipts(query, user)));
  });
  route('GET', '/api/reports/debt/by-period/:id', staff, ({ id, query, user }) => {
    find('periods', id);
    return download('Công nợ', 'cong-no-theo-dot',
      ['Căn hộ','Chủ hộ','Khoản phí','Phải nộp (VND)','Đã nộp (VND)','Còn nợ (VND)'],
      assignments({ ...query, period: id }, user).filter(row => row.remaining > 0 && row.fee_type === 'MANDATORY')
        .map(row => [row.apartment,row.owner,row.fee_name,row.required,row.paid,row.remaining]));
  });
}

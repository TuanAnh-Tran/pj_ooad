import { all, one, run, atomic, requireThat, value, number, choice, find, sqlPage, where, log, today, roles, staff, admin, publicUser, password, hashPassword } from './db.mjs';
import { download } from './xlsx.mjs';

const householdSql = `SELECT h.*,
  (SELECT count(*) FROM residents r WHERE r.household=h.id AND r.status<>'MOVED_OUT') AS members,
  (SELECT count(*) FROM vehicles v WHERE v.household=h.id AND v.type='MOTORCYCLE') AS motorcycles,
  (SELECT count(*) FROM vehicles v WHERE v.household=h.id AND v.type='CAR') AS cars
  FROM households h`;
const residentSql = 'SELECT r.*, h.apartment FROM residents r LEFT JOIN households h ON h.id=r.household';
const residentFilters = { status: 'r.status', gender: 'r.gender', household: 'r.household' };
const name = input => value(input, 'name', 'Họ tên', { required: true });
const enabled = ['ACTIVE','PENDING','DISABLED'];
const authorizedHousehold = (user, id) => requireThat(user.role !== 'RESIDENT' || user.household === Number(id), 'Bạn không có quyền xem căn hộ này.', undefined, 403);
const profileInput = input => {
  const email = value(input, 'email', 'Email');
  const identity = value(input, 'identity', 'CCCD', { max: 12 });
  requireThat(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Email không hợp lệ.', 'email');
  requireThat(!identity || /^\d{12}$/.test(identity), 'CCCD phải có 12 chữ số.', 'identity');
  return [name(input), email, value(input, 'phone', 'Điện thoại', { max: 30 }), identity];
};

function residentList(query, paginate = false) {
  const filter = where(query, residentFilters, ['r.name','r.identity','h.apartment','r.phone']);
  const sql = residentSql + filter.sql + ' ORDER BY r.id DESC';
  return paginate ? sqlPage(query, sql, filter.params) : all(sql, ...filter.params);
}

function updateHousehold(input, user, id) {
  return atomic(() => {
    const apartment = value(input, 'apartment', 'Căn hộ', { required: true, max: 35 });
    const head = id ? one("SELECT name FROM residents WHERE household=? AND relationship='HEAD'", id) : null;
    const owner = head?.name ?? value(input, 'owner', 'Chủ hộ', { required: input.status !== 'VACANT' });
    const fields = [apartment, number(input, 'floor', 'Tầng', { min: -20, max: 300 }), owner,
      value(input, 'phone', 'Điện thoại', { max: 30 }), number(input, 'area', 'Diện tích', { whole: false, max: 100000 }),
      choice(input, 'status', ['OCCUPIED','VACANT','REPAIR'], 'OCCUPIED'), value(input, 'note', 'Ghi chú', { max: 500 })];
    if (id) {
      find('households', id);
      run('UPDATE households SET apartment=?,floor=?,owner=?,phone=?,area=?,status=?,note=? WHERE id=?', ...fields, id);
    } else {
      id = run('INSERT INTO households(apartment,floor,owner,phone,area,status,note) VALUES (?,?,?,?,?,?,?)', ...fields).lastInsertRowid;
      log(user, 'CREATE', 'HOUSEHOLD', id, 'Thêm căn hộ ' + apartment);
      return find('households', id);
    }
    log(user, 'UPDATE', 'HOUSEHOLD', id, 'Cập nhật căn hộ ' + apartment);
    return find('households', id);
  });
}

const relationships = ['HEAD','SPOUSE','CHILD','PARENT','SIBLING','OTHER'];
function residentMembership(household, relationship, previous) {
  requireThat(previous?.relationship !== 'HEAD' || previous.household === household && relationship === 'HEAD',
    'Hãy chọn chủ hộ mới trước khi chuyển hoặc gỡ cư dân này.', 'relationship', 409);
  requireThat(relationship !== 'HEAD' || household, 'Chủ hộ phải thuộc một căn hộ.', 'household');
  if (household) find('households', household);
}

function replaceHead(household, currentId, fullName) {
  run("UPDATE residents SET relationship='OTHER',updated=CURRENT_TIMESTAMP WHERE household=? AND relationship='HEAD' AND id<>?",
    household, currentId ?? -1);
  run('UPDATE households SET owner=? WHERE id=?', fullName, household);
}

function saveResident(input, user, id) {
  return atomic(() => {
    const previous = id ? find('residents', id) : null;
    const identity = value(input, 'identity', 'CCCD', { required: true, max: 12 });
    requireThat(/^\d{12}$/.test(identity), 'CCCD phải có 12 chữ số.', 'identity');
    const birth = value(input, 'birth', 'Ngày sinh', { max: 10 });
    if (birth) {
      const parsed = new Date(birth + 'T00:00:00Z');
      requireThat(/^\d{4}-\d{2}-\d{2}$/.test(birth) && !isNaN(parsed) &&
        parsed.toISOString().slice(0,10) === birth && birth <= today(), 'Ngày sinh không hợp lệ.', 'birth');
    }
    const household = number(input, 'household', 'Căn hộ', { min: 1, optional: true });
    const relationship = choice(input, 'relationship', relationships, 'OTHER');
    residentMembership(household, relationship, previous);
    const fullName = name(input);
    const status = choice(input, 'status', ['PERMANENT','TEMPORARY','ABSENT','MOVED_OUT'], 'PERMANENT');
    requireThat(relationship !== 'HEAD' || status !== 'MOVED_OUT', 'Chủ hộ phải còn thuộc căn hộ.', 'status', 409);
    if (relationship === 'HEAD') replaceHead(household, id, fullName);
    const fields = [fullName, identity, choice(input, 'gender', ['MALE','FEMALE','OTHER'], 'OTHER'), birth || null,
      value(input, 'phone', 'Điện thoại', { max: 30 }), value(input, 'hometown', 'Quê quán'),
      value(input, 'occupation', 'Nghề nghiệp'), relationship,
      status, household];
    if (previous) {
      run('UPDATE residents SET name=?,identity=?,gender=?,birth=?,phone=?,hometown=?,occupation=?,relationship=?,status=?,household=?,updated=CURRENT_TIMESTAMP WHERE id=?', ...fields, id);
    } else {
      id = run('INSERT INTO residents(name,identity,gender,birth,phone,hometown,occupation,relationship,status,household) VALUES (?,?,?,?,?,?,?,?,?,?)', ...fields).lastInsertRowid;
    }
    log(user, previous ? 'UPDATE' : 'CREATE', 'RESIDENT', id, (previous ? 'Cập nhật ' : 'Thêm cư dân ') + fullName);
    return find('residents', id);
  });
}

export function management(route) {
  route('GET', '/api/lookups', roles, ({ user }) => ({
    households: all('SELECT id,apartment,owner FROM households' + (user.role === 'RESIDENT' ? ' WHERE id=?' : '') + ' ORDER BY apartment',
      ...(user.role === 'RESIDENT' ? [user.household] : [])),
    periods: all('SELECT * FROM periods ORDER BY id DESC'),
    fees: user.role === 'RESIDENT' ? [] : all("SELECT * FROM fees WHERE code<>'FEE_DEBT' ORDER BY name")
  }));
  route('GET', '/api/residents/households', ['ADMIN','RESIDENT'], ({ query, user }) => {
    const filter = where(user.role === 'RESIDENT' ? { ...query, id: user.household ?? -1 } : query,
      { id: 'h.id', status: 'h.status' }, ['h.apartment','h.owner','h.phone']);
    return sqlPage(query, householdSql + filter.sql + ' ORDER BY h.apartment', filter.params);
  });
  route('GET', '/api/residents/households/:id', ['ADMIN','RESIDENT'], ({ id, user }) => {
    authorizedHousehold(user, id);
    find('households', id);
    return {
      ...one(householdSql + ' WHERE h.id=?', id),
      residents: all(residentSql + ' WHERE r.household=? ORDER BY r.name', id),
      vehicles: all('SELECT * FROM vehicles WHERE household=? ORDER BY plate', id)
    };
  });
  route('POST', '/api/residents/households', admin, ({ body, user }) => updateHousehold(body, user));
  route('PUT', '/api/residents/households/:id', admin, ({ body, id, user }) => updateHousehold(body, user, id));
  route('DELETE', '/api/residents/households/:id', admin, ({ id, user }) => atomic(() => {
    const row = find('households', id);
    run('DELETE FROM households WHERE id=?', id);
    log(user, 'DELETE', 'HOUSEHOLD', id, 'Xóa căn hộ ' + row.apartment);
  }));
  route('GET', '/api/residents/residents', ['ADMIN','RESIDENT'], ({ query, user }) =>
    residentList(user.role === 'RESIDENT' ? { ...query, household: user.household ?? -1 } : query, true));
  route('GET', '/api/residents/search', admin, ({ query }) => residentList(query, true));
  route('GET', '/api/residents/residents/:id', ['ADMIN','RESIDENT'], ({ id, user }) => {
    const row = find('residents', id);
    if (user.role === 'RESIDENT') {
      requireThat(user.household && user.household === row.household, 'Bạn không có quyền xem cư dân này.', undefined, 403);
    }
    return row;
  });
  route('POST', '/api/residents/residents', admin, ({ body, user }) => saveResident(body, user));
  route('PUT', '/api/residents/residents/:id', admin, ({ body, id, user }) => saveResident(body, user, id));
  route('DELETE', '/api/residents/residents/:id', admin, ({ id, user }) => atomic(() => {
    const row = find('residents', id);
    requireThat(row.relationship !== 'HEAD', 'Hãy đổi chủ hộ trước khi xóa cư dân này.', undefined, 409);
    run('DELETE FROM residents WHERE id=?', id);
    log(user, 'DELETE', 'RESIDENT', id, 'Xóa cư dân ' + row.name);
  }));
  function membership({ id, rid, body, user }, remove) {
    return atomic(() => {
      const household = find('households', id);
      const resident = find('residents', rid);
      requireThat(!remove || resident.household === id, 'Cư dân không thuộc căn hộ này.', undefined, 404);
      const destination = remove ? null : id;
      const relation = remove ? 'OTHER' : choice(body, 'relationship', relationships,
        resident.household === id ? resident.relationship : 'OTHER');
      residentMembership(destination, relation, resident);
      if (relation === 'HEAD') {
        requireThat(resident.status !== 'MOVED_OUT', 'Chủ hộ phải còn thuộc căn hộ.', 'relationship', 409);
        replaceHead(destination, rid, resident.name);
      }
      run('UPDATE residents SET household=?,relationship=?,updated=CURRENT_TIMESTAMP WHERE id=?', destination, relation, rid);
      log(user, remove ? 'UNLINK' : 'LINK', 'RESIDENT', rid,
        (remove ? 'Gỡ ' : 'Gắn ') + resident.name + (remove ? ' khỏi ' : ' vào ') + household.apartment);
      return find('residents', rid);
    });
  }
  route('POST', '/api/residents/households/:id/members/:rid', admin, context => membership(context, false));
  route('DELETE', '/api/residents/households/:id/members/:rid', admin, context => membership(context, true));
  route('GET', '/api/residents/activity', admin, ({ query }) => {
    const filter = where(query, { target: 'target', targetId: 'target_id', action: 'action' }, ['actor','detail']);
    return sqlPage(query, 'SELECT * FROM activity' + filter.sql + ' ORDER BY id DESC', filter.params);
  });
  route('GET', '/api/residents/stats', staff, () => ({
    households: one('SELECT count(*) AS total FROM households').total,
    residents: one('SELECT count(*) AS total FROM residents').total,
    residence: all('SELECT status,count(*) AS total FROM residents GROUP BY status')
  }));
  route('GET', '/api/reports/residents', staff, ({ query }) =>
    download('Cư dân', 'cu-dan', ['Họ tên','CCCD','Căn hộ','Ngày sinh','Điện thoại','Quê quán','Nghề nghiệp','Tình trạng'],
      residentList(query).map(row => [row.name,row.identity,row.apartment,row.birth,row.phone,row.hometown,row.occupation,
        { PERMANENT: 'Thường trú', TEMPORARY: 'Tạm trú', ABSENT: 'Tạm vắng', MOVED_OUT: 'Đã chuyển đi' }[row.status]])));
  route('GET', '/api/vehicles', staff, ({ query }) => {
    const filter = where(query, { household: 'v.household', type: 'v.type' }, ['v.plate','v.owner','v.brand','h.apartment']);
    return sqlPage(query, 'SELECT v.*,h.apartment FROM vehicles v JOIN households h ON h.id=v.household' + filter.sql + ' ORDER BY v.id DESC', filter.params);
  });
  function vehicle({ body, id, user }) {
    return atomic(() => {
      const household = number(body, 'household', 'Căn hộ', { min: 1 });
      find('households', household);
      const plate = value(body, 'plate', 'Biển số', { required: true, max: 25 }).toUpperCase().replace(/[\s.-]/g, '');
      requireThat(/^[A-Z0-9]{5,15}$/.test(plate), 'Biển số không hợp lệ.', 'plate');
      const fields = [plate, choice(body, 'type', ['MOTORCYCLE','CAR']), household,
        value(body, 'owner', 'Chủ xe', { required: true }), value(body, 'brand', 'Hãng xe')];
      if (id) {
        find('vehicles', id);
        run('UPDATE vehicles SET plate=?,type=?,household=?,owner=?,brand=? WHERE id=?', ...fields, id);
      } else {
        id = run('INSERT INTO vehicles(plate,type,household,owner,brand) VALUES (?,?,?,?,?)', ...fields).lastInsertRowid;
      }
      log(user, 'UPDATE', 'VEHICLE', id, 'Lưu phương tiện ' + plate);
      return find('vehicles', id);
    });
  }
  route('POST', '/api/vehicles', staff, vehicle);
  route('PUT', '/api/vehicles/:id', staff, vehicle);
  route('DELETE', '/api/vehicles/:id', staff, ({ id, user }) => atomic(() => {
    const row = find('vehicles', id);
    run('DELETE FROM vehicles WHERE id=?', id);
    log(user, 'DELETE', 'VEHICLE', id, 'Xóa phương tiện ' + row.plate);
  }));

  route('GET', '/api/users', admin, ({ query }) => {
    const filter = where(query, { role: 'u.role', status: 'u.status' }, ['u.username','u.name','h.apartment']);
    const data = sqlPage(query, 'SELECT u.*,h.apartment FROM users u LEFT JOIN households h ON h.id=u.household' + filter.sql + ' ORDER BY u.id DESC', filter.params);
    return { ...data, items: data.items.map(publicUser) };
  });
  route('POST', '/api/users', admin, ({ body }) => saveUser(body));
  route('PUT', '/api/users/:id', admin, ({ body, id, user }) => saveUser(body, id, user));
  route('PUT', '/api/users/:id/role', admin, ({ body, id, user }) => saveUser({ ...find('users', id), password: '', role: body.role }, id, user));
  route('PUT', '/api/users/:id/approve', admin, ({ id }) => {
    find('users', id);
    run("UPDATE users SET status='ACTIVE' WHERE id=?", id);
    return publicUser(find('users', id));
  });
  route('DELETE', '/api/users/:id', admin, ({ id, user }) => {
    requireThat(id !== user.id, 'Không thể xóa tài khoản đang đăng nhập.', undefined, 409);
    find('users', id);
    run('DELETE FROM users WHERE id=?', id);
  });
  route('POST', '/api/auth/register', null, ({ body }) => saveUser({ ...body, role: 'RESIDENT', status: 'PENDING', household: null }));
  route('GET', '/api/profile', roles, ({ user }) => publicUser(user));
  route('PUT', '/api/profile', roles, ({ body, user }) => {
    run('UPDATE users SET name=?,email=?,phone=?,identity=? WHERE id=?', ...profileInput(body), user.id);
    return publicUser(find('users', user.id));
  });
  route('GET', '/api/notifications', roles, ({ user, query }) =>
    sqlPage(query, 'SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC', [user.id]));
  route('PUT', '/api/notifications/mark-read', roles, ({ user }) => {
    run('UPDATE notifications SET is_read=1 WHERE user_id=?', user.id);
  });
}

function saveUser(body, id, actor) {
  return atomic(() => {
    const username = value(body, 'username', 'Tên đăng nhập', { required: true, max: 32 });
    requireThat(/^[a-zA-Z0-9_.-]{3,32}$/.test(username), 'Tên đăng nhập cần 3–32 ký tự chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.', 'username');
    const role = choice(body, 'role', roles);
    const status = choice(body, 'status', enabled);
    const household = role === 'RESIDENT' ? number(body, 'household', 'Căn hộ', { min: 1, optional: true }) : null;
    if (household) find('households', household);
    const data = [username, ...profileInput(body), role, status, household];
    if (id) {
      const existing = find('users', id);
      requireThat(actor.id !== id || (role === 'ADMIN' && status === 'ACTIVE'), 'Tài khoản hiện tại phải giữ quyền quản trị và trạng thái hoạt động.', 'role', 409);
      const hash = body.password ? hashPassword(password(body)) : existing.password;
      run('UPDATE users SET username=?,name=?,email=?,phone=?,identity=?,role=?,status=?,household=?,password=? WHERE id=?', ...data, hash, id);
      if (body.password || role !== existing.role || status !== existing.status || household !== existing.household) {
        run('DELETE FROM sessions WHERE user_id=?', id);
      }
    } else {
      id = run('INSERT INTO users(username,name,email,phone,identity,role,status,household,password) VALUES (?,?,?,?,?,?,?,?,?)',
        ...data, hashPassword(password(body))).lastInsertRowid;
    }
    return publicUser(find('users', id));
  });
}

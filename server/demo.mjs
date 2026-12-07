import { all, run, hashPassword, today } from './db.mjs';
import { createPeriod, setUtility, collect } from './finance.mjs';

export function seedDemo() {
  const rooms = [
    ['A-0801', 8, 'Nguyễn Minh Anh', 82, 'OCCUPIED'], ['A-0802', 8, 'Trần Gia Huy', 75, 'OCCUPIED'],
    ['A-0901', 9, 'Lê Hoàng Nam', 92, 'OCCUPIED'], ['A-0902', 9, 'Phạm Thu Hà', 68, 'OCCUPIED'],
    ['B-1001',10,'Đỗ Anh Tuấn',105,'OCCUPIED'], ['B-1002',10,'Vũ Ngọc Linh',73,'OCCUPIED'],
    ['B-1101',11,'Bùi Khánh An',89,'OCCUPIED'], ['B-1102',11,'',76,'VACANT']
  ];
  rooms.forEach(([apartment, floor, owner, area, status], i) => {
    run('INSERT INTO households(apartment,floor,owner,phone,area,status,note) VALUES (?,?,?,?,?,?,?)',
      apartment, floor, owner, owner ? '09000000' + String(i + 1).padStart(2,'0') : '', area, status, '');
    if (owner) {
      run('INSERT INTO residents(name,identity,gender,birth,phone,hometown,occupation,relationship,status,household) VALUES (?,?,?,?,?,?,?,?,?,?)',
        owner, '0000000000' + String(i + 1).padStart(2,'0'), i % 3 ? 'MALE' : 'FEMALE', '1991-05-12',
        '09000000' + String(i + 1).padStart(2,'0'), 'Hà Nội', 'Nhân viên văn phòng', 'HEAD', 'PERMANENT', i + 1);
      run('INSERT INTO vehicles(plate,type,household,owner,brand) VALUES (?,?,?,?,?)',
        '29A10000' + (i + 1), i % 3 ? 'MOTORCYCLE' : 'CAR', i + 1, owner, i % 3 ? 'Honda' : 'Toyota');
    }
  });
  run("INSERT INTO residents(name,identity,gender,birth,phone,hometown,occupation,relationship,status,household) VALUES ('Nguyễn Bảo An','000000000099','FEMALE','2014-04-08','','Hà Nội','','CHILD','PERMANENT',1)");
  for (const [username, pw, fullName, role, household] of [
    ['admin','admin123','Quản trị BlueMoon','ADMIN',null], ['accountant','accountant123','Kế toán BlueMoon','ACCOUNTANT',null],
    ['resident1','user123','Nguyễn Minh Anh','RESIDENT',1]
  ]) {
    run("INSERT INTO users(username,password,name,role,status,household) VALUES (?,?,?,?,'ACTIVE',?)",
      username, hashPassword(pw), fullName, role, household);
  }
  const fees = [
    ['QL','Phí quản lý','MANDATORY','PER_M2',null,12000], ['VS','Vệ sinh','MANDATORY','FIXED',null,90000],
    ['XE','Gửi xe máy','MANDATORY','PER_MOTORCYCLE',null,65000], ['OTO','Gửi ô tô','MANDATORY','PER_CAR',null,850000],
    ['DIEN','Tiền điện','MANDATORY','CONSUMPTION','ELECTRIC',3200], ['NUOC','Tiền nước','MANDATORY','CONSUMPTION','WATER',17000],
    ['QD','Quỹ cộng đồng','VOLUNTARY','FIXED',null,100000]
  ];
  for (const fee of fees) run('INSERT INTO fees(code,name,type,method,utility,price) VALUES (?,?,?,?,?,?)', ...fee);
  const actor = { username: 'admin' };
  const [year, month, day] = today().split('-').map(Number);
  for (let offset = 6; offset >= 0; offset--) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    const key = date.toISOString().slice(0,7);
    const period = createPeriod({ code: key, name: 'Tháng ' + (date.getUTCMonth() + 1) + '/' + date.getUTCFullYear(),
      feeIds: offset === 0 ? [1,2,3,4,5,6,7] : [1,2,3,4] }, actor);
    run('UPDATE periods SET created=? WHERE id=?', key + '-01 08:00:00', period.id);
    if (!offset) {
      for (let i = 1; i <= 5; i++) {
        setUtility({ household:i, period:period.id, type:'ELECTRIC', oldIndex:1800 + i * 20, newIndex:1890 + i * 31 }, actor);
        setUtility({ household:i, period:period.id, type:'WATER', oldIndex:120 + i * 4, newIndex:126 + i * 5 }, actor);
      }
    }
    const rows = all('SELECT id,required,household FROM assignments WHERE period=? AND required>0 ORDER BY id', period.id);
    for (const row of rows) {
      if (offset && row.household === ((offset % 6) + 1) && row.required < 100000 && row.id % 2) continue;
      if (!offset && row.household > 3) continue;
      collect({ assignment: row.id, amount: !offset && row.household === 3 ? Math.floor(row.required / 2) : 0,
        note: 'Giao dịch minh họa', method: row.id % 3 ? 'TRANSFER' : 'CASH' },
        { username: 'accountant' }, key + '-' + String(offset ? 6 + row.id % 17 : Math.min(day, 5)).padStart(2,'0') + 'T03:00:00.000Z');
    }
    if (offset) run("UPDATE periods SET status='CLOSED' WHERE id=?", period.id);
  }
}

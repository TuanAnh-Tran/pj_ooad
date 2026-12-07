import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

process.env.BLUEMOON_DB = ':memory:';
process.env.BLUEMOON_ADMIN_PASSWORD = 'dev-passphrase-test';
const { initialize, one, run } = await import('../server/db.mjs');
const { handleRequest } = await import('../server/index.mjs');
const { quantityFor } = await import('../server/finance.mjs');

initialize();

async function request(url, { method = 'GET', body, cookie, status = 200, origin } = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const headers = { host: '127.0.0.1:8080', 'content-length': String(Buffer.byteLength(payload)) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const req = Object.assign(Readable.from(payload ? [Buffer.from(payload)] : []), {
    url, method, headers, socket: { remoteAddress:'127.0.0.1' }
  });
  const result = { headers: {} };
  const res = {
    get headersSent() { return Boolean(result.code); },
    setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
    writeHead(code, extra) { result.code = code; for (const [key, value] of Object.entries(extra)) this.setHeader(key,value); },
    end(data) { result.body = data; }
  };
  await handleRequest(req,res);
  assert.equal(result.code,status,Buffer.isBuffer(result.body) ? url : url + ' ' + result.body);
  if (result.headers['content-type']?.startsWith('application/json')) result.body = JSON.parse(result.body);
  return result;
}
async function login(username, password) {
  const result = await request('/api/auth/login',{method:'POST',status:201,body:{username,password}});
  assert.ok(result.headers['set-cookie'].includes('HttpOnly'));
  assert.ok(!Object.hasOwn(result.body,'password'));
  const cookie = result.headers['set-cookie'].split(';')[0];
  return (url, options = {}) => request(url,{...options,cookie});
}
const post = (body, status = 201) => ({method:'POST',body,status});
const put = (body, status = 200) => ({method:'PUT',body,status});
const postEmpty = (status = 201) => ({method:'POST',status});
const hh = apartment => ({apartment,floor:12,owner:'Nguyễn Hoài An',area:80,phone:'0900009999',status:'OCCUPIED'});
const residentData = {name:'Đặng Minh An',identity:'999000000001',birth:'1996-03-20',relationship:'OTHER',status:'PERMANENT'};
const password = 'dev-passphrase-test';

test('BlueMoon full-stack backend workflows', async t => {
  let admin, accountant, resident;
  let room, other, member, period, next, meter, fixed, partialReceipt;
  const accounts = '/api/users';
  const houses = '/api/residents/households';
  const residents = '/api/residents/residents';
  const periods = '/api/payments/periods';
  const pay = '/api/payments';

  await t.test('UC01/03: login, session, account approval and server-side roles', async () => {
    await request('/api/health');
    await request(pay,{...post({},401)});
    await request('/api/auth/login',post({username:'admin',password:'wrong'},401));
    admin = await login('admin',password);
    const foreign = 'https://unrelated.example';
    await admin(accounts,{...post({},403),origin:foreign});
    await admin(accounts,post({username:'accountant1',name:'Kế toán kiểm thử',password,role:'ACCOUNTANT',status:'ACTIVE'}));
    accountant = await login('accountant1',password);
    await accountant(accounts,{status:403});
    await accountant(houses,post(hh('NOT-ALLOWED'),403));
    const registered = (await request('/api/auth/register',post({username:'resident-test',name:'Cư dân kiểm thử',password,role:'ADMIN'}))).body;
    assert.equal(registered.role,'RESIDENT');
    assert.equal(registered.status,'PENDING');
    await request('/api/auth/login',post({username:'resident-test',password},403));
    await admin(accounts + '/' + registered.id + '/approve',put(undefined));
    resident = await login('resident-test',password);
    assert.equal((await resident(houses)).body.total,0);
  });

  await t.test('UC04–07: household and resident CRUD, validation, members, history and search', async () => {
    room = (await admin(houses,post(hh('A-1201')))).body;
    await admin(houses,post(hh('a-1201'),409));
    await admin(houses + '/' + room.id,put({...hh('A-1201'),area:-1},400));
    other = (await admin(houses,post(hh('A-1202')))).body;
    const temporary = (await admin(houses,post(hh('A-1203')))).body;
    await admin(houses + '/' + temporary.id,{method:'DELETE'});
    member = (await admin(residents,post({...residentData,household:room.id}))).body;
    await admin(residents,post(residentData,409));
    await admin(residents,post({...residentData,identity:'12345678901'},400));
    await admin(residents,post({...residentData,identity:'999000000002',birth:'2025-02-29'},400));
    await admin(houses + '/' + room.id,{method:'DELETE',status:409});
    const found = (await admin('/api/residents/search?search=Dang%20Minh&size=1')).body;
    assert.equal(found.items[0].id,member.id);
    const attached = '/members/' + member.id;
    await admin(houses + '/' + other.id + attached,post({relationship:'OTHER'}));
    assert.equal((await admin(houses + '/' + room.id)).body.members,0);
    assert.equal((await admin(houses + '/' + other.id)).body.members,1);
    await admin(houses + '/' + other.id + attached,{method:'DELETE'});
    await admin(houses + '/' + room.id + attached,post({relationship:'HEAD'}));
    await admin(houses + '/' + room.id + attached,{method:'DELETE',status:409});
    assert.equal((await admin(houses + '/' + room.id)).body.owner,member.name);
    const newHead = (await admin(residents,post({...residentData,name:'Chủ hộ mới',identity:'999000000009',
      household:room.id,relationship:'HEAD'}))).body;
    assert.equal((await admin(residents + '/' + member.id)).body.relationship,'OTHER');
    assert.equal((await admin(houses + '/' + room.id)).body.owner,newHead.name);
    assert.ok((await admin('/api/residents/activity?target=RESIDENT&targetId=' + member.id)).body.total >= 4);
    const registered = (await admin(accounts + '?search=resident-test')).body.items[0];
    await admin(accounts + '/' + registered.id,put({...registered,household:room.id}));
    await resident('/api/auth/me',{status:401});
    resident = await login('resident-test',password);
    assert.equal((await resident(houses)).body.total,1);
    await resident(houses + '/' + other.id,{status:403});
    await resident(accounts,{status:403});
    await resident('/api/profile',put({name:'Cư dân A1201',email:'demo@example.test'}));
    await resident('/api/profile/password',put({current:'wrong',password:'new-resident-password'},400));
    await resident('/api/profile/password',put({current:password,password:'new-resident-password'}));
    await resident('/api/auth/logout',postEmpty());
    await resident('/api/auth/me',{status:401});
    resident = await login('resident-test','new-resident-password');
  });

  await t.test('UC08–10: all fee calculators, period snapshot, vehicles and utility audit history', async () => {
    const quantities = {area:80,members:4,motorcycles:2,cars:1};
    assert.deepEqual(['FIXED','PER_PERSON','PER_M2','PER_MOTORCYCLE','PER_CAR','CONSUMPTION']
      .map(method => quantityFor(method,quantities)),[1,4,80,2,1,0]);
    const allFees = '/api/fees';
    const fee = {code:'TEST-FIXED',name:'Vệ sinh kiểm thử',type:'MANDATORY',method:'FIXED',price:100000};
    await accountant(allFees,post(fee,403));
    fixed = (await admin(allFees,post(fee))).body;
    const area = (await admin(allFees,post({...fee,code:'TEST-AREA',name:'Phí diện tích',method:'PER_M2',price:7000}))).body;
    const water = (await admin(allFees,post({...fee,code:'TEST-WATER',name:'Tiền nước',method:'CONSUMPTION',utility:'WATER',price:10000}))).body;
    const vehicle = {plate:'30A-12345',type:'CAR',household:room.id,owner:'Cư dân A1201',brand:'Toyota'};
    await accountant('/api/vehicles',post(vehicle));
    await accountant('/api/vehicles',post({...vehicle,plate:'30A.12345'},409));
    const feeIds = [fixed.id,area.id,water.id];
    period = (await admin(periods,post({code:'P01',name:'Kỳ kiểm thử 1',feeIds}))).body;
    assert.equal(period.assigned,6);
    await admin(periods,post({code:'P01',name:'Trùng kỳ',feeIds},409));
    assert.equal((await admin(periods)).body.total,1);
    await admin(allFees + '/' + area.id,put({...area,price:8000}));
    await admin(allFees + '/' + area.id,{method:'DELETE',status:409});
    let assigned = (await accountant(pay + '/by-period/' + period.id + '?household=' + room.id)).body.items;
    assert.equal(assigned.find(row => row.fee === area.id).required,560000);
    meter = assigned.find(row => row.fee === water.id);
    assert.equal(meter.status,'WAITING');
    const reading = {household:room.id,period:period.id,type:'WATER',oldIndex:120,newIndex:125};
    const endpoint = '/api/utility-records/update';
    await accountant(endpoint,post({...reading,newIndex:119},400));
    await accountant(endpoint,post(reading));
    await accountant(endpoint,post({...reading,newIndex:128}));
    assert.equal((await accountant('/api/utility-records')).body.total,1);
    assert.equal((await accountant('/api/utility-records/history')).body.total,2);
    assigned = (await accountant(pay + '/by-period/' + period.id + '?household=' + room.id)).body.items;
    assert.equal(assigned.find(row => row.id === meter.id).required,80000);
  });

  await t.test('UC11–13: partial payments, idempotence, concurrent requests, rollover and receipt scope', async () => {
    const assignments = pay + '/by-period/' + period.id;
    const firstRows = (await accountant(assignments + '?household=' + room.id)).body.items;
    const invoice = firstRows.find(row => row.fee === fixed.id);
    const paid = {assignment:invoice.id,amount:25000,requestId:'invoice-1'};
    partialReceipt = (await accountant(pay,post(paid))).body;
    const replay = (await accountant(pay,post(paid))).body;
    assert.equal(replay.id,partialReceipt.id);
    const debt = (await accountant(pay + '/unpaid?household=' + room.id + '&status=PARTIAL')).body.items;
    assert.equal(debt[0].remaining,75000);
    assert.equal((await resident('/api/receipts/' + replay.id)).body.amount,25000);
    await accountant(pay,post({assignment:invoice.id,amount:80000},400));
    const another = (await accountant(assignments + '?household=' + other.id)).body.items.find(row => row.fee === fixed.id);
    const concurrency = await Promise.all(Array.from({length:10},(_,i) =>
      accountant(pay,post({assignment:another.id,amount:10000,requestId:'parallel-' + i}))));
    assert.equal(concurrency.length,10);
    assert.equal(one('SELECT paid FROM assignments WHERE id=?',another.id).paid,100000);
    assert.equal(one('SELECT count(*) AS total FROM receipts WHERE assignment=?',another.id).total,10);
    await accountant(pay,post({assignment:another.id,amount:0},409));
    await resident('/api/receipts/' + concurrency[0].body.id,{status:403});
    assert.equal((await resident('/api/receipts?household=' + other.id)).body.items[0].household,room.id);
    await admin(periods + '/' + period.id + '/close',postEmpty());
    await accountant(pay,post({assignment:invoice.id},409));
    await admin(periods + '/' + period.id + '/reopen',postEmpty());
    const oldBalance = (await accountant(pay + '/unpaid?household=' + room.id)).body.items.reduce((sum,row) => sum+row.remaining,0);
    next = (await admin(periods,post({code:'P02',name:'Kỳ kiểm thử 2',feeIds:[]}))).body;
    const carried = (await accountant(pay + '/by-period/' + next.id + '?household=' + room.id)).body.items;
    assert.equal(carried.length,1);
    assert.equal(carried[0].fee_code,'FEE_DEBT');
    assert.equal(carried[0].required,oldBalance);
    await accountant(pay,post({assignment:invoice.id},409));
    const third = (await admin(periods,post({code:'P03',name:'Kỳ kiểm thử 3',feeIds:[]}))).body;
    const final = (await accountant(pay + '/by-period/' + third.id + '?household=' + room.id)).body.items;
    assert.equal(final[0].required,oldBalance);
    const settled = (await accountant(pay,post({assignment:final[0].id,amount:0}))).body;
    assert.equal(settled.amount,oldBalance);
    assert.throws(() => run('DELETE FROM receipts WHERE id=?',partialReceipt.id),/Biên lai/);
    assert.ok((await resident('/api/notifications')).body.items.some(item => !item.is_read));
    await resident('/api/notifications/mark-read',put(undefined));
    assert.ok((await resident('/api/notifications')).body.items.every(item => item.is_read));
  });

  await t.test('UC02/14/15: dashboard, reports, date filtering and XLSX files', async () => {
    const stats = (await accountant('/api/statistics/overview?period=' + period.id)).body;
    assert.equal(stats.received,125000);
    assert.equal(stats.months.reduce((sum,row) => sum+row.amount,0),125000);
    assert.equal(stats.feeTypes[0].amount,125000);
    assert.equal((await resident('/api/dashboard')).body.households,1);
    await accountant('/api/receipts?from=2026-05-01&to=2026-04-30',{status:400});
    for (const url of [
      '/api/reports/residents', '/api/reports/receipts/by-period/' + period.id,
      '/api/reports/receipts/by-date?from=2000-01-01&to=2200-01-01',
      '/api/reports/debt/by-period/' + next.id
    ]) {
      const exportFile = await accountant(url);
      assert.match(exportFile.headers['content-disposition'],/\.xlsx"/);
      assert.equal(exportFile.body.subarray(0,4).readUInt32LE(),0x04034b50);
      assert.match(exportFile.body.toString('utf8'),/xl\/worksheets\/sheet1\.xml/);
    }
    await resident('/api/reports/residents',{status:403});
  });

  await t.test('Static frontend entry point serves all modules', async () => {
    const home = await request('/');
    assert.match(home.body.toString(),/<title>BlueMoon/);
    for (const path of ['app.js','styles.css','ui.js','icons.js','people.js','finance.js','offline.js','sw.js']) {
      const file = await request('/' + path);
      assert.ok(file.body.length > 0);
    }
  });
});

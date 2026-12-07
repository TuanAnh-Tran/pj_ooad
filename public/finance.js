import { icon } from './icons.js';
import { state, esc, fmt, money, date, label, badge, art, isAdmin, isStaff, button, mini, primary, rowActions, linkButton, select,
  input, field, optHouse, optPeriod, filterBar, filterSelect, filterDate, paged, pageHead, details, showDetail, dialogForm,
  editForm, removeForm, confirmAction, api, query, toast, panel, table } from './ui.js';

const fees = '/api/fees';
const periods = '/api/payments/periods';
const utilities = '/api/utility-records';
const receipts = '/api/receipts';
const feeTypes = ['MANDATORY','VOLUNTARY'];
const methods = ['FIXED','PER_PERSON','PER_M2','PER_MOTORCYCLE','PER_CAR','CONSUMPTION'];
const utils = ['ELECTRIC','WATER'];
const paymentStates = ['UNPAID','PARTIAL','PAID','WAITING','CARRIED'];
const staffFilter = () => isStaff() ? filterSelect('household',optHouse(),'Tất cả căn hộ') : '';
const strong = value => '<strong>' + esc(value || '—') + '</strong>';
const secondary = value => '<small>' + esc(value || '—') + '</small>';
const monetary = value => '<span class="currency">' + money(value) + '</span>';
const room = row => strong(row.apartment) + (row.owner ? secondary(row.owner) : '');
const filterPeriod = () => filterSelect('period',optPeriod(),'Tất cả đợt thu');
const required = { required:true };

function feesHtml(data) {
  return pageHead('Khoản phí','Đơn giá và phương thức tính phí áp dụng khi tạo đợt thu.',isAdmin() ? primary('Thêm khoản phí','create-fee') : '') +
    paged(data,['Mã phí','Tên khoản phí','Loại','Cách tính','Đơn giá',...(isAdmin() ? ['Thao tác'] : [])],
      data.items.map(row => [esc(row.code),strong(row.name),badge(row.type),esc(label(row.method) + (row.utility ? ' · ' + label(row.utility) : '')),
        monetary(row.price),...(isAdmin() ? [rowActions(mini('Sửa','edit-fee',row.id),mini('Xóa','delete-fee',row.id,'danger'))] : [])]),
      filterBar(filterSelect('type',feeTypes,'Tất cả loại phí') + filterSelect('method',methods,'Tất cả cách tính'),'Tên hoặc mã phí…'));
}
function editFee(row = {}) {
  const form = editForm(row.id ? 'Cập nhật khoản phí' : 'Thêm khoản phí',[
    field('Mã phí',input('code','text',row.code,{...required,maxlength:35})),
    field('Tên khoản phí',input('name','text',row.name,{...required,maxlength:150})),
    field('Loại phí',select('type',feeTypes,row.type)),field('Cách tính',select('method',methods,row.method)),
    field('Đơn giá (VND)',input('price','number',row.price,{...required,min:0,max:1e12,step:1})),
    field('Tiện ích',select('utility',utils,row.utility))
  ].join(''),fees + (row.id ? '/' + row.id : ''),row.id ? 'PUT' : 'POST');
  const check = () => {
    const hidden = form.elements.method.value !== 'CONSUMPTION';
    form.elements.utility.closest('label').hidden = hidden;
    form.elements.utility.disabled = hidden;
  };
  form.elements.method.addEventListener('change',check);
  check();
}
function periodHtml(data) {
  return pageHead('Đợt thu','Tạo kỳ thu, tự động gán phí và chuyển số nợ chưa thanh toán.',isAdmin() ? primary('Tạo đợt thu','create-period') : '') +
    paged(data,['Mã đợt','Tên đợt thu','Ngày tạo','Trạng thái','Thao tác'],data.items.map(row => [
      esc(row.code),strong(row.name),date(row.created),badge(row.status),rowActions(
        linkButton('Xem khoản thu','payments?period=' + row.id,{style:'small'}),
        isAdmin() && mini(row.status === 'OPEN' ? 'Đóng đợt' : 'Mở lại','toggle-period',row.id))
    ]),filterBar(filterSelect('status',['OPEN','CLOSED'],'Tất cả trạng thái'),'Tên hoặc mã đợt…'));
}
function createPeriod() {
  const list = state.lookups.fees ?? [];
  dialogForm('Tạo đợt thu',[
    field('Mã đợt',input('code','text','',{...required,maxlength:35,placeholder:'2027-01'})),
    field('Tên đợt',input('name','text','',{...required,maxlength:150,placeholder:'Tháng 1/2027'})),
    '<fieldset class="field wide checklist"><legend>Khoản phí áp dụng</legend>' + (list.length ? list.map(item =>
      '<label><input type="checkbox" name="feeIds" value="' + item.id + '"' + (item.type === 'MANDATORY' ? ' checked' : '') + '>' +
      esc(item.name) + ' · ' + esc(label(item.type)) + ' · ' + money(item.price) + '</label>').join('') :
      '<p class="caption">Danh mục chưa có khoản phí.</p>') + '</fieldset>',
    '<p class="caption wide">Số dư bắt buộc chưa nộp được chuyển sang đợt mới và chỉ thu một lần.</p>'
  ].join(''),(body,form) => api(periods,{method:'POST',body:{...body,feeIds:new FormData(form).getAll('feeIds').map(Number)}}),
  'Tạo và gán phí',result => toast(result.warning || 'Đã tạo đợt và gán ' + result.assigned + ' khoản phí.'));
}
function utilityHtml(data, history = false) {
  return pageHead(history ? 'Lịch sử chỉ số' : 'Chỉ số điện nước',history ?
    'Tra cứu các lần nhập và điều chỉnh chỉ số.' : 'Nhập chỉ số cũ và mới để tự động tính phí tiêu thụ.',
    history ? linkButton('Về chỉ số điện nước','utility') :
      rowActions(linkButton('Lịch sử cập nhật','utility-history'),primary('Nhập chỉ số','create-utility'))) +
    paged(data,['Căn hộ','Đợt thu','Tiện ích','Chỉ số cũ','Chỉ số mới','Tiêu thụ',...(history ? ['Người nhập','Thời điểm'] : ['Thao tác'])],
      data.items.map(row => [room(row),esc(row.period_name),badge(row.type),fmt(row.old_index),fmt(row.new_index),
        fmt(row.new_index-row.old_index) + (row.type === 'WATER' ? ' m³' : ' kWh'),
        ...(history ? [esc(row.actor),date(row.created)] : [rowActions(mini('Cập nhật','edit-utility',row.id),
          linkButton('Lịch sử','utility-history?record=' + row.id,{style:'small'}))])]),
      filterBar(filterPeriod() + staffFilter() + filterSelect('type',utils,'Tất cả tiện ích') +
        (state.filters.record ? input('record','hidden',state.filters.record) : ''),'Căn hộ hoặc đợt thu…'));
}
function editUtility(row = {}) {
  const form = editForm(row.id ? 'Cập nhật chỉ số' : 'Nhập chỉ số điện nước',[
    field('Căn hộ',select('household',optHouse(),row.household,{...required,empty:'Chọn căn hộ'})),
    field('Đợt thu',select('period',optPeriod(true),row.period,{...required,empty:'Chọn đợt mở'})),
    field('Tiện ích',select('type',utils,row.type)),
    field('Chỉ số cũ',input('oldIndex','number',row.old_index,{...required,min:0,max:1e9,step:1})),
    field('Chỉ số mới',input('newIndex','number',row.new_index,{...required,min:0,max:1e9,step:1}))
  ].join(''),utilities + '/update','POST');
  if (row.id) {
    for (const key of ['household','period','type']) {
      form.elements[key].disabled = true;
      form.insertAdjacentHTML('afterbegin',input(key,'hidden',row[key]));
    }
  }
}
function paymentsHtml(data, debt = false) {
  const action = isStaff() ? (debt ? linkButton('Tất cả khoản thu','payments') : linkButton('Xem công nợ','debt')) : '';
  return pageHead(debt ? 'Công nợ' : isStaff() ? 'Thu phí' : 'Hóa đơn',debt ?
    'Các khoản bắt buộc chưa nộp đủ, bao gồm khoản thanh toán một phần.' :
    isStaff() ? 'Tra cứu khoản phải thu và ghi nhận thanh toán theo căn hộ.' : 'Các khoản phải nộp và tình trạng thanh toán của căn hộ.',
    action) + paged(data,['Căn hộ','Khoản phí','Phải nộp','Đã nộp','Còn lại','Trạng thái','Thao tác'],
      data.items.map(row => [room(row),strong(row.fee_name) + secondary(row.period_name + (row.fee_type === 'VOLUNTARY' ? ' · Tự nguyện' : '')),
        row.status === 'WAITING' ? '—' : monetary(row.required),monetary(row.paid),monetary(row.remaining),badge(row.status),
        rowActions(mini('Chi tiết','view-payment',row.id),isStaff() && row.period_status === 'OPEN' &&
          ['PARTIAL','UNPAID'].includes(row.status) && mini('Ghi thu','pay',row.id,'primary'))]),
      filterBar(filterPeriod() + staffFilter() + filterSelect('status',debt ? paymentStates.slice(0,2) : paymentStates,'Tất cả trạng thái'),
        'Khoản phí, căn hộ…'));
}
function pay(row) {
  const requestId = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
  dialogForm('Ghi nhận nộp tiền',[
    '<div class="wide">' + details([['Căn hộ',row.apartment],['Khoản phí',row.fee_name],['Đợt thu',row.period_name],['Còn phải nộp',money(row.remaining)]]) + '</div>',
    field('Số tiền (VND)',input('amount','number',row.remaining,{ ...required,min:1,max:row.remaining,step:1 })),
    field('Phương thức',select('method',['CASH','TRANSFER'],'TRANSFER')),
    field('Ghi chú','<textarea name="note" maxlength="500"></textarea>',true)
  ].join(''),body => api('/api/payments',{method:'POST',body:{...body,assignment:row.id,requestId}}),
  'Xác nhận thanh toán',row => {
    toast('Đã ghi nhận ' + money(row.amount) + '.');
    showReceipt(row);
  });
}
function receiptHtml(data) {
  return pageHead('Biên lai','Tra cứu lịch sử giao dịch theo căn hộ, đợt thu hoặc khoảng ngày.',
    isStaff() ? linkButton('Xuất Excel','reports',{ icon:'download' }) : '') +
    paged(data,['Mã biên lai','Căn hộ','Khoản phí','Số tiền','Ngày thu','Thao tác'],data.items.map(row => [
      '<span title="' + esc(row.id) + '">' + strong(row.id.slice(0,12)) + '</span>' + secondary(label(row.method)),
      room(row),strong(row.fee_name) + secondary(row.period_name),monetary(row.amount),date(row.paid_at),mini('Xem biên lai','view-receipt',row.id)
    ]),filterBar(filterPeriod() + staffFilter() + filterDate('from','Từ ngày') + filterDate('to','Đến ngày'),'Mã biên lai, khoản phí…'));
}
function showReceipt(row) {
  showDetail('Biên lai thanh toán',details([
    ['Mã biên lai',row.id,true],['Căn hộ',row.apartment],['Chủ hộ',row.owner],['Khoản phí',row.fee_name],['Đợt thu',row.period_name],
    ['Số tiền đã nộp',money(row.amount)],['Còn lại sau giao dịch',money(row.balance)],['Phương thức',label(row.method)],
    ['Người thu',row.actor],['Thời điểm',date(row.paid_at)],['Ghi chú',row.note,true]
  ]),button('In biên lai','print-receipt',{style:'primary'}));
}

function metric(title,value,caption,glyph,theme) {
  return '<article class="metric"><div class="metric-top"><span class="metric-icon ' + theme + '">' + icon(glyph) + '</span>' +
    esc(title) + '</div><strong class="metric-value">' + esc(value) + '</strong><small>' + esc(caption) + '</small></article>';
}
const localClock = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit'});
const now = () => localClock.format(new Date()).split('-').map(Number);

function chart(months, year) {
  const [currentYear,current] = now();
  const max = Math.max(0, ...months.map(row => row.amount));
  const scale = Math.max(4, 4 * Math.ceil(max / 4 / 1000000) * 1000000);
  const axis = [scale,scale/4*3,scale/2,scale/4,0].map(value =>
    '<span>' + (value ? fmt(Math.round(value / 10000) / 100) + ' tr' : '0') + '</span>').join('');
  return '<div class="chart-scroll"><div class="chart" aria-label="Doanh thu theo tháng"><div class="chart-axis">' + axis +
    '</div><div class="chart-plot">' + months.map(row => {
      const percentage = row.amount / scale * 100;
      const title = 'Tháng ' + row.month + ', ' + money(row.amount);
      return '<div class="chart-col"><span tabindex="0" class="chart-bar ' +
        (year === currentYear && row.month === current ? 'current' : '') +
        '" style="--bar:' + percentage + '%" aria-label="' + esc(title) + '" title="' + esc(title) + '"></span><span class="bar-label">T' + row.month + '</span></div>';
    }).join('') + '</div></div></div>';
}
function donut(categories) {
  if (!categories.length) return '<p class="empty">Chưa có giao dịch trong phạm vi đã chọn.</p>';
  const palette = ['#a28bff','#69d4d6','#79a1f3','#e78bc9','#f3bf80','#83d4a7'];
  const items = categories.length > 6 ? [...categories.slice(0,5),{
    name:'Khác',amount:categories.slice(5).reduce((total,item) => total+item.amount,0)
  }] : categories;
  const total = items.reduce((sum,item) => sum+item.amount,0);
  let start = 0;
  const segments = items.map((row,i) => {
    const end = start + row.amount/total*100;
    const result = palette[i] + ' ' + start + '% ' + end + '%';
    start = end;
    return result;
  });
  return '<div class="donut-layout"><div class="donut" style="--donut:conic-gradient(' + segments.join(',') + ')"><span>' +
    items.length + '<br>nhóm phí</span></div><ul class="clean legend">' + items.map((row,i) =>
    '<li><i style="--swatch:' + palette[i] + '"></i><span>' + esc(row.name) + '</span><strong>' +
    Math.round(row.amount/total*100) + '%</strong></li>').join('') + '</ul></div>';
}
function dashboard(data, statistics = false) {
  const [currentYear] = now();
  const year = Number(state.filters.year) || currentYear;
  const resident = state.user.role === 'RESIDENT';
  const displayName = state.user.role === 'ADMIN' ? 'Ban quản lý' : state.user.role === 'ACCOUNTANT' ? 'Kế toán' : state.user.name;
  const charts = '<div class="dashboard-grid">' + panel('Doanh thu theo tháng','Giao dịch ghi nhận trong năm ' + year,chart(data.months,year),
    !statistics && !state.offline && !resident ? linkButton('Thống kê','stats',{style:'small subtle'}) : '') +
    panel('Cơ cấu nguồn thu','Tỷ trọng theo khoản phí',donut(data.categories)) + '</div>';
  const metrics = '<div class="metrics">' +
    (statistics ? metric('Đã nộp đủ',fmt(data.paidHouseholds),'Hộ gia đình','check','') + metric('Nộp một phần',fmt(data.partialHouseholds),'Hộ gia đình','households','cyan') :
      metric('Hộ gia đình',fmt(data.households),resident ? 'Căn hộ của bạn' : 'Căn hộ đã đăng ký','households','') +
      metric('Cư dân',fmt(data.residents),resident ? 'Thành viên căn hộ' : 'Hồ sơ cư trú','residents','cyan')) +
    metric('Tổng đã thu',money(data.received),'Biên lai đã ghi nhận','cash','green') +
    metric('Công nợ',money(data.debt),statistics ? fmt(data.unpaidHouseholds) + ' hộ chưa nộp' : 'Khoản bắt buộc còn thiếu','alarm','amber') +
    '</div>';
  if (statistics) {
    return pageHead('Thống kê','Theo dõi doanh thu và tình trạng nộp phí theo từng đợt.',linkButton('Xuất báo cáo','reports',{icon:'download'})) +
      '<div class="panel table-panel stat-filters">' + filterBar(filterPeriod() +
        select('year',Array.from({length:11},(_,i) => [currentYear+2-i,'Năm '+(currentYear+2-i)]),year,{label:'Năm thống kê'})) + '</div>' +
      metrics + charts + '<div class="dashboard-grid">' +
      panel('Doanh thu theo đợt','Tổng tiền thực thu theo biên lai',table(['Đợt thu','Đã thu'],
        data.periods.map(row => [esc(row.name),monetary(row.amount)]))) +
      panel('Doanh thu theo loại phí','Khoản bắt buộc và khoản tự nguyện',table(['Loại phí','Đã thu'],
        data.feeTypes.map(row => [badge(row.type),monetary(row.amount)]))) + '</div>';
  }
  const actions = state.offline ? '' : linkButton(resident ? 'Xem hóa đơn' : 'Mở thu phí','payments',{style:'hero-btn',icon:'payments'});
  const recent = data.recent.length ? '<ul class="clean event-list">' + data.recent.map(row =>
    '<li><span class="event-icon">' + icon(row.action === 'PAY' ? 'cash' : 'activity') + '</span><div class="event-text">' +
    esc(row.detail) + '<small>' + esc(row.actor) + '</small></div><time>' + date(row.created) + '</time></li>').join('') + '</ul>' :
    '<p class="empty">Chưa có hoạt động gần đây.</p>';
  return '<section class="hero"><div class="hero-copy"><h1>Xin chào, ' + esc(displayName) + '!</h1><p>' +
    (resident ? 'Theo dõi thông tin căn hộ và các khoản phí.' : 'Theo dõi cư dân, công nợ và các giao dịch của chung cư.') +
    '</p>' + actions + '</div>' + art + '</section>' + metrics + charts +
    panel(resident ? 'Thanh toán gần đây' : 'Hoạt động gần đây','',recent,
      isAdmin() ? linkButton('Xem nhật ký','activity',{style:'small subtle'}) : '');
}
function reportHtml() {
  return pageHead('Xuất báo cáo','Tải tệp Excel để tổng hợp và đối soát dữ liệu.') +
    '<div class="report-grid">' +
    panel('Biên lai theo đợt','Xuất toàn bộ giao dịch của đợt thu đã chọn.',
      '<form data-form="report-period">' + field('Đợt thu',select('period',optPeriod(),state.filters.period,{ ...required,empty:'Chọn đợt thu' })) +
      '<button class="btn primary" type="submit">' + icon('download') + 'Tải Excel</button><p class="form-error" role="alert" hidden></p></form>') +
    panel('Biên lai theo ngày','Chọn khoảng ngày ghi nhận giao dịch.',
      '<form data-form="report-date">' + field('Từ ngày',input('from','date','',required)) +
      field('Đến ngày',input('to','date','',required)) +
      '<button class="btn primary" type="submit">' + icon('download') + 'Tải Excel</button><p class="form-error" role="alert" hidden></p></form>') +
    panel('Công nợ theo đợt','Bao gồm khoản chưa nộp và khoản nộp một phần.',
      '<form data-form="report-debt">' + field('Đợt thu',select('period',optPeriod(),state.filters.period,{ ...required,empty:'Chọn đợt thu' })) +
      '<button class="btn primary" type="submit">' + icon('download') + 'Tải Excel</button><p class="form-error" role="alert" hidden></p></form>') +
    panel('Danh sách cư dân','Hồ sơ cư trú, căn hộ và thông tin liên hệ.',button('Tải Excel','export-residents',{ style:'primary',icon:'download' })) + '</div>';
}
export const financeViews = {
  dashboard:{ endpoint:'/api/dashboard',render:dashboard },
  fees:{ endpoint:fees,render:feesHtml },
  periods:{ endpoint:periods,render:periodHtml },
  utility:{ endpoint:utilities,render:utilityHtml },
  'utility-history':{ endpoint:utilities + '/history',render:data => utilityHtml(data,true) },
  payments:{ endpoint:'/api/payments/assignments',render:paymentsHtml },
  debt:{ endpoint:'/api/payments/unpaid',render:data => paymentsHtml(data,true) },
  receipts:{ endpoint:receipts,render:receiptHtml },
  stats:{ endpoint:'/api/statistics/overview',render:data => dashboard(data,true) },
  reports:{ render:reportHtml }
};
export const financeActions = {
  'create-fee': () => editFee(), 'edit-fee': (_,row) => editFee(row),
  'delete-fee': id => removeForm('Xóa khoản phí','Xóa khoản phí khỏi danh mục?',fees + '/' + id),
  'create-period': createPeriod,
  'toggle-period': (id,row) => {
    const open = row.status === 'OPEN';
    confirmAction(open ? 'Đóng đợt thu' : 'Mở lại đợt thu',open ?
      'Các khoản trong đợt sẽ tạm dừng ghi thu và cập nhật chỉ số.' : 'Cho phép ghi thu và cập nhật chỉ số cho đợt này?',
      () => api(periods + '/' + id + (open ? '/close' : '/reopen'),{method:'POST'}),open ? 'Đóng đợt' : 'Mở lại');
  },
  'create-utility': () => editUtility(), 'edit-utility': (_,row) => editUtility(row),
  'pay': (_,row) => pay(row),
  'view-payment': (_,row) => showDetail(row.fee_name,details([
    ['Căn hộ',row.apartment],['Đợt thu',row.period_name],['Loại phí',label(row.fee_type)],['Phương thức tính',label(row.method)],
    ['Đơn giá',money(row.price)],['Số lượng',fmt(row.quantity)],['Phải nộp',row.status === 'WAITING' ? 'Chờ chỉ số' : money(row.required)],
    ['Đã nộp',money(row.paid)],['Còn phải nộp',money(row.remaining)],['Trạng thái',label(row.status)]
  ]),isStaff() && row.period_status === 'OPEN' && ['PARTIAL','UNPAID'].includes(row.status) ?
    button('Ghi thu','pay',{id:row.id,style:'primary'}) : ''),
  'view-receipt': async id => showReceipt(await api(receipts + '/' + id)),
  'print-receipt': () => window.print()
};
export const reportForms = {
  'report-period': ({period}) => api('/api/reports/receipts/by-period/' + period),
  'report-debt': ({period}) => api('/api/reports/debt/by-period/' + period),
  'report-date': filters => api('/api/reports/receipts/by-date' + query(filters))
};

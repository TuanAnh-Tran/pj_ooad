import { state, esc, fmt, date, label, badge, isAdmin, isStaff, button, mini, primary, rowActions, select, input, field, optHouse,
  filterBar, filterSelect, paged, pageHead, details, showDetail, dialogForm, editForm, removeForm, confirmAction, api, query, toast } from './ui.js';

const households = '/api/residents/households';
const residents = '/api/residents/residents';
const vehicles = '/api/vehicles';
const users = '/api/users';
const hhStatuses = ['OCCUPIED','VACANT','REPAIR'];
const residence = ['PERMANENT','TEMPORARY','ABSENT','MOVED_OUT'];
const genders = ['MALE','FEMALE','OTHER'];
const relations = ['HEAD','SPOUSE','CHILD','PARENT','SIBLING','OTHER'];
const vehTypes = ['MOTORCYCLE','CAR'];
const roles = ['ADMIN','ACCOUNTANT','RESIDENT'];
const userStatuses = ['ACTIVE','PENDING','DISABLED'];
const strong = value => '<strong>' + esc(value || '—') + '</strong>';
const secondary = value => '<small>' + esc(value || '—') + '</small>';
const staffFilters = (key, values, title) => isAdmin() ? filterSelect(key,values,title) : '';
const txt = (title,key,row,options = {}) => field(title,input(key,options.type ?? 'text',row[key],{
  required:options.required, maxlength:options.max ?? 150, autocomplete:options.autocomplete, pattern:options.pattern
}), options.wide);
const num = (title,key,row,settings) => field(title,input(key,'number',row[key],{ required:true, ...settings }));
const sel = (title,key,options,row,settings) => field(title,select(key,options,row[key],settings));

function readHousehold(data) {
  return pageHead(isAdmin() ? 'Hộ gia đình' : 'Căn hộ của tôi', isAdmin() ?
    'Tra cứu căn hộ, chủ hộ và thành viên đang đăng ký.' : 'Thông tin và thành viên căn hộ đã liên kết với tài khoản.',
    isAdmin() ? primary('Thêm hộ gia đình','create-household') : '') +
    paged(data,['Căn hộ','Chủ hộ','Thành viên','Diện tích','Phương tiện','Trạng thái','Thao tác'],
      data.items.map(row => [strong(row.apartment) + secondary('Tầng ' + row.floor), strong(row.owner) + secondary(row.phone),
      fmt(row.members),fmt(row.area) + ' m²',fmt(row.motorcycles) + ' xe máy' + secondary(fmt(row.cars) + ' ô tô'),badge(row.status),
      rowActions(mini('Chi tiết','view-household',row.id),isAdmin() && mini('Sửa','edit-household',row.id))]),
      isAdmin() ? filterBar(filterSelect('status',hhStatuses,'Tất cả trạng thái'),'Tên chủ hộ, căn hộ…') : '',
      'Chưa có căn hộ được liên kết.');
}
function editHousehold(row = {}) {
  const endpoint = row.id ? households + '/' + row.id : households;
  const form = [
    txt('Mã căn hộ','apartment',row,{ required:true, max:35 }),num('Tầng','floor',row,{ min:-20,max:300 }),
    txt('Chủ hộ','owner',row),txt('Điện thoại','phone',row,{ type:'tel',max:30 }),
    num('Diện tích (m²)','area',row,{ min:0,max:100000,step:'any' }),sel('Trạng thái','status',hhStatuses,{status:'OCCUPIED',...row}),
    field('Ghi chú','<textarea name="note" maxlength="500">' + esc(row.note) + '</textarea>',true)
  ].join('');
  editForm(row.id ? 'Cập nhật hộ gia đình' : 'Thêm hộ gia đình',form,endpoint,row.id ? 'PUT' : 'POST');
}
async function viewHousehold(id) {
  const row = await api(households + '/' + id);
  const members = row.residents.map(member => '<li class="details-row"><div>' + strong(member.name) +
    secondary(label(member.relationship) + ' · ' + label(member.status)) + '</div>' +
    (isAdmin() && member.relationship !== 'HEAD' ? mini('Gỡ','unlink:' + row.id,member.id,'danger') : '') + '</li>').join('');
  const transport = row.vehicles.map(item => '<li class="details-row">' + strong(item.plate) +
    '<small>' + esc(label(item.type) + (item.brand ? ' · ' + item.brand : '')) + '</small></li>').join('');
  showDetail('Căn hộ ' + row.apartment, details([['Chủ hộ',row.owner],['Trạng thái',label(row.status)],['Tầng',row.floor],
    ['Diện tích',fmt(row.area) + ' m²'],['Điện thoại',row.phone],['Thành viên',row.members],['Ghi chú',row.note,true]]) +
    '<h3 class="detail-title">Thành viên</h3>' + (members ? '<ul class="clean detail-list">' + members + '</ul>' : '<p class="caption">Chưa có thành viên.</p>') +
    '<h3 class="detail-title">Phương tiện</h3>' + (transport ? '<ul class="clean detail-list">' + transport + '</ul>' : '<p class="caption">Chưa có phương tiện.</p>'),
    isAdmin() ? button('Xóa hộ','delete-household',{ id,style:'danger' }) + button('Gắn thành viên','attach-member',{ id,style:'primary' }) : '');
}
function residentHtml(data) {
  return pageHead(isAdmin() ? 'Cư dân' : 'Thành viên căn hộ', 'Thông tin nhân khẩu và tình trạng cư trú.',
    isAdmin() ? rowActions(button('Xuất Excel','export-residents',{ icon:'download' }),primary('Thêm cư dân','create-resident')) : '') +
    paged(data,['Họ và tên','Căn hộ','Giới tính','Quan hệ','Cư trú','Thao tác'],
      data.items.map(row => [strong(row.name) + (isAdmin() ? secondary(row.identity) : ''),esc(row.apartment || '—'),esc(label(row.gender)),
        esc(label(row.relationship)),badge(row.status),rowActions(mini('Chi tiết','view-resident',row.id),isAdmin() && mini('Sửa','edit-resident',row.id))]),
      filterBar(filterSelect('status',residence,'Tất cả tình trạng') + filterSelect('gender',genders,'Tất cả giới tính') +
        staffFilters('household',optHouse(),'Tất cả căn hộ'), isAdmin() ? 'Tên cư dân, CCCD, căn hộ…' : 'Tên thành viên…'));
}
function editResident(row = {}) {
  const form = [
    txt('Họ và tên','name',row,{ required:true }),txt('CCCD (12 số)','identity',row,{ required:true,max:12,pattern:'[0-9]{12}' }),
    sel('Giới tính','gender',genders,{gender:'OTHER',...row}),field('Ngày sinh',input('birth','date',row.birth)),
    txt('Điện thoại','phone',row,{ type:'tel',max:30 }),txt('Quê quán','hometown',row),
    txt('Nghề nghiệp','occupation',row),sel('Tình trạng cư trú','status',residence,{status:'PERMANENT',...row}),
    sel('Căn hộ','household',optHouse(),row,{ empty:'Chưa gắn căn hộ' }),
    sel('Quan hệ với chủ hộ','relationship',relations,{relationship:'OTHER',...row}) +
    '<p class="caption wide">Chọn vai trò Chủ hộ để thay thế chủ hộ hiện tại của căn hộ.</p>'
  ].join('');
  editForm(row.id ? 'Cập nhật cư dân' : 'Thêm cư dân',form,residents + (row.id ? '/' + row.id : ''),row.id ? 'PUT' : 'POST');
}
async function viewResident(id) {
  const row = await api(residents + '/' + id);
  showDetail(row.name, details([['Căn hộ',row.apartment],['Tình trạng',label(row.status)],['Giới tính',label(row.gender)],
    ['Ngày sinh',row.birth ? row.birth.split('-').reverse().join('/') : ''],['Điện thoại',row.phone],['Quan hệ',label(row.relationship)],
    ['Quê quán',row.hometown],['Nghề nghiệp',row.occupation],...(isAdmin() ? [['CCCD',row.identity],['Cập nhật',date(row.updated)]] : [])]),
  isAdmin() ? button('Xóa cư dân','delete-resident',{ id,style:'danger' }) +
    button('Nhật ký cư dân','resident-history',{ id }) + button('Chuyển / gắn hộ','move-resident',{ id,style:'primary' }) : '');
}
async function attachMember(id) {
  const form = dialogForm('Gắn thành viên vào hộ',
    field('Tìm cư dân',input('search','search','',{ placeholder:'Nhập tên hoặc CCCD' }),true) +
    field('Cư dân',select('resident',[],null,{empty:'Chọn cư dân',required:true}),true) +
    sel('Quan hệ với chủ hộ','relationship',relations,{relationship:'OTHER'}),
    ({resident,relationship}) => api(households + '/' + id + '/members/' + resident,{method:'POST',body:{relationship}}),
    'Gắn thành viên',() => toast('Đã gắn thành viên.'));
  let sequence = 0;
  async function refreshOptions() {
    const ownSequence = ++sequence;
    const list = await api(residents + query({ search:form.elements.search.value, size:50 }));
    if (ownSequence !== sequence || !form.isConnected) return;
    const items = list.items.filter(row => row.household !== Number(id));
    form.elements.resident.replaceChildren(new Option('Chọn cư dân',''),
      ...items.map(row => new Option(row.name + ' · ' + row.identity + (row.apartment ? ' · ' + row.apartment : ''), row.id)));
  }
  let timer;
  form.elements.search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => refreshOptions().catch(error => toast(error.message,true)),180);
  });
  await refreshOptions();
}
function vehicleHtml(data) {
  return pageHead('Phương tiện','Quản lý xe theo căn hộ và tra cứu biển số.',isStaff() ? primary('Thêm phương tiện','create-vehicle') : '') +
    paged(data,['Biển số','Loại xe','Căn hộ','Chủ xe','Hãng xe','Thao tác'],
      data.items.map(row => [strong(row.plate),badge(row.type),esc(row.apartment),esc(row.owner),esc(row.brand || '—'),
        rowActions(mini('Sửa','edit-vehicle',row.id),mini('Xóa','delete-vehicle',row.id,'danger'))]),
      filterBar(filterSelect('household',optHouse(),'Tất cả căn hộ') + filterSelect('type',vehTypes,'Tất cả loại xe'),'Biển số, chủ xe…'));
}
function editVehicle(row = {}) {
  editForm(row.id ? 'Cập nhật phương tiện' : 'Thêm phương tiện', [
    txt('Biển số','plate',row,{required:true,max:25}),sel('Loại xe','type',vehTypes,{type:'MOTORCYCLE',...row}),
    sel('Căn hộ','household',optHouse(),row,{empty:'Chọn căn hộ',required:true}),
    txt('Chủ xe','owner',row,{required:true}),txt('Hãng xe','brand',row)
  ].join(''),vehicles + (row.id ? '/' + row.id : ''),row.id ? 'PUT' : 'POST');
}
function userHtml(data) {
  return pageHead('Tài khoản','Cấp quyền, phê duyệt và liên kết tài khoản cư dân với căn hộ.',primary('Thêm tài khoản','create-user')) +
    paged(data,['Tên đăng nhập','Họ tên','Vai trò','Căn hộ','Trạng thái','Thao tác'],
      data.items.map(row => [strong(row.username),esc(row.name),badge(row.role),esc(row.apartment || '—'),badge(row.status),
        rowActions(row.status === 'PENDING' && mini('Duyệt','approve-user',row.id,'primary'),mini('Sửa','edit-user',row.id),
          state.user.id !== row.id && mini('Xóa','delete-user',row.id,'danger'))]),
      filterBar(filterSelect('role',roles,'Tất cả vai trò') + filterSelect('status',userStatuses,'Tất cả trạng thái'),'Tài khoản, họ tên…'));
}
function editUser(row = {}) {
  const form = editForm(row.id ? 'Cập nhật tài khoản' : 'Thêm tài khoản', [
    txt('Tên đăng nhập','username',row,{required:true,max:32,pattern:'[A-Za-z0-9_.\\-]{3,32}'}),txt('Họ tên','name',row,{required:true}),
    sel('Vai trò','role',roles,{ role:'RESIDENT',...row }),sel('Trạng thái','status',userStatuses,{ status:'ACTIVE',...row }),
    sel('Căn hộ liên kết','household',optHouse(),row,{empty:'Chưa liên kết'}),
    field(row.id ? 'Mật khẩu mới (tùy chọn)' : 'Mật khẩu',input('password','password','',{required:!row.id,minlength:state.demo ? 6 : 8,maxlength:128,autocomplete:'new-password'})),
    txt('Email','email',row,{type:'email'}),txt('Điện thoại','phone',row,{type:'tel',max:30}),
    txt('CCCD','identity',row,{max:12,pattern:'[0-9]{12}'})
  ].join(''),users + (row.id ? '/' + row.id : ''),row.id ? 'PUT' : 'POST');
  const update = () => { form.elements.household.disabled = form.elements.role.value !== 'RESIDENT'; };
  form.elements.role.addEventListener('change',update);
  update();
}

export const peopleViews = {
  households: { endpoint:households, render:readHousehold },
  residents: { endpoint:residents, render:residentHtml },
  vehicles: { endpoint:vehicles, render:vehicleHtml },
  users: { endpoint:users, render:userHtml },
  activity: { endpoint:'/api/residents/activity', render:data => pageHead('Nhật ký hoạt động','Tra cứu các thay đổi và người thực hiện.') +
    paged(data,['Thời gian','Người thực hiện','Thao tác','Đối tượng','Chi tiết'],data.items.map(row => [
      date(row.created),esc(row.actor),badge(row.action),esc(label(row.target) + ' #' + row.target_id),esc(row.detail)
    ]),filterBar(filterSelect('target',['HOUSEHOLD','RESIDENT','VEHICLE','FEE','PERIOD','RECEIPT','UTILITY'],'Tất cả đối tượng') +
      filterSelect('action',['CREATE','UPDATE','DELETE','LINK','UNLINK','PAY'],'Tất cả thao tác') +
      (state.filters.targetId ? input('targetId','hidden',state.filters.targetId) : ''),'Người thực hiện, nội dung…')) }
};
export const peopleActions = {
  'create-household': () => editHousehold(), 'edit-household': (_,row) => editHousehold(row),
  'view-household': viewHousehold, 'attach-member': attachMember,
  'delete-household': id => removeForm('Xóa hộ gia đình','Bạn có chắc muốn xóa căn hộ này?',households + '/' + id),
  'create-resident': () => editResident(), 'edit-resident': (_,row) => editResident(row),
  'view-resident': viewResident, 'delete-resident': id => removeForm('Xóa cư dân','Bạn có chắc muốn xóa hồ sơ cư dân này?',residents + '/' + id),
  'move-resident': async id => {
    const row = await api(residents + '/' + id);
    dialogForm('Chuyển / gắn hộ cho ' + row.name,
      sel('Căn hộ mới','household',optHouse(),row,{empty:'Gỡ khỏi hộ hiện tại'}) + sel('Quan hệ với chủ hộ','relationship',relations,row),
      ({household,relationship}) => {
        if (household) return api(households + '/' + household + '/members/' + id,{method:'POST',body:{relationship}});
        if (row.household) return api(households + '/' + row.household + '/members/' + id,{method:'DELETE'});
        return Promise.resolve();
      },'Lưu thành viên',() => toast('Đã cập nhật thành viên.'));
  },
  'resident-history': id => { location.hash = 'activity?target=RESIDENT&targetId=' + id; },
  'export-residents': () => api('/api/reports/residents' + query(state.filters)),
  'create-vehicle': () => editVehicle(), 'edit-vehicle': (_,row) => editVehicle(row),
  'delete-vehicle': id => removeForm('Xóa phương tiện','Xóa phương tiện khỏi danh sách đăng ký?',vehicles + '/' + id),
  'create-user': () => editUser(), 'edit-user': (_,row) => editUser(row),
  'approve-user': id => confirmAction('Duyệt tài khoản','Cho phép tài khoản này đăng nhập vào BlueMoon?',() => api(users + '/' + id + '/approve',{method:'PUT'}),'Duyệt'),
  'delete-user': id => removeForm('Xóa tài khoản','Xóa quyền đăng nhập của tài khoản này?',users + '/' + id)
};

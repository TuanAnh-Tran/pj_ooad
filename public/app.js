import { icon } from './icons.js';
import { state, esc, date, badge, label, initials, brand, art, button, iconButton, input, field, details, pageHead, panel, api, query,
  clearError, showError, closeDialog, confirmAction, toast } from './ui.js';
import { peopleViews, peopleActions } from './people.js';
import { financeViews, financeActions, reportForms } from './finance.js';
import { demoDashboard } from './offline.js';

const root = document.querySelector('#root');
const appDate = new Intl.DateTimeFormat('vi-VN',{dateStyle:'full',timeZone:'Asia/Ho_Chi_Minh'});
const admin = ['ADMIN'];
const staff = ['ADMIN','ACCOUNTANT'];
const resident = ['ADMIN','RESIDENT'];
const everyone = [...staff,'RESIDENT'];
let renderVersion = 0;
let registerMode = false;
let online = true;

const groups = [
  { menu:'Không gian làm việc', links:[['dashboard','Tổng quan',everyone]] },
  { menu:'Cộng đồng', links:[['households','Hộ gia đình',resident],['residents','Cư dân',resident],['vehicles','Phương tiện',staff],
    ['activity','Nhật ký',admin]] },
  { menu:'Tài chính', links:[['fees','Khoản phí',staff],['periods','Đợt thu',staff],['utility','Điện nước',staff],
    ['payments','Thu phí',everyone],['receipts','Biên lai',everyone],['stats','Thống kê',staff],['reports','Xuất báo cáo',staff]] },
  { menu:'Hệ thống', links:[['users','Tài khoản',admin],['profile','Hồ sơ cá nhân',everyone]] }
];
const additional = [['debt','Công nợ',staff],['utility-history','Lịch sử chỉ số',staff],['notifications','Thông báo',everyone]];
const destinations = Object.fromEntries([...groups.flatMap(group => group.links),...additional].map(([id,title,roles]) => [id,{title,roles}]));
const viewTitle = id => state.user?.role === 'RESIDENT' ?
  ({households:'Căn hộ của tôi',residents:'Thành viên',payments:'Hóa đơn'}[id] || destinations[id]?.title) : destinations[id]?.title;

function profileView(user) {
  const room = state.lookups.households?.find(row => row.id === user.household);
  const error = '<p class="form-error" role="alert" hidden></p>';
  return pageHead('Hồ sơ cá nhân','Cập nhật thông tin liên hệ và mật khẩu của tài khoản.') +
    '<div class="profile-grid">' + panel('Thông tin tài khoản','',details([['Tên đăng nhập',user.username],['Vai trò',label(user.role)],
      ['Căn hộ',room?.apartment],['Trạng thái',label(user.status)]]) + '<form data-form="profile"><div class="form-grid">' +
      field('Họ tên',input('name','text',user.name,{required:true,maxlength:150})) +
      field('Email',input('email','email',user.email,{maxlength:150})) +
      field('Điện thoại',input('phone','tel',user.phone,{maxlength:30})) +
      field('CCCD',input('identity','text',user.identity,{maxlength:12,pattern:'[0-9]{12}'})) +
      '</div>' + error + '<button class="btn primary" type="submit">Lưu hồ sơ</button></form>') +
    panel('Đổi mật khẩu','Nhập mật khẩu hiện tại để xác nhận thay đổi.',
      '<form data-form="password"><div class="form-grid">' + field('Mật khẩu hiện tại',input('current','password','',{required:true,autocomplete:'current-password',maxlength:128}),true) +
      field('Mật khẩu mới',input('password','password','',{required:true,autocomplete:'new-password',minlength:state.demo?6:8,maxlength:128}),true) +
      field('Xác nhận mật khẩu',input('confirmation','password','',{required:true,autocomplete:'new-password',maxLength:128}),true) +
      '</div>' + error + '<button class="btn primary" type="submit">Đổi mật khẩu</button></form>') + '</div>';
}
function notificationsView(data) {
  const unread = data.items.filter(row => !row.is_read).length;
  const list = data.items.map(row => '<li class="' + (!row.is_read ? 'unread' : '') +
    '"><div class="inline"><h3>' + esc(row.title) + '</h3>' + (!row.is_read ? '<span class="notification-status">' + badge('Mới') + '</span>' : '') +
    '</div><p>' + esc(row.content) + '</p><small>' + date(row.created) + '</small></li>').join('');
  return pageHead('Thông báo','Các đợt thu và giao dịch liên quan đến tài khoản.',
    button('Đánh dấu đã đọc','read-notifications',{ icon:'check',disabled:!unread && !state.unread })) +
    '<section class="panel table-panel">' + (list ? '<ul class="clean notifications-list">' + list + '</ul>' : '<p class="empty">Chưa có thông báo.</p>') +
    '<div class="paging"><span>' + data.total + ' thông báo</span><div class="inline">' +
    button('Trước','page',{id:data.page-1,disabled:data.page===0,style:'small'}) +
    button('Sau','page',{id:data.page+1,disabled:data.page+1>=data.totalPages,style:'small'}) + '</div></div></section>';
}
const views = { ...peopleViews, ...financeViews,
  profile:{ endpoint:'/api/profile',render:profileView }, notifications:{endpoint:'/api/notifications',render:notificationsView} };

function shell() {
  const link = id => '<a class="nav-link' + (id === state.view ? ' active' : '') + '" href="#' + id + '"' +
    (id === state.view ? ' aria-current="page"' : '') + '>' + icon(id) + esc(viewTitle(id)) + '</a>';
  const nav = groups.map(group => {
    const links = group.links.filter(([id,,roles]) => state.offline ? id === 'dashboard' : roles.includes(state.user.role));
    return links.length ? '<div class="nav-group"><div class="nav-label">' + esc(group.menu) + '</div>' +
      links.map(([id]) => link(id)).join('') + '</div>' : '';
  }).join('');
  const count = state.unread ? '<span class="notice-count">' + Math.min(99,state.unread) + '</span>' : '';
  return '<div class="shell"><aside class="sidebar" id="sidebar"><a href="#dashboard" aria-label="BlueMoon">' + brand +
    '</a><nav aria-label="Điều hướng chính">' + nav + '</nav><footer class="rail-footer"><div class="user-chip">' +
    '<span class="avatar">' + initials(state.user.name) + '</span><div><strong>' + esc(state.user.name) + '</strong><small>' +
    esc(state.offline ? 'Bản xem thử' : label(state.user.role)) + '</small></div></div>' +
    iconButton(state.offline ? 'Kết nối lại' : 'Đăng xuất',state.offline ? 'retry' : 'logout',state.offline ? 'activity' : 'logout') +
    '</footer></aside><div><header class="topbar"><div class="crumb">' +
    '<button type="button" class="btn subtle icon-only mobile-menu" aria-label="Mở điều hướng" aria-controls="sidebar" aria-expanded="false" data-action="mobile-menu">' + icon('menu') + '</button>' +
    '<span class="system-name">BlueMoon</span><span class="crumb-divider">' + icon('expand') + '</span><strong>' + esc(viewTitle(state.view)) +
    '</strong></div><div class="top-actions"><span class="top-date">' + esc(appDate.format(new Date())) + '</span>' +
    '<span class="connection' + (state.offline ? ' off' : '') + '">' + (state.offline ? 'Ngoại tuyến' : 'Đang kết nối') + '</span>' +
    (state.offline ? '' : '<a class="btn icon-only subtle notification-button" title="Thông báo" aria-label="Thông báo" href="#notifications">' +
      icon('notifications') + count + '</a><a class="avatar" href="#profile" title="Hồ sơ cá nhân" aria-label="Hồ sơ cá nhân">' +
      initials(state.user.name) + '</a>') + '</div></header><main id="content" class="content"></main></div></div>';
}
function authHtml(message = '') {
  return '<div class="auth-shell"><aside class="auth-visual">' + brand + art +
    '<div class="auth-signature"><strong>Cyberspace Portal &amp; SmartFee</strong><span>Cổng quản lý chung cư BlueMoon</span></div></aside>' +
    '<main class="auth-main"><section class="auth-card">' + brand + '<h1>' + (registerMode ? 'Đăng ký tài khoản' : 'Đăng nhập BlueMoon') + '</h1>' +
    '<p class="caption">' + (registerMode ? 'Tài khoản cư dân cần được ban quản lý phê duyệt.' : 'Truy cập hệ thống quản lý chung cư.') + '</p>' +
    '<form data-form="' + (registerMode ? 'register' : 'login') + '">' +
    field('Tên đăng nhập',input('username','text','',{required:true,autocomplete:'username',maxlength:32,placeholder:'Nhập tên đăng nhập'})) +
    (registerMode ? field('Họ tên',input('name','text','',{required:true,autocomplete:'name',maxlength:150})) +
      field('Email',input('email','email','',{autocomplete:'email',maxlength:150})) : '') +
    field('Mật khẩu',input('password','password','',{required:true,maxlength:128,minlength:registerMode ? (state.demo ? 6 : 8) : null,
      autocomplete:registerMode ? 'new-password' : 'current-password',placeholder:'Nhập mật khẩu'})) +
    '<p class="form-error" role="alert"' + (message ? '' : ' hidden') + '>' + esc(message) + '</p>' +
    '<button type="submit" class="btn primary">' + (registerMode ? 'Gửi yêu cầu đăng ký' : 'Đăng nhập') + '</button></form>' +
    '<div class="auth-switch">' + (registerMode ? 'Đã có tài khoản?' : 'Chưa có tài khoản?') +
    ' <button type="button" class="text-btn" data-action="auth-toggle">' + (registerMode ? 'Quay lại đăng nhập' : 'Đăng ký cư dân') + '</button></div>' +
    (state.demo && !registerMode && online ? '<div class="demo-box"><h3>Tài khoản dùng thử</h3><div class="inline">' +
    button('Quản trị viên','quick-login',{id:'admin',style:'small'}) +
    button('Kế toán','quick-login',{id:'accountant',style:'small'}) +
    button('Cư dân','quick-login',{id:'resident1',style:'small'}) + '</div></div>' : '') +
    (!online ? '<div class="inline demo-box">' + button('Xem dữ liệu mẫu','offline') + button('Thử lại','retry') + '</div>' : '') +
    '</section></main></div>';
}
function auth(message) {
  closeDialog();
  state.offline = false;
  state.user = null;
  state.lookups = {};
  state.unread = 0;
  root.innerHTML = authHtml(message);
}
function offline() {
  closeDialog();
  online = false;
  state.offline = true;
  state.user = { role:'ADMIN',name:'BlueMoon ngoại tuyến' };
  state.lookups = {};
  state.filters = {};
  state.view = 'dashboard';
  state.unread = 0;
  root.innerHTML = shell();
  document.querySelector('#content').innerHTML = '<div class="offline-banner">Máy chủ chưa kết nối. Đây là dữ liệu minh họa chỉ đọc.</div>' +
    financeViews.dashboard.render(demoDashboard());
}
function locationState() {
  const [slug, search] = location.hash.slice(1).split('?');
  const allowed = Object.hasOwn(destinations,slug) && destinations[slug].roles.includes(state.user.role);
  state.view = allowed ? slug : 'dashboard';
  state.filters = allowed ? Object.fromEntries(new URLSearchParams(search)) : {};
}
async function render({ reset = false, updateLookups = false } = {}) {
  const version = ++renderVersion;
  if (!state.user) return;
  if (state.offline) return offline();
  if (reset) {
    locationState();
    root.innerHTML = shell();
    window.scrollTo(0,0);
  }
  const content = document.querySelector('#content');
  if (!content) return;
  const view = views[state.view];
  content.setAttribute('aria-busy','true');
  if (reset) content.innerHTML = '<p class="loading">Đang tải dữ liệu…</p>';
  try {
    const loadLookups = updateLookups || !state.lookups.households;
    const [lookups, data] = await Promise.all([
      loadLookups ? api('/api/lookups') : state.lookups,
      view.endpoint ? api(view.endpoint + query(state.filters)) : null
    ]);
    if (version !== renderVersion) return;
    state.lookups = lookups;
    const html = view.render(data);
    state.result = data;
    content.innerHTML = html;
    if (data?.unread !== undefined && data.unread !== state.unread) refreshBadge(data.unread);
  } catch (error) {
    if (version !== renderVersion) return;
    if (error.offline) return offline();
    if (error.status === 401) return auth('Phiên đăng nhập đã hết hạn.');
    content.innerHTML = '<p role="alert" class="error-text">' + esc(error.message) + '</p><div class="retry-row">' +
      button('Đặt lại bộ lọc','clear-filters') + '</div>';
  } finally {
    if (version === renderVersion) content.removeAttribute('aria-busy');
  }
}
function refreshBadge(unread) {
  state.unread = unread;
  const notice = root.querySelector('.notification-button');
  notice?.querySelector('.notice-count')?.remove();
  if (unread) notice?.insertAdjacentHTML('beforeend','<span class="notice-count">' + Math.min(99,unread) + '</span>');
}
async function boot() {
  try {
    const health = await api('/api/health');
    online = true;
    state.demo = health.demo;
    state.offline = false;
    state.lookups = {};
    state.user = await api('/api/auth/me');
    await render({reset:true});
  } catch (error) {
    if (error.offline) online = false;
    auth(error.status === 401 ? '' : error.message);
  }
}
async function login(body) {
  state.user = await api('/api/auth/login',{method:'POST',body});
  state.lookups = {};
  state.offline = false;
  if (location.hash !== '#dashboard') history.replaceState(null,'','#dashboard');
  await render({reset:true});
}
const demoPasswords = { admin:'admin123',accountant:'accountant123',resident1:'user123' };
const actions = { ...peopleActions, ...financeActions,
  'auth-toggle': () => { registerMode = !registerMode; auth(); },
  'quick-login': id => login({username:id,password:demoPasswords[id]}),
  offline, retry: boot,
  logout: async () => {
    await api('/api/auth/logout',{method:'POST'});
    ++renderVersion;
    history.replaceState(null,'',location.pathname);
    registerMode = false;
    auth();
  },
  'mobile-menu': (_,row,element) => {
    const expanded = root.querySelector('.sidebar').classList.toggle('open');
    element.setAttribute('aria-expanded',String(expanded));
  },
  page: id => { state.filters.page = Number(id); return render(); },
  'clear-filters': () => {
    state.filters = {};
    history.replaceState(null,'','#' + state.view);
    return render();
  },
  'dialog-close': closeDialog,
  'read-notifications': async () => {
    await api('/api/notifications/mark-read',{method:'PUT'});
    refreshBadge(0);
    await render();
  }
};
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target) {
    if (event.target.closest('a.nav-link') || !event.target.closest('.sidebar')) {
      root.querySelector('.sidebar')?.classList.remove('open');
      root.querySelector('.mobile-menu')?.setAttribute('aria-expanded','false');
    }
    return;
  }
  const { action,id } = target.dataset;
  if (action.startsWith('unlink:')) {
    const household = action.split(':')[1];
    return confirmAction('Gỡ thành viên','Gỡ liên kết cư dân với căn hộ này?',
      () => api('/api/residents/households/' + household + '/members/' + id,{method:'DELETE'}),'Gỡ');
  }
  if (!Object.hasOwn(actions,action)) return;
  const row = state.result?.items?.find(item => String(item.id) === id);
  try {
    await actions[action](id,row,target);
  } catch (error) {
    if (error.offline && state.user) offline();
    else toast(error.message,true);
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !root.querySelector('.sidebar.open')) return;
  root.querySelector('.sidebar.open').classList.remove('open');
  const menu = root.querySelector('.mobile-menu');
  menu.setAttribute('aria-expanded','false');
  menu.focus();
});
document.addEventListener('submit', async event => {
  const form = event.target;
  const mode = form.dataset.form;
  if (!mode || mode === 'dialog') return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (mode === 'filters') {
    state.filters = Object.fromEntries(Object.entries(data).filter(([,value]) => value));
    history.replaceState(null,'','#' + state.view + query(state.filters));
    return render();
  }
  const submit = form.querySelector('[type=submit]');
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  clearError(form);
  try {
    if (mode === 'login') await login(data);
    if (mode === 'register') {
      await api('/api/auth/register',{method:'POST',body:data});
      registerMode = false;
      auth();
      toast('Đã gửi yêu cầu. Ban quản lý sẽ phê duyệt tài khoản.');
    }
    if (mode === 'profile') {
      state.user = await api('/api/profile',{method:'PUT',body:data});
      await render({reset:true});
      toast('Đã lưu hồ sơ.');
    }
    if (mode === 'password') {
      if (data.password !== data.confirmation) throw Object.assign(new Error('Hai mật khẩu mới không khớp.'),{field:'confirmation'});
      await api('/api/profile/password',{method:'PUT',body:data});
      form.reset();
      toast('Đã đổi mật khẩu.');
    }
    if (Object.hasOwn(reportForms,mode)) await reportForms[mode](data);
  } catch (error) {
    if (error.offline) {
      if (state.user) offline();
      else { online = false; auth(error.message); }
    } else showError(form,error);
  } finally {
    if (submit) submit.disabled = false;
  }
});
window.addEventListener('hashchange',() => { closeDialog(); render({reset:true}); });
document.addEventListener('records-changed',() => render({updateLookups:true}));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();

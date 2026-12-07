import { icon } from './icons.js';

export const state = { user: null, offline: false, demo: false, view: 'dashboard', filters: {}, lookups: {}, result: null, unread: 0 };
const dialog = document.querySelector('#dialog');
const numberFormat = new Intl.NumberFormat('vi-VN');
const dateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

export const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[ch]));
export const fmt = value => numberFormat.format(value ?? 0);
export const money = value => fmt(value) + ' ₫';
export const date = (value) => {
  if (!value) return '—';
  const d = new Date(value.includes(' ') ? value.replace(' ','T') + 'Z' : value);
  return isNaN(d) ? '—' : dateFormat.format(d);
};
export const isAdmin = () => state.user?.role === 'ADMIN' && !state.offline;
export const isStaff = () => ['ADMIN','ACCOUNTANT'].includes(state.user?.role) && !state.offline;
export const labels = {
  ADMIN:'Quản trị viên', ACCOUNTANT:'Kế toán', RESIDENT:'Cư dân',
  MANDATORY:'Bắt buộc', VOLUNTARY:'Tự nguyện',
  FIXED:'Cố định', PER_PERSON:'Theo số người', PER_M2:'Theo diện tích', PER_MOTORCYCLE:'Theo xe máy', PER_CAR:'Theo ô tô', CONSUMPTION:'Theo tiêu thụ',
  ELECTRIC:'Điện', WATER:'Nước', MOTORCYCLE:'Xe máy', CAR:'Ô tô',
  OCCUPIED:'Đang ở', VACANT:'Đang trống', REPAIR:'Bảo trì',
  MALE:'Nam', FEMALE:'Nữ', OTHER:'Khác', PERMANENT:'Thường trú', TEMPORARY:'Tạm trú', ABSENT:'Tạm vắng', MOVED_OUT:'Đã chuyển đi',
  HEAD:'Chủ hộ', SPOUSE:'Vợ / chồng', CHILD:'Con', PARENT:'Cha / mẹ', SIBLING:'Anh / chị / em',
  ACTIVE:'Hoạt động', DISABLED:'Đã khóa', PENDING:'Chờ duyệt',
  OPEN:'Đang mở', CLOSED:'Đã đóng', PAID:'Đã nộp đủ', UNPAID:'Chưa nộp', PARTIAL:'Nộp một phần', CARRIED:'Đã chuyển kỳ', WAITING:'Chờ chỉ số',
  CASH:'Tiền mặt', TRANSFER:'Chuyển khoản', CREATE:'Thêm mới', UPDATE:'Cập nhật', DELETE:'Xóa', LINK:'Gắn thành viên',
  UNLINK:'Gỡ thành viên', PAY:'Thanh toán', HOUSEHOLD:'Hộ gia đình', VEHICLE:'Phương tiện', FEE:'Khoản phí', PERIOD:'Đợt thu',
  UTILITY:'Điện nước', RECEIPT:'Biên lai'
};
const colors = { OCCUPIED:'green', VACANT:'gray', REPAIR:'amber', ACTIVE:'green', DISABLED:'gray', PENDING:'amber',
  PERMANENT:'green', TEMPORARY:'cyan', ABSENT:'amber', MOVED_OUT:'gray', PAID:'green', UNPAID:'pink', CARRIED:'gray', PARTIAL:'amber',
  WAITING:'cyan', OPEN:'green', CLOSED:'gray', MANDATORY:'cyan', VOLUNTARY:'gray', ELECTRIC:'amber', WATER:'cyan' };
export const label = key => labels[key] || key || '—';
export const badge = key => '<span class="badge ' + (colors[key] ?? '') + '">' + esc(label(key)) + '</span>';
export const initials = name => esc(name.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase());
export const brand = '<div class="brand"><i class="brand-mark" aria-hidden="true"></i><div><strong>BlueMoon</strong><small>Quản lý chung cư</small></div></div>';
export const art = '<div class="hero-art" aria-hidden="true"><i class="orbit second"></i><i class="moon"></i><i class="orbit"></i><i class="star one">✦</i><i class="star two">✧</i><i class="star three">✦</i></div>';
export const button = (title, action, options = {}) => '<button class="btn ' + (options.style ?? '') + '" type="button" data-action="' +
  esc(action) + '"' + (options.id == null ? '' : ' data-id="' + esc(options.id) + '"') +
  (options.disabled ? ' disabled' : '') + '>' + (options.icon ? icon(options.icon) : '') + esc(title) + '</button>';
export const linkButton = (title, view, options = {}) => '<a class="btn ' + (options.style ?? '') + '" href="#' + esc(view) + '">' +
  (options.icon ? icon(options.icon) : '') + esc(title) + '</a>';
export const iconButton = (title, action, glyph) => '<button class="btn subtle icon-only" aria-label="' + esc(title) + '" title="' +
  esc(title) + '" type="button" data-action="' + esc(action) + '">' + icon(glyph) + '</button>';
export const rowActions = (...buttons) => '<div class="row-actions">' + buttons.filter(Boolean).join('') + '</div>';
export const primary = (text, action) => button(text, action, { style:'primary', icon:'add' });
export const mini = (text, action, id, style = '') => button(text, action, { style:'small ' + style, id });

export function select(name, options, value, settings = {}) {
  return '<select name="' + esc(name) + '"' + (settings.label ? ' aria-label="' + esc(settings.label) + '"' : '') +
    (settings.required ? ' required' : '') + '>' +
    (settings.empty == null ? '' : '<option value="">' + esc(settings.empty) + '</option>') +
    options.map(item => {
      const [key, title] = Array.isArray(item) ? item : [item, label(item)];
      return '<option value="' + esc(key) + '"' + (String(key) === String(value ?? '') ? ' selected' : '') + '>' + esc(title) + '</option>';
    }).join('') + '</select>';
}
export const optHouse = () => (state.lookups.households ?? []).map(row => [row.id, row.apartment + (row.owner ? ' · ' + row.owner : '')]);
export const optPeriod = (open = false) => (state.lookups.periods ?? []).filter(row => !open || row.status === 'OPEN').map(row => [row.id,row.name]);
export function input(name, type = 'text', value = '', settings = {}) {
  const attributes = Object.entries(settings).filter(([,v]) => v !== false && v != null)
    .map(([key,v]) => ' ' + key + (v === true ? '' : '="' + esc(v) + '"')).join('');
  return '<input name="' + esc(name) + '" type="' + esc(type) + '" value="' + esc(value) + '"' + attributes + '>';
}
export const field = (title, control, wide = false) => '<label class="field' + (wide ? ' wide' : '') + '"><span>' + esc(title) + '</span>' + control + '</label>';
export const details = entries => '<dl class="detail-grid">' + entries.map(([key,val,wide]) =>
  '<div' + (wide ? ' class="wide"' : '') + '><dt>' + esc(key) + '</dt><dd>' + esc(val || val === 0 ? val : '—') + '</dd></div>').join('') + '</dl>';
export const table = (titles, rows, empty = 'Không có dữ liệu phù hợp.') => '<div class="table-wrap"><table><thead><tr>' +
  titles.map(title => '<th scope="col">' + esc(title) + '</th>').join('') + '</tr></thead><tbody>' +
  (rows.length ? rows.map(cells => '<tr>' + cells.map(cell => '<td>' + (cell ?? '—') + '</td>').join('') + '</tr>').join('') :
    '<tr><td class="empty" colspan="' + titles.length + '">' + esc(empty) + '</td></tr>') + '</tbody></table></div>';
export const pageHead = (title, caption, actions = '') => '<header class="page-head"><div><h1>' + esc(title) +
  '</h1><p>' + esc(caption) + '</p></div>' + actions + '</header>';
export const panel = (title, caption, inner, extra = '') => '<section class="panel"><header class="panel-head"><div><h2>' +
  esc(title) + '</h2>' + (caption ? '<p class="caption">' + esc(caption) + '</p>' : '') + '</div>' + extra + '</header>' + inner + '</section>';

export function query(filters) {
  const p = new URLSearchParams();
  for (const [key,val] of Object.entries(filters)) if (val !== '' && val != null) p.set(key,val);
  const encoded = p.toString();
  return encoded ? '?' + encoded : '';
}
export function filterBar(controls, placeholder) {
  return '<form class="filters" data-form="filters">' +
    (placeholder ? input('search','search',state.filters.search,{ class:'search', placeholder, 'aria-label': 'Tìm kiếm' }) : '') +
    controls + '<button class="btn" type="submit">' + icon('filter') + 'Lọc</button>' +
    (Object.keys(state.filters).some(key => key !== 'page' && state.filters[key]) ? button('Bỏ lọc','clear-filters',{ style:'subtle' }) : '') + '</form>';
}
export const filterSelect = (key, items, title) => select(key, items, state.filters[key], { empty:title, label:title });
export const filterDate = (key, title) => field(title, input(key,'date',state.filters[key],{ 'aria-label':title }));
export function paged(data, headers, rows, filters = '', empty) {
  const start = data.total ? data.page * data.size + 1 : 0;
  const last = Math.min(data.total, (data.page + 1) * data.size);
  return '<section class="panel table-panel">' + filters + table(headers, rows, empty) + '<footer class="paging"><span>' +
    fmt(start) + '–' + fmt(last) + ' / ' + fmt(data.total) + ' kết quả</span><div class="inline">' +
    button('Trước','page',{ id:data.page - 1, icon:'prev', style:'small subtle', disabled:data.page <= 0 }) +
    button('Sau','page',{ id:data.page + 1, icon:'next', style:'small subtle', disabled:data.page + 1 >= data.totalPages }) +
    '</div></footer></section>';
}

export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, { method, ...(body === undefined ? {} : {
      headers: { 'Content-Type':'application/json' }, body:JSON.stringify(body)
    }) });
  } catch {
    throw Object.assign(new Error('Không kết nối được máy chủ BlueMoon.'), { offline:true });
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || 'Không thể thực hiện yêu cầu.'), { status:response.status, field:data.field });
  }
  if (response.headers.has('Content-Disposition')) {
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = response.headers.get('Content-Disposition').split('"')[1] || 'bluemoon.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  return response.json();
}

export function toast(message, error = false) {
  const element = document.createElement('div');
  element.className = 'toast' + (error ? ' error' : '');
  element.textContent = message;
  document.querySelector('#toasts').append(element);
  setTimeout(() => element.remove(), 4500);
}

function dialogContent(title, content, footer, form = false) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = '<div class="dialog-head"><h2 id="dialog-title">' + esc(title) + '</h2>' + iconButton('Đóng','dialog-close','close') +
    '</div>' + (form ? '<form data-form="dialog">' : '') +
    '<div class="dialog-body">' + content + '</div><div class="dialog-foot">' + footer + '</div>' + (form ? '</form>' : '');
  dialog.setAttribute('aria-labelledby','dialog-title');
  dialog.showModal();
}
export function showDetail(title, html, actions = '') {
  dialogContent(title, html, actions + button('Đóng','dialog-close'));
}
export function dialogForm(title, html, submit, action = 'Lưu thay đổi', after) {
  dialogContent(title, '<div class="form-grid">' + html + '</div><p class="form-error" role="alert" hidden></p>',
    button('Hủy','dialog-close') + '<button class="btn primary" type="submit">' + esc(action) + '</button>', true);
  const form = dialog.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submitButton = form.querySelector('[type=submit]');
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    clearError(form);
    try {
      const result = await submit(Object.fromEntries(new FormData(form)), form);
      dialog.close();
      await after?.(result);
      document.dispatchEvent(new CustomEvent('records-changed'));
    } catch (error) {
      showError(form, error);
    } finally {
      submitButton.disabled = false;
    }
  });
  return form;
}
export const confirmAction = (title, message, submit, action = 'Xác nhận') =>
  dialogForm(title,'<p class="wide">' + esc(message) + '</p>',submit,action,() => toast('Đã cập nhật.'));
export function clearError(form) {
  form.querySelectorAll('[aria-invalid]').forEach(element => element.removeAttribute('aria-invalid'));
  const message = form.querySelector('.form-error');
  if (message) message.hidden = true;
}
export function showError(form, error) {
  const message = form.querySelector('.form-error');
  if (message) {
    message.textContent = error.message;
    message.hidden = false;
  } else {
    toast(error.message,true);
  }
  const target = form.elements.namedItem(error.field || '');
  target?.setAttribute?.('aria-invalid','true');
  target?.focus?.();
}
export function editForm(title, html, path, method) {
  return dialogForm(title, html, body => api(path,{ method, body }), 'Lưu thay đổi', () => toast('Đã lưu thay đổi.'));
}
export function removeForm(title, message, path) {
  confirmAction(title,message,() => api(path,{ method:'DELETE' }),'Xóa');
}
export function closeDialog() {
  if (dialog.open) dialog.close();
}

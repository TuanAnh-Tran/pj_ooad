import { fetchPassengerApi, openPassengerAccount } from './accounts.js';
import { state } from './state.js';
import { restoreActiveTrip } from './trips.js';
import { escapeHtml } from './ui.js';

export function initHistory() {
    document.getElementById('btnOpenHistory').addEventListener('click', openHistoryModal);
    document.getElementById('btnCloseHistory').addEventListener('click', () => {
        document.getElementById('historyModal').style.display = 'none';
    });
}

function openHistoryModal() {
    if (!state.passenger) {
        openPassengerAccount();
        return;
    }
    const modal = document.getElementById('historyModal');
    modal.style.display = 'flex';
    const container = document.getElementById('historyListContainer');
    container.innerHTML = '<p class="text-muted text-center">Đang tải dữ liệu...</p>';

    fetchPassengerApi('/api/history')
        .then(res => res.json())
        .then(trips => {
            if (trips.length === 0) {
                container.innerHTML = '<p class="text-muted text-center">Bạn chưa có chuyến đi nào.</p>';
                return;
            }

            container.innerHTML = '';
            trips.forEach(t => {
                const item = document.createElement('div');
                item.className = 'history-item';
                const statusMap = {
                    completed: { cls: 'completed', label: 'Hoàn thành', active: false, btnText: '' },
                    cancelled: { cls: 'cancelled', label: 'Đã hủy', active: false, btnText: '' },
                    matching: { cls: 'active-trip', label: 'Đang tìm xe', active: true, btnText: '🔍 Quay lại màn hình tìm xe' },
                    arriving: { cls: 'active-trip', label: 'Đang đón khách', active: true, btnText: '🚗 Theo dõi chuyến đang chạy' },
                    arrived: { cls: 'active-trip', label: 'Đã tới điểm đón', active: true, btnText: '🚗 Theo dõi chuyến đang chạy' },
                    ongoing: { cls: 'active-trip', label: 'Đang trên đường', active: true, btnText: '🚗 Theo dõi chuyến đang chạy' },
                    accepted: { cls: 'active-trip', label: 'Đang thực hiện', active: true, btnText: '🚗 Theo dõi chuyến đang chạy' }
                };
                const statusInfo = statusMap[t.status] || { cls: 'active-trip', label: 'Đang thực hiện', active: true, btnText: '🚗 Theo dõi chuyến đang chạy' };
                const driverLabel = t.status === 'matching'
                    ? 'Đang tìm tài xế phù hợp...'
                    : (t.driver_name ? `Tài xế: ${escapeHtml(t.driver_name)} (${escapeHtml(t.license_plate)})` : 'Chưa gán tài xế');

                item.innerHTML = `
                    <div class="hist-top">
                        <span class="hist-code">${escapeHtml(t.booking_code)}</span>
                        <span class="hist-status ${statusInfo.cls}">${statusInfo.label}</span>
                    </div>
                    <div class="hist-points">
                        <p>📍 <strong>Đón:</strong> ${escapeHtml(t.pickup_name)}</p>
                        <p>🏁 <strong>Đến:</strong> ${escapeHtml(t.dest_name)}</p>
                    </div>
                    <div class="hist-bottom">
                        <span>${driverLabel}</span>
                        <strong class="text-primary">${t.fare_final.toLocaleString()}đ</strong>
                    </div>
                    ${statusInfo.active ? `<button type="button" class="btn-track-trip">${statusInfo.btnText}</button>` : ''}
                `;

                if (statusInfo.active) {
                    item.querySelector('.btn-track-trip').addEventListener('click', () => {
                        modal.style.display = 'none';
                        restoreActiveTrip(t.id);
                    });
                }
                container.appendChild(item);
            });
        })
        .catch(err => {
            console.error(err);
            container.innerHTML = '<p class="text-danger text-center">Lỗi tải lịch sử chuyến đi.</p>';
        });
}

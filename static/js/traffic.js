import { mapView } from './state.js';

const L = window.L;

export function loadTrafficData(isManualRefresh = false) {
    if (!mapView.trafficLayerGroup) {
        mapView.trafficLayerGroup = L.layerGroup().addTo(mapView.map);
    }

    const badge = document.getElementById('trafficOverallBadge');
    if (badge) badge.innerText = 'Đang tải...';

    const btnRefresh = document.getElementById('btnRefreshTraffic');
    if (btnRefresh && isManualRefresh) {
        btnRefresh.classList.add('loading');
        btnRefresh.innerHTML = '<span class="btn-icon">⏳</span> <span>Đang đổi...</span>';
    }

    fetch('/api/traffic-status')
        .then(res => res.json())
        .then(data => {
            if (!data.success) return;

            mapView.trafficLayerGroup.clearLayers();
            document.getElementById('areaTrafficSummary').textContent = data.overall_badge;

            if (badge) {
                badge.innerText = data.overall_badge;
                const isClear = data.overall_badge.includes('🟢');
                const isMod = data.overall_badge.includes('🟠');
                badge.style.background = isClear ? '#DCFCE7' : isMod ? '#FEF3C7' : '#FEE2E2';
                badge.style.color = isClear ? '#15803D' : isMod ? '#B45309' : '#B91C1C';
                badge.style.borderColor = isClear ? '#86EFAC' : isMod ? '#FDE68A' : '#FCA5A5';
            }

            // Chỉ vẽ các tuyến đường có cảnh báo tắc đường (bỏ qua màu xanh lá thông thoáng)
            let congestedCount = 0;
            data.roads.forEach(road => {
                // Bỏ qua đường màu xanh lá theo yêu cầu người dùng
                if (road.level === 'clear') return;
                congestedCount++;

                // Lớp viền phát sáng bên dưới
                const glowLine = L.polyline(road.points, {
                    color: road.color,
                    weight: 8,
                    opacity: 0.35,
                    lineCap: 'round',
                    lineJoin: 'round',
                    interactive: false
                });

                // Vạch giao thông chính (Màu cam hoặc đỏ)
                const mainLine = L.polyline(road.points, {
                    color: road.color,
                    weight: 5,
                    opacity: 0.92,
                    lineCap: 'round',
                    lineJoin: 'round'
                });

                // Popup chi tiết khi nhấp chuột vào tuyến đường
                const popupContent = `
                    <div class="traffic-popup-box">
                        <div class="traffic-popup-title">🚦 ${road.name}</div>
                        <div class="traffic-popup-desc">${road.description}</div>
                        <div style="margin: 6px 0;">
                            <span class="traffic-popup-tag" style="background:${road.color};">
                                ${road.badge_icon} ${road.status_label}
                            </span>
                        </div>
                        <div class="traffic-popup-speed">
                            Vận tốc trung bình: <strong>~${road.speed_kmh} km/h</strong>
                        </div>
                        <div style="font-size:11.5px; color:#64748B; margin-top:5px; line-height:1.4;">
                            ${road.status_desc}
                        </div>
                    </div>
                `;
                mainLine.bindPopup(popupContent);
                mainLine.bindTooltip(`🚦 ${road.name}: ${road.badge_icon} ${road.status_label} (~${road.speed_kmh} km/h)`, {
                    sticky: true,
                    direction: 'top'
                });

                // Hiệu ứng hover tương tác
                mainLine.on('mouseover', () => {
                    mainLine.setStyle({ weight: 7, opacity: 1 });
                });
                mainLine.on('mouseout', () => {
                    mainLine.setStyle({ weight: 4.5, opacity: 0.88 });
                });

                mapView.trafficLayerGroup.addLayer(glowLine);
                mapView.trafficLayerGroup.addLayer(mainLine);
            });

            // Cập nhật huy hiệu tổng kết số điểm tắc đường đang hiển thị
            if (badge) {
                if (congestedCount > 0) {
                    badge.innerText = `${data.overall_badge} (${congestedCount} đoạn tắc)`;
                } else {
                    badge.innerText = '🟢 Thông suốt (0 điểm tắc)';
                    badge.style.background = '#DCFCE7';
                    badge.style.color = '#15803D';
                    badge.style.borderColor = '#86EFAC';
                }
            }

            // Đảm bảo lộ trình đang chọn luôn nổi lên trên lớp giao thông
            if (mapView.routePolyline && mapView.map.hasLayer(mapView.routePolyline)) {
                mapView.routePolyline.bringToFront();
            }

            if (btnRefresh && isManualRefresh) {
                setTimeout(() => {
                    btnRefresh.classList.remove('loading');
                    btnRefresh.innerHTML = '<span class="btn-icon">🎲</span> <span>Đổi ngẫu nhiên</span>';
                }, 300);
            }
        })
        .catch(err => {
            console.error('Lỗi nạp dữ liệu giao thông:', err);
            if (badge) badge.innerText = 'Chưa tải được';
            if (btnRefresh && isManualRefresh) {
                btnRefresh.classList.remove('loading');
                btnRefresh.innerHTML = '<span class="btn-icon">🎲</span> <span>Đổi ngẫu nhiên</span>';
            }
        });
}

export function initTrafficControls() {
    const btnRefresh = document.getElementById('btnRefreshTraffic');
    const btnToggle = document.getElementById('btnToggleTraffic');
    const toggleText = document.getElementById('toggleTrafficText');

    if (btnRefresh) {
        btnRefresh.addEventListener('click', () => {
            loadTrafficData(true);
        });
    }

    if (btnToggle) {
        btnToggle.addEventListener('click', () => {
            if (!mapView.trafficLayerGroup) return;

            if (mapView.map.hasLayer(mapView.trafficLayerGroup)) {
                mapView.map.removeLayer(mapView.trafficLayerGroup);
                btnToggle.classList.remove('active');
                if (toggleText) toggleText.innerText = 'Hiện lớp tắc';
            } else {
                mapView.map.addLayer(mapView.trafficLayerGroup);
                btnToggle.classList.add('active');
                if (toggleText) toggleText.innerText = 'Ẩn lớp tắc';
                if (mapView.routePolyline) mapView.routePolyline.bringToFront();
            }
        });
    }
}

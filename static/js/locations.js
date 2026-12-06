import { removeMapLayer, setActiveTargetMode, updateMapPoints } from './map.js';
import { DEFAULT_PICKUP, mapView, state } from './state.js';
import { escapeHtml } from './ui.js';

const L = window.L;

let searchTimer = null;
let searchAbortController = null;

export function initLocationControls() {
    // Nút chuyển chế độ chọn ghim (A hoặc B)
    const btnModePickup = document.getElementById('btnModePickup');
    const btnModeDest = document.getElementById('btnModeDest');
    if (btnModePickup) {
        btnModePickup.addEventListener('click', () => setActiveTargetMode('pickup'));
    }
    if (btnModeDest) {
        btnModeDest.addEventListener('click', () => setActiveTargetMode('dest'));
    }

    // Step 1: Đổi vị trí A và B
    document.getElementById('btnSwapPoints').addEventListener('click', swapLocations);

    document.getElementById('btnClearPickup').addEventListener('click', () => clearLocation('pickup', 'inputPickup'));
    document.getElementById('btnClearDest').addEventListener('click', () => clearLocation('dest', 'inputDest'));

    // Tự động chuyển mode khi người dùng bấm vào ô nhập
    const inputPickup = document.getElementById('inputPickup');
    const inputDest = document.getElementById('inputDest');
    inputPickup.addEventListener('focus', () => setActiveTargetMode('pickup'));
    inputDest.addEventListener('focus', () => setActiveTargetMode('dest'));

    inputPickup.addEventListener('input', () => handleSearchInput(inputPickup, 'pickup'));
    inputDest.addEventListener('input', () => handleSearchInput(inputDest, 'dest'));

    // Hỗ trợ nhấn Enter để chọn nhanh kết quả đầu tiên trong danh sách gợi ý
    [inputPickup, inputDest].forEach(inp => {
        inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const dropdown = document.getElementById('autoDropdown');
                const firstItem = dropdown.querySelector('.auto-item');
                if (dropdown.classList.contains('show') && firstItem) {
                    e.preventDefault();
                    firstItem.click();
                }
            }
        });
    });

    // Đóng dropdown khi click ngoài ô tìm kiếm
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.inputs-group')) {
            document.getElementById('autoDropdown').classList.remove('show');
        }
    });

    document.getElementById('btnResetLocation').addEventListener('click', () => {
        state.pickup = { ...DEFAULT_PICKUP };
        document.getElementById('inputPickup').value = state.pickup.name;
        mapView.map.setView([state.pickup.lat, state.pickup.lng], 15);
        updateMapPoints();
        if (!state.dest || !state.dest.lat) {
            setActiveTargetMode('dest');
        }
    });

    document.getElementById('btnLocateMe').addEventListener('click', () => {
        if (state.pickup && state.pickup.lat) {
            mapView.map.setView([state.pickup.lat, state.pickup.lng], 15);
        } else {
            mapView.map.setView([DEFAULT_PICKUP.lat, DEFAULT_PICKUP.lng], 15);
        }
    });

    document.getElementById('btnFitRoute').addEventListener('click', () => {
        if (state.pickup && state.pickup.lat && state.dest && state.dest.lat) {
            const bounds = L.latLngBounds([
                [state.pickup.lat, state.pickup.lng],
                [state.dest.lat, state.dest.lng]
            ]);
            mapView.map.fitBounds(bounds, { padding: [50, 50] });
        }
    });

    initQuickLocations();
}

function clearLocation(type, inputId) {
    const input = document.getElementById(inputId);
    input.value = '';
    state[type] = { name: '', lat: null, lng: null };
    removeMapLayer(`${type}Marker`);
    removeMapLayer('routePolyline');
    setActiveTargetMode(type);
    input.focus();
}

function swapLocations() {
    const temp = { ...state.pickup };
    state.pickup = { ...state.dest };
    state.dest = temp;

    document.getElementById('inputPickup').value = state.pickup.name || '';
    document.getElementById('inputDest').value = state.dest.name || '';

    removeMapLayer('routePolyline');
    updateMapPoints();
}

function initQuickLocations() {
    document.querySelectorAll('.loc-tag').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const name = e.target.getAttribute('data-name');
            const lat = parseFloat(e.target.getAttribute('data-lat'));
            const lng = parseFloat(e.target.getAttribute('data-lng'));

            if (state.activeTargetMode === 'pickup') {
                state.pickup = { name, lat, lng };
                document.getElementById('inputPickup').value = name;
                updateMapPoints();
                // Tự chuyển sang điểm đến nếu chưa có
                if (!state.dest || !state.dest.lat) {
                    setActiveTargetMode('dest');
                }
            } else {
                state.dest = { name, lat, lng };
                document.getElementById('inputDest').value = name;
                updateMapPoints();
            }

            removeMapLayer('routePolyline');
        });
    });
}

function getCategoryIcon(category) {
    const iconMap = {
        house: '🏠',
        street: '🛣️',
        education: '🎓',
        hospital: '🏥',
        food: '☕',
        commercial: '🏬',
        transit: '🚌',
        airport: '✈️',
        residence: '🏢'
    };
    return iconMap[category] || '📍';
}

function handleSearchInput(inputElem, type) {
    clearTimeout(searchTimer);
    if (searchAbortController) {
        searchAbortController.abort();
        searchAbortController = null;
    }

    const query = inputElem.value.trim();
    const dropdown = document.getElementById('autoDropdown');

    if (query.length < 2) {
        dropdown.classList.remove('show');
        return;
    }

    dropdown.innerHTML = '<div class="auto-status">🔍 Đang tìm số nhà &amp; địa điểm thực tế...</div>';
    dropdown.classList.add('show');

    searchTimer = setTimeout(() => {
        searchAbortController = new AbortController();
        fetch(`/api/landmarks?q=${encodeURIComponent(query)}`, {
            signal: searchAbortController.signal
        })
            .then(res => res.json())
            .then(data => {
                if (!Array.isArray(data) || data.length === 0) {
                    dropdown.innerHTML = '<div class="auto-status">Không tìm thấy địa chỉ phù hợp. Bạn có thể nhấp trực tiếp lên bản đồ!</div>';
                    dropdown.classList.add('show');
                    return;
                }
                dropdown.innerHTML = '';
                data.forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'auto-item';
                    const icon = getCategoryIcon(item.category);
                    const badgeClass = item.source === 'local' ? 'local' : 'osm';
                    const badgeText = item.source === 'local' ? 'Quen thuộc' : 'Bản đồ';
                    div.innerHTML = `
                        <span class="auto-item-icon">${icon}</span>
                        <div class="auto-item-info">
                            <div class="auto-item-title-row">
                                <h5>${escapeHtml(item.name)}</h5>
                                <span class="auto-source-badge ${badgeClass}">${badgeText}</span>
                            </div>
                            <p>${escapeHtml(item.address)}</p>
                        </div>
                    `;
                    div.addEventListener('click', () => {
                        const displayName = (item.source === 'osm' && item.category === 'house' && item.address)
                            ? `${item.name}, ${item.address.split(',')[0].trim()}`
                            : item.name;
                        inputElem.value = displayName;
                        if (type === 'pickup') {
                            state.pickup = { name: displayName, lat: item.lat, lng: item.lng };
                            if (!state.dest || !state.dest.lat) {
                                setActiveTargetMode('dest');
                            }
                        } else {
                            state.dest = { name: displayName, lat: item.lat, lng: item.lng };
                        }
                        dropdown.classList.remove('show');
                        removeMapLayer('routePolyline');
                        updateMapPoints();
                    });
                    dropdown.appendChild(div);
                });
                dropdown.classList.add('show');
            })
            .catch(err => {
                if (err.name === 'AbortError') return;
                console.error(err);
                dropdown.classList.remove('show');
            });
    }, 380);
}

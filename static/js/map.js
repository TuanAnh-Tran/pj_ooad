import { DEFAULT_PICKUP, hasTripInProgress, mapView, state, TRIP_ROUTE_STYLE } from './state.js';
import { escapeHtml } from './ui.js';

const L = window.L;
const locationPins = {
    pickup: { letter: 'A', label: '🟢 Điểm đón (A)', inputId: 'inputPickup' },
    dest: { letter: 'B', label: '🔴 Điểm đến (B)', inputId: 'inputDest' }
};

export function initLeafletMap() {
    const center = state.pickup?.lat ? state.pickup : DEFAULT_PICKUP;
    const initialCenter = [center.lat, center.lng];
    mapView.map = L.map('leafletMap', {
        zoomControl: false
    }).setView(initialCenter, 15);

    // Vị trí nút zoom góc trên phải
    L.control.zoom({ position: 'topright' }).addTo(mapView.map);

    // 1. Google Maps Road Layer (Load siêu nhanh tại VN, đầy đủ tên đường tiếng Việt)
    const googleRoadLayer = L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
        attribution: '© Google Maps | S-RIDE Platform'
    });

    // 2. Google Maps Satellite Layer (Vệ tinh chi tiết)
    const googleSatLayer = L.tileLayer('https://{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
        attribution: '© Google Maps Vệ Tinh | S-RIDE'
    });

    // 3. CartoDB Voyager Layer (Dự phòng tốc độ cao)
    const cartoLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        maxZoom: 20,
        subdomains: 'abcd',
        attribution: '© CartoDB | S-RIDE'
    });

    // Mặc định nạp bản đồ Google Maps sắc nét
    googleRoadLayer.addTo(mapView.map);

    // Lớp hiển thị mật độ giao thông các tuyến đường (Thông thoáng / Ùn tắc)
    mapView.trafficLayerGroup = L.layerGroup().addTo(mapView.map);

    // Bộ điều khiển đổi lớp bản đồ & bật tắt giao thông (Góc trên phải)
    const baseMaps = {
        "🗺️ Đường phố (Google)": googleRoadLayer,
        "🛰️ Vệ tinh (Google)": googleSatLayer,
        "🏙️ Bản đồ Hiện đại (Carto)": cartoLayer
    };
    const overlayMaps = {
        "🚦 Đoạn tắc đường (Cam & Đỏ)": mapView.trafficLayerGroup
    };
    L.control.layers(baseMaps, overlayMaps, { position: 'topright' }).addTo(mapView.map);

    // Đảm bảo khung bản đồ tự động căn chỉnh kích thước, không bị xám
    setTimeout(() => {
        mapView.map.invalidateSize();
    }, 200);
    window.addEventListener('resize', () => {
        mapView.map.invalidateSize();
    });

    // Hiển thị 2 ghim A và B
    updateMapPoints();

    mapView.map.on('click', ({ latlng }) => {
        if (hasTripInProgress() || !document.getElementById('stepLocation').classList.contains('active')) return;

        const type = state.activeTargetMode;
        const location = { name: 'Đang xác định địa chỉ...', lat: latlng.lat, lng: latlng.lng };
        state[type] = location;
        updateMapPoints();
        resolveLocationAddress(type, location);

        if (type === 'pickup' && !state.dest?.lat) setActiveTargetMode('dest');
    });
}

export function setActiveTargetMode(mode) {
    state.activeTargetMode = mode;

    const btnPickup = document.getElementById('btnModePickup');
    const btnDest = document.getElementById('btnModeDest');
    const wrapPickup = document.getElementById('wrapPickup');
    const wrapDest = document.getElementById('wrapDest');
    const quickTitle = document.getElementById('quickTagTitle');

    if (btnPickup && btnDest) {
        btnPickup.classList.toggle('active', mode === 'pickup');
        btnDest.classList.toggle('active', mode === 'dest');
    }

    if (wrapPickup && wrapDest) {
        wrapPickup.classList.toggle('active-pickup', mode === 'pickup');
        wrapDest.classList.toggle('active-dest', mode === 'dest');
    }

    if (quickTitle) {
        if (mode === 'pickup') {
            quickTitle.innerHTML = '🟢 Chọn vị trí cho <strong>Điểm đón (Ghim A)</strong>:';
        } else {
            quickTitle.innerHTML = '🔴 Chọn vị trí cho <strong>Điểm đến (Ghim B)</strong>:';
        }
    }
}

function locationPopup(label, address) {
    return `<b>${label}:</b><br>${escapeHtml(address)}<br><small style="color:#6B7280;">(Kéo thả ghim để dời)</small>`;
}

async function resolveLocationAddress(type, location) {
    const { inputId, label } = locationPins[type];
    const input = document.getElementById(inputId);
    const { lat, lng } = location;
    const fallback = `Vị trí trên bản đồ (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    input.value = 'Đang xác định địa chỉ...';

    let address = fallback;
    try {
        const response = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
        const result = await response.json();
        address = result.address || fallback;
    } catch {
        // The coordinates remain usable without an address lookup.
    }

    if (state[type] !== location || hasTripInProgress()) return;
    location.name = address;
    input.value = address;
    mapView[`${type}Marker`]?.setPopupContent(locationPopup(label, address));
}

export function removeMapLayer(name) {
    const layer = mapView[name];
    if (!layer) return;
    mapView.map.removeLayer(layer);
    mapView[name] = null;
}

function updateLocationMarker(type) {
    const layerName = `${type}Marker`;
    removeMapLayer(layerName);

    const location = state[type];
    if (!location?.lat || !location.lng) return;

    const { letter, label } = locationPins[type];
    const icon = L.divIcon({
        className: `custom-pin ${type}-pin`,
        html: `<span>${letter}</span>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17]
    });
    const marker = L.marker([location.lat, location.lng], {
        icon,
        draggable: !hasTripInProgress(),
        title: `${label} - Bấm giữ và kéo thả để dời vị trí`
    }).addTo(mapView.map)
        .bindPopup(locationPopup(label, location.name))
        .bindTooltip(`${label} • Kéo để dời`, { direction: 'top', className: 'pin-tip' });

    marker.on('dragend', ({ target }) => {
        const { lat, lng } = target.getLatLng();
        const nextLocation = { ...state[type], lat, lng };
        state[type] = nextLocation;
        resolveLocationAddress(type, nextLocation);
        previewRoadRoute();
    });
    mapView[layerName] = marker;
}

export function updateMapPoints(shouldPreviewRoute = true) {
    updateLocationMarker('pickup');
    updateLocationMarker('dest');

    if (state.pickup && state.pickup.lat && state.dest && state.dest.lat) {
        const bounds = L.latLngBounds([
            [state.pickup.lat, state.pickup.lng],
            [state.dest.lat, state.dest.lng]
        ]);
        mapView.map.fitBounds(bounds, { padding: [60, 60] });
        if (shouldPreviewRoute) {
            previewRoadRoute();
        }
    } else if (state.pickup && state.pickup.lat) {
        mapView.map.setView([state.pickup.lat, state.pickup.lng], 15);
    } else if (state.dest && state.dest.lat) {
        mapView.map.setView([state.dest.lat, state.dest.lng], 15);
    }
}

export function drawRoutePolyline(points) {
    removeMapLayer('routePolyline');
    if (!points || points.length === 0) return;

    mapView.routePolyline = L.polyline(points, TRIP_ROUTE_STYLE).addTo(mapView.map);

    mapView.routePolyline.bringToFront();
    const bounds = mapView.routePolyline.getBounds();
    if (bounds.isValid()) mapView.map.fitBounds(bounds, { padding: [50, 50] });
}

async function previewRoadRoute() {
    const { pickup, dest } = state;
    if (!pickup?.lat || !dest?.lat || hasTripInProgress()) return;

    const url = `https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson`;
    let points = [[pickup.lat, pickup.lng], [dest.lat, dest.lng]];
    try {
        const response = await fetch(url);
        const data = await response.json();
        if (data.code === 'Ok' && data.routes?.length) {
            points = data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        }
    } catch {
        // Keep the straight-line preview when OSRM is unreachable.
    }

    // Ignore a response for a point the passenger has already changed.
    if (state.pickup === pickup && state.dest === dest && !hasTripInProgress()) drawRoutePolyline(points);
}

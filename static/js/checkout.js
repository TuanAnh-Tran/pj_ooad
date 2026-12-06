import { drawRoutePolyline, removeMapLayer, setActiveTargetMode, updateMapPoints } from './map.js';
import { hasTripInProgress, state } from './state.js';
import { escapeHtml, showStep } from './ui.js';

export function initCheckoutControls(restoreActiveTrip) {
    // Step 1 -> Step 2: Search Rides CTA
    document.getElementById('btnSearchRides').addEventListener('click', () => requestFareEstimation(restoreActiveTrip));

    // Step 2 -> Step 1: Back Button
    document.getElementById('btnBackToLocation').addEventListener('click', () => {
        removeMapLayer('routePolyline');
        showStep('stepLocation');
        updateMapPoints();
    });

    const voucherInput = document.getElementById('voucherCodeInput');
    voucherInput.addEventListener('focus', showVoucherOptions);
    voucherInput.addEventListener('click', showVoucherOptions);
    voucherInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') handleApplyVoucher();
    });
    document.getElementById('btnApplyVoucher').addEventListener('click', handleApplyVoucher);
    const voucherBox = voucherInput.closest('.voucher-box');
    voucherBox.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') document.getElementById('voucherOptions').hidden = true;
    });
    document.addEventListener('click', (event) => {
        if (!voucherBox.contains(event.target)) document.getElementById('voucherOptions').hidden = true;
    });

    // Step 2: Payment options
    document.querySelectorAll('input[name="payMethod"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            state.paymentMethod = e.target.value;
            document.querySelectorAll('.pay-opt').forEach(opt => opt.classList.remove('active'));
            e.target.closest('.pay-opt').classList.add('active');
        });
    });

    document.getElementById('btnOpenVouchers').addEventListener('click', openVouchersModal);
    document.getElementById('btnCloseVouchers').addEventListener('click', () => {
        document.getElementById('vouchersModal').style.display = 'none';
    });
}

export function requestFareEstimation(restoreActiveTrip) {
    const locationStep = document.getElementById('stepLocation');
    if (hasTripInProgress() || !locationStep.classList.contains('active')) return;

    if (!state.pickup || !state.pickup.name || !state.pickup.lat) {
        alert('Vui lòng chọn hoặc nhập điểm đón (Ghim A) của bạn!');
        setActiveTargetMode('pickup');
        document.getElementById('inputPickup').focus();
        return;
    }
    if (!state.dest || !state.dest.name || !state.dest.lat) {
        alert('Vui lòng chọn hoặc nhập điểm đến (Ghim B) của bạn!');
        setActiveTargetMode('dest');
        document.getElementById('inputDest').focus();
        return;
    }
    if (state.pickup.lat === state.dest.lat && state.pickup.lng === state.dest.lng) {
        alert('Điểm đón và điểm đến phải khác nhau.');
        setActiveTargetMode('dest');
        document.getElementById('inputDest').focus();
        return;
    }

    const quoteLocations = {
        pickup_name: state.pickup.name,
        pickup_lat: state.pickup.lat,
        pickup_lng: state.pickup.lng,
        dest_name: state.dest.name,
        dest_lat: state.dest.lat,
        dest_lng: state.dest.lng
    };
    fetch('/api/estimate-fare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quoteLocations)
    })
    .then(async response => {
        const data = await response.json();
        if (hasTripInProgress() || !locationStep.classList.contains('active')) return;
        if (data.active_trip_id) {
            alert(data.message);
            restoreActiveTrip(data.active_trip_id);
            return;
        }
        if (state.pickup.lat !== quoteLocations.pickup_lat || state.pickup.lng !== quoteLocations.pickup_lng ||
            state.dest.lat !== quoteLocations.dest_lat || state.dest.lng !== quoteLocations.dest_lng) return;
        if (!response.ok) {
            alert(data.message || 'Không thể ước tính cước phí, vui lòng thử lại.');
            return;
        }

        state.quoteId = data.quote_id;
        document.getElementById('tripRouteSummary').innerText =
            `Khoảng cách: ${data.distance_km} km • Thời gian di chuyển ước tính ~${data.estimates[0].duration_min} phút`;

        // Render surge notice
        const surgeBox = document.getElementById('surgeNoticeBox');
        if (data.is_surge) {
            surgeBox.style.display = 'flex';
        } else {
            surgeBox.style.display = 'none';
        }

        // Render vehicles
        renderVehiclesList(data.estimates);

        // Draw preview route on map
        drawRoutePolyline(data.route_preview);

        // Show fit route button
        document.getElementById('btnFitRoute').style.display = 'flex';

        showStep('stepVehicles');
    })
    .catch(err => {
        console.error(err);
        if (!hasTripInProgress() && locationStep.classList.contains('active')) {
            alert('Không thể ước tính cước phí, vui lòng thử lại.');
        }
    });
}

function renderVehiclesList(estimates) {
    const container = document.getElementById('vehiclesContainer');
    container.innerHTML = '';
    const selected = estimates.find(vehicle => vehicle.vehicle_type === state.selectedVehicle) || estimates[0];

    estimates.forEach(v => {
        const card = document.createElement('div');
        card.className = `vehicle-card ${v === selected ? 'active' : ''}`;
        card.setAttribute('data-type', v.vehicle_type);
        card.setAttribute('data-fare', v.fare_original);
        card.setAttribute('data-duration', v.duration_min);

        card.innerHTML = `
            <div class="vehicle-icon-box">${v.icon}</div>
            <div class="vehicle-meta">
                <h4>${v.name}</h4>
                <p>${v.description}</p>
            </div>
            <div class="vehicle-pricing">
                <span class="vehicle-price">${v.fare_original.toLocaleString()}đ</span>
                <span class="vehicle-eta">~${v.duration_min} phút</span>
            </div>
        `;

        card.addEventListener('click', () => {
            document.querySelectorAll('.vehicle-card').forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            selectVehicle(v);
        });

        container.appendChild(card);
    });

    if (selected) selectVehicle(selected);
}

function selectVehicle(vehicle) {
    state.selectedVehicle = vehicle.vehicle_type;
    state.selectedFareOriginal = vehicle.fare_original;
    const previousQuote = state.voucherQuote;
    if (previousQuote?.vehicle === vehicle.vehicle_type && previousQuote.fare === vehicle.fare_original) return;

    const previousCode = state.appliedVoucher?.code || state.voucherValidation?.code;
    state.voucherQuote = { vehicle: vehicle.vehicle_type, fare: vehicle.fare_original };
    state.voucherValidation = null;
    setAppliedVoucher(null);
    if (previousCode) {
        validateVoucher(previousCode);
    }
}

function updateFinalFareDisplay() {
    let finalFare = state.selectedFareOriginal;
    const oldPriceElem = document.getElementById('fareOldPrice');
    const finalPriceElem = document.getElementById('fareFinalPrice');

    if (state.appliedVoucher && state.appliedVoucher.discount_amount > 0) {
        finalFare = state.appliedVoucher.final_fare;
        oldPriceElem.innerText = `${state.selectedFareOriginal.toLocaleString()}đ`;
        oldPriceElem.style.display = 'inline';
    } else {
        oldPriceElem.style.display = 'none';
    }

    state.selectedFareFinal = finalFare;
    finalPriceElem.innerText = `${finalFare.toLocaleString()}đ`;
}

function getVoucherOptions(quote) {
    if (!quote.options) {
        const params = new URLSearchParams({ fare: quote.fare, vehicle_type: quote.vehicle });
        quote.options = fetch(`/api/vouchers?${params}`)
            .then(response => {
                if (!response.ok) throw new Error('Không tải được mã ưu đãi');
                return response.json();
            })
            .catch(error => {
                quote.options = null;
                throw error;
            });
    }
    return quote.options;
}

async function showVoucherOptions() {
    const quote = state.voucherQuote;
    if (!quote) return;
    const list = document.getElementById('voucherOptions');
    list.hidden = false;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Đang tải mã ưu đãi…';
    list.replaceChildren(status);

    try {
        const vouchers = await getVoucherOptions(quote);
        if (state.voucherQuote !== quote || list.firstChild !== status || list.hidden) return;
        if (!vouchers.length) {
            status.textContent = 'Chưa có mã phù hợp với loại xe và cước hiện tại.';
            return;
        }

        const buttons = vouchers.map(voucher => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'voucher-option';
            const title = document.createElement('strong');
            title.textContent = `${voucher.code} · Giảm ${voucher.discount_amount.toLocaleString()}đ`;
            const description = document.createElement('span');
            description.textContent = voucher.description;
            button.append(title, description);
            button.addEventListener('click', () => chooseVoucher(voucher));
            return button;
        });
        list.replaceChildren(...buttons);
    } catch {
        status.textContent = 'Không tải được mã ưu đãi. Bấm lại vào ô mã để thử lại.';
    }
}

function chooseVoucher(voucher) {
    state.voucherValidation = null;
    setAppliedVoucher(voucher);
    document.getElementById('voucherCodeInput').value = voucher.code;
    document.getElementById('voucherOptions').hidden = true;
}

export function setAppliedVoucher(voucher, message = '') {
    state.appliedVoucher = voucher;
    const info = document.getElementById('appliedVoucherInfo');
    info.textContent = voucher ? `✓ ${voucher.message}` : message;
    info.classList.toggle('text-danger', !!message);
    document.getElementById('btnConfirmBooking').disabled = !!state.voucherValidation;
    updateFinalFareDisplay();
}

function handleApplyVoucher() {
    const code = document.getElementById('voucherCodeInput').value.trim().toUpperCase();
    if (!code) {
        showVoucherOptions();
        return;
    }
    validateVoucher(code);
}

async function validateVoucher(code) {
    const quote = state.voucherQuote;
    if (!quote) return;
    const validation = { code };
    state.voucherValidation = validation;
    setAppliedVoucher(null);

    let result;
    try {
        const response = await fetch('/api/vouchers/apply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, fare: quote.fare, vehicle_type: quote.vehicle })
        });
        result = await response.json();
    } catch {
        result = { message: 'Không kiểm tra được mã ưu đãi. Vui lòng thử lại.' };
    }
    if (state.voucherValidation !== validation) return;
    state.voucherValidation = null;
    setAppliedVoucher(result.success ? result : null, result.success ? '' : result.message);
    if (result.success) document.getElementById('voucherOptions').hidden = true;
}

async function openVouchersModal() {
    const modal = document.getElementById('vouchersModal');
    modal.style.display = 'flex';
    const container = document.getElementById('vouchersListContainer');
    const quote = document.getElementById('stepVehicles').classList.contains('active') ? state.voucherQuote : null;
    container.textContent = 'Đang tải mã ưu đãi…';

    try {
        const vouchers = quote ? await getVoucherOptions(quote) : await (await fetch('/api/vouchers')).json();
        container.replaceChildren();
        if (!vouchers.length) {
            container.textContent = 'Chưa có mã phù hợp với loại xe và cước hiện tại.';
            return;
        }
        vouchers.forEach(voucher => {
            const item = document.createElement('div');
            item.className = 'voucher-item-card';
            item.innerHTML = `
                <div class="voucher-item-left">
                    <h5>${escapeHtml(voucher.code)}</h5>
                    <p>${escapeHtml(voucher.description)}</p>
                </div>
                <button type="button" class="btn-use-vch">Dùng ngay</button>
            `;
            item.querySelector('.btn-use-vch').addEventListener('click', () => {
                modal.style.display = 'none';
                if (quote && state.voucherQuote === quote) {
                    chooseVoucher(voucher);
                } else {
                    document.getElementById('voucherCodeInput').value = voucher.code;
                }
            });
            container.appendChild(item);
        });
    } catch {
        container.textContent = 'Không tải được mã ưu đãi. Vui lòng thử lại.';
    }
}

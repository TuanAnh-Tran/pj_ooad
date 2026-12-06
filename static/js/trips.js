import { activeTripStorageKey, fetchPassengerApi, openPassengerAccount } from './accounts.js';
import { requestFareEstimation, setAppliedVoucher } from './checkout.js';
import { drawRoutePolyline, removeMapLayer, updateMapPoints } from './map.js';
import { hasTripInProgress, mapView, state, TRIP_ROUTE_STYLE } from './state.js';
import { showStep } from './ui.js';

const L = window.L;

export function initTripControls() {
    // Step 2 -> Step 3: Confirm Booking
    document.getElementById('btnConfirmBooking').addEventListener('click', handleConfirmBooking);

    // Step 3: Cancel Matching
    document.getElementById('btnCancelMatching').addEventListener('click', handleCancelMatching);

    document.getElementById('btnOpenCancelModal').addEventListener('click', openCancelModal);
    document.getElementById('btnCloseCancelModal').addEventListener('click', closeCancelModal);
    document.getElementById('btnDismissCancel').addEventListener('click', closeCancelModal);
    document.getElementById('btnConfirmCancelTrip').addEventListener('click', handleCancelTrip);

    // Step 5: Rating and Compliments
    document.querySelectorAll('#starRating .star').forEach(star => {
        star.addEventListener('click', (e) => {
            const val = parseInt(e.target.getAttribute('data-val'));
            state.selectedRating = val;
            document.querySelectorAll('#starRating .star').forEach(s => {
                const sVal = parseInt(s.getAttribute('data-val'));
                s.classList.toggle('active', sVal <= val);
            });
        });
    });

    document.querySelectorAll('.comp-tag').forEach(tag => {
        tag.addEventListener('click', (e) => {
            e.target.classList.toggle('active');
        });
    });

    document.getElementById('btnSubmitRating').addEventListener('click', handleSubmitRating);
}

async function handleConfirmBooking() {
    if (hasTripInProgress() || state.voucherValidation || !document.getElementById('stepVehicles').classList.contains('active')) return;
    if (!state.passenger) {
        openPassengerAccount();
        return;
    }
    showStep('stepMatching');
    document.getElementById('matchCountdown').innerText = '…';
    const booking = sendBookingRequest();
    state.bookingRequest = booking;
    let activeTripId;
    let refreshQuote = false;
    try {
        const trip = await booking;
        if (state.cancellingMatching) return;
        state.activeTrip = trip;
        localStorage.setItem(activeTripStorageKey(), String(trip.trip_id));
        startMatchingPolling(trip);
    } catch (error) {
        if (!state.cancellingMatching) {
            alert(error.message || 'Lỗi khi đặt xe!');
            activeTripId = error.activeTripId;
            refreshQuote = error.quoteRequired;
            showStep(refreshQuote ? 'stepLocation' : 'stepVehicles');
        }
    } finally {
        state.bookingRequest = null;
    }
    if (activeTripId) restoreActiveTrip(activeTripId);
    if (refreshQuote) requestFareEstimation(restoreActiveTrip);
}

async function sendBookingRequest() {
    const response = await fetchPassengerApi('/api/book-ride', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            quote_id: state.quoteId,
            vehicle_type: state.selectedVehicle,
            voucher_code: state.appliedVoucher?.code || '',
            payment_method: state.paymentMethod
        })
    });
    const trip = await response.json();
    if (!response.ok || !trip.success) {
        const error = new Error(trip.message || 'Lỗi khi đặt xe!');
        error.activeTripId = trip.active_trip_id;
        error.quoteRequired = trip.quote_required;
        throw error;
    }
    return trip;
}

function startMatchingPolling(tripData) {
    if (state.matchingPollInterval) clearInterval(state.matchingPollInterval);
    if (state.tripSimulationInterval) clearInterval(state.tripSimulationInterval);

    // Chưa hiện tuyến đường đến điểm đến khi đang tìm xe / tài xế chưa đón
    removeMapLayer('routePolyline');

    const countElem = document.getElementById('matchCountdown');
    let localRemaining = tripData.remaining_sec || 10;
    countElem.innerText = `${localRemaining}s`;

    const pollInterval = setInterval(() => {
        if (localRemaining > 1) {
            localRemaining--;
            countElem.innerText = `${localRemaining}s`;
        }

        fetchPassengerApi(`/api/trip/${tripData.trip_id}/status`)
            .then(res => res.json())
            .then(resData => {
                if (!resData.success || state.matchingPollInterval !== pollInterval || state.cancellingMatching) return;
                const trip = resData.trip;
                const stage = trip.stage || trip.status;

                if (stage === 'matching') {
                    if (trip.remaining_sec) {
                        localRemaining = trip.remaining_sec;
                        countElem.innerText = `${localRemaining}s`;
                    }
                    return;
                }

                clearInterval(pollInterval);
                state.matchingPollInterval = null;

                if (stage === 'arriving' || stage === 'arrived' || stage === 'ongoing') {
                    const updatedTrip = {
                        ...tripData,
                        status: stage,
                        stage: stage,
                        driver_current_pos: trip.driver_current_pos,
                        remaining_sec: trip.remaining_sec
                    };
                    state.activeTrip = updatedTrip;
                    populateActiveTripHUD(updatedTrip);
                    showStep('stepActiveTrip');
                    startLiveTripSimulation(updatedTrip);
                } else if (stage === 'completed') {
                    finishTripAndShowRating(trip);
                } else if (stage === 'cancelled') {
                    localStorage.removeItem(activeTripStorageKey());
                    state.activeTrip = null;
                    showStep('stepLocation');
                }
            })
            .catch(err => console.error('Matching poll notice:', err));
    }, 1000);
    state.matchingPollInterval = pollInterval;
}

async function handleCancelMatching() {
    if (state.cancellingMatching) return;
    state.cancellingMatching = true;
    const button = document.getElementById('btnCancelMatching');
    button.disabled = true;
    button.textContent = 'Đang hủy…';
    clearInterval(state.matchingPollInterval);
    state.matchingPollInterval = null;

    let trip = state.activeTrip;
    const booking = state.bookingRequest;
    let refreshQuote = false;
    try {
        if (booking) trip = await booking.catch(() => null);
        if (trip) {
            state.activeTrip = trip;
            localStorage.setItem(activeTripStorageKey(), String(trip.trip_id));
            const response = await fetchPassengerApi(`/api/trip/${trip.trip_id}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: 'Khách hủy khi đang tìm xe' })
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message || 'Không thể hủy chuyến!');
        }

        localStorage.removeItem(activeTripStorageKey());
        state.activeTrip = null;
        refreshQuote = !!trip;
        showStep(refreshQuote ? 'stepLocation' : 'stepVehicles');
    } catch (error) {
        alert(error.message || 'Không thể hủy chuyến. Vui lòng thử lại.');
        if (trip) startMatchingPolling(trip);
    } finally {
        state.cancellingMatching = false;
        button.disabled = false;
        button.textContent = 'Hủy tìm xe';
    }
    if (refreshQuote) requestFareEstimation(restoreActiveTrip);
}

export function restoreActiveTrip(forcedTripId = null) {
    if (!state.passenger || state.bookingRequest || state.cancellingMatching) return;
    const trackedId = forcedTripId || localStorage.getItem(activeTripStorageKey());
    const url = trackedId ? `/api/trip/active?trip_id=${encodeURIComponent(trackedId)}` : '/api/trip/active';

    fetchPassengerApi(url)
        .then(res => res.json())
        .then(resData => {
            if (!resData.success || state.bookingRequest || state.cancellingMatching) return;

            if (resData.has_active && resData.trip) {
                resumeActiveTripUI(resData.trip);
            } else if (resData.just_completed_trip) {
                const doneTrip = resData.just_completed_trip;
                localStorage.removeItem(activeTripStorageKey());
                state.activeTrip = { trip_id: doneTrip.id, booking_code: doneTrip.booking_code };
                state.pickup = {
                    name: doneTrip.pickup_name,
                    lat: doneTrip.pickup_lat,
                    lng: doneTrip.pickup_lng
                };
                state.dest = {
                    name: doneTrip.dest_name,
                    lat: doneTrip.dest_lat,
                    lng: doneTrip.dest_lng
                };
                document.getElementById('inputPickup').value = doneTrip.pickup_name;
                document.getElementById('inputDest').value = doneTrip.dest_name;
                updateMapPoints();
                finishTripAndShowRating(doneTrip);
            } else if (trackedId) {
                localStorage.removeItem(activeTripStorageKey());
            }
        })
        .catch(err => console.error('Restore active trip notice:', err));
}

function resumeActiveTripUI(tripData) {
    state.pickup = {
        name: tripData.pickup_name,
        lat: tripData.pickup_lat,
        lng: tripData.pickup_lng
    };
    state.dest = {
        name: tripData.dest_name,
        lat: tripData.dest_lat,
        lng: tripData.dest_lng
    };
    document.getElementById('inputPickup').value = tripData.pickup_name || '';
    document.getElementById('inputDest').value = tripData.dest_name || '';
    state.activeTrip = tripData;
    updateMapPoints(false);

    localStorage.setItem(activeTripStorageKey(), String(tripData.trip_id));
    if (tripData.stage === 'matching') {
        showStep('stepMatching');
        startMatchingPolling(tripData);
    } else {
        populateActiveTripHUD(tripData);
        showStep('stepActiveTrip');
        startLiveTripSimulation(tripData);
    }
}

function populateActiveTripHUD(data) {
    const driver = data.driver;
    document.getElementById('driverName').innerText = driver.name;
    document.getElementById('driverRating').innerText = `★ ${driver.rating}`;
    document.getElementById('driverVehicleModel').innerText = driver.vehicle_model;
    document.getElementById('driverLicensePlate').innerText = driver.license_plate;
    document.getElementById('driverAvatar').innerText = driver.avatar || '👨‍✈️';

    document.getElementById('hudPickupName').innerText = state.pickup.name;
    document.getElementById('hudDestName').innerText = state.dest.name;
    document.getElementById('hudBookingCode').innerText = data.booking_code;
    document.getElementById('hudFare').innerText = `${data.fare_final.toLocaleString()}đ`;

    document.getElementById('tripSummaryText').value =
        `S-Ride demo ${data.booking_code}\nĐón tại ${state.pickup.name}\nĐến ${state.dest.name}`;

    // Update modal references
    document.getElementById('chatDriverName').innerText = driver.name;
    document.getElementById('chatDriverAvatar').innerText = driver.avatar || '👨‍✈️';
    document.getElementById('callDriverName').innerText = driver.name;
    document.getElementById('callDriverAvatar').innerText = driver.avatar || '👨‍✈️';
}

function startLiveTripSimulation(tripData) {
    if (state.tripSimulationInterval) clearInterval(state.tripSimulationInterval);

    // Initial driver marker (supports resuming at current persisted position)
    removeMapLayer('driverMarker');
    const vehicleIconSymbol = (tripData.driver && tripData.driver.vehicle_type === 'bike') ? '🛵' : '🚗';
    const driverIcon = L.divIcon({
        className: 'driver-marker-box',
        html: `<span>${vehicleIconSymbol}</span>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18]
    });
    const initialPos = tripData.driver_current_pos || tripData.driver_start_pos;
    mapView.driverMarker = L.marker(initialPos, { icon: driverIcon }).addTo(mapView.map);

    removeMapLayer('approachPolyline');
    removeMapLayer('routePolyline');

    let approachRouteDrawn = false;
    let tripRouteDrawn = false;

    const updateCancelButtonState = (stage) => {
        const btnCancel = document.getElementById('btnOpenCancelModal');
        if (!btnCancel) return;

        const cannotCancel = ['arrived', 'ongoing', 'completed'].includes(stage);
        btnCancel.disabled = cannotCancel;
        btnCancel.classList.toggle('disabled', cannotCancel);
        if (cannotCancel) {
            btnCancel.title = 'Tài xế đã đón, không thể hủy chuyến';
            btnCancel.innerHTML = '<span class="action-icon">🔒</span><span>Đã đón</span>';
            closeCancelModal();
        } else {
            btnCancel.title = 'Hủy chuyến đi';
            btnCancel.innerHTML = '<span class="action-icon">❌</span><span>Hủy cuốc</span>';
        }
    };

    const applyTripStageUI = (trip) => {
        const pos = trip.driver_current_pos;
        if (mapView.driverMarker && pos) {
            mapView.driverMarker.setLatLng(pos);
        }

        const statusText = document.getElementById('tripStatusText');
        const etaBadge = document.getElementById('tripEtaBadge');
        const stage = trip.stage || trip.status;

        if (state.activeTrip) {
            state.activeTrip.stage = stage;
            state.activeTrip.status = stage;
        }
        updateCancelButtonState(stage);

        if (stage === 'arriving' || stage === 'accepted') {
            statusText.innerText = 'Tài xế đang đến đón';
            etaBadge.innerText = trip.remaining_sec ? `Còn ~${trip.remaining_sec}s` : 'Đang tới đón';

            // Chỉ hiện đường di chuyển của tài xế đến điểm đón, chưa hiện đường đi đến điểm đến
            removeMapLayer('routePolyline');
            if (!approachRouteDrawn && tripData.approach_route && tripData.approach_route.length > 0) {
                mapView.approachPolyline = L.polyline(tripData.approach_route, TRIP_ROUTE_STYLE).addTo(mapView.map);
                approachRouteDrawn = true;
                if (state.pickup && state.pickup.lat && initialPos) {
                    mapView.map.fitBounds(L.latLngBounds([initialPos, [state.pickup.lat, state.pickup.lng]]), { padding: [70, 70] });
                }
            }
        } else if (stage === 'arrived') {
            statusText.innerText = 'Tài xế đã đến điểm đón!';
            etaBadge.innerText = 'Đã đến';
            removeMapLayer('approachPolyline');
            if (!tripRouteDrawn && tripData.trip_route && tripData.trip_route.length > 0) {
                drawRoutePolyline(tripData.trip_route);
                tripRouteDrawn = true;
            }
        } else if (stage === 'ongoing') {
            statusText.innerText = 'Đang di chuyển tới điểm đến';
            etaBadge.innerText = trip.remaining_sec ? `Còn ~${trip.remaining_sec}s` : 'Trên đường đi';
            removeMapLayer('approachPolyline');
            if (!tripRouteDrawn && tripData.trip_route && tripData.trip_route.length > 0) {
                drawRoutePolyline(tripData.trip_route);
                tripRouteDrawn = true;
            }
        } else if (stage === 'completed') {
            clearInterval(state.tripSimulationInterval);
            state.tripSimulationInterval = null;
            finishTripAndShowRating(trip);
        } else if (stage === 'cancelled') {
            returnAfterTripCancellation();
        }
    };

    // Apply immediately so recovered trips show exact stage without 1.5s delay
    applyTripStageUI(tripData);

    // Polling driver status from backend every 1.5 seconds
    const pollInterval = setInterval(() => {
        fetchPassengerApi(`/api/trip/${tripData.trip_id}/status`)
            .then(res => res.json())
            .then(resData => {
                if (!resData.success || state.tripSimulationInterval !== pollInterval) return;
                applyTripStageUI(resData.trip);
            })
            .catch(err => console.error(err));
    }, 1500);
    state.tripSimulationInterval = pollInterval;
}

function finishTripAndShowRating(trip) {
    if (state.activeTrip) state.activeTrip.stage = 'completed';
    localStorage.removeItem(activeTripStorageKey());
    removeMapLayer('driverMarker');
    removeMapLayer('routePolyline');
    removeMapLayer('approachPolyline');

    // Populate receipt
    const fareOriginal = trip.fare_original || trip.fare_final || 0;
    const discountAmount = trip.discount_amount || 0;
    const fareFinal = trip.fare_final || fareOriginal;
    document.getElementById('receiptOriginalFare').innerText = `${fareOriginal.toLocaleString()}đ`;
    const discountRow = document.getElementById('receiptDiscountRow');
    if (discountAmount > 0) {
        discountRow.style.display = 'flex';
        document.getElementById('receiptDiscountAmount').innerText = `-${discountAmount.toLocaleString()}đ`;
    } else {
        discountRow.style.display = 'none';
    }
    document.getElementById('receiptFinalFare').innerText = `${fareFinal.toLocaleString()}đ`;
    document.getElementById('receiptPaymentMethod').innerText =
        `Phương thức: ${trip.payment_method === 'cash' ? 'Tiền mặt' : (trip.payment_method || 'CASH').toUpperCase()}`;

    showStep('stepCompleted');
}

function openCancelModal() {
    if (state.activeTrip && ['arrived', 'ongoing', 'completed'].includes(state.activeTrip.stage)) {
        alert('Tài xế đã đón bạn, không thể hủy chuyến lúc này!');
        return;
    }
    document.getElementById('cancelModal').style.display = 'flex';
}

function closeCancelModal() {
    document.getElementById('cancelModal').style.display = 'none';
}

function returnAfterTripCancellation() {
    closeCancelModal();
    localStorage.removeItem(activeTripStorageKey());
    state.activeTrip = null;
    clearInterval(state.tripSimulationInterval);
    state.tripSimulationInterval = null;
    removeMapLayer('driverMarker');
    removeMapLayer('approachPolyline');
    removeMapLayer('routePolyline');
    showStep('stepLocation');
    updateMapPoints();
}

function handleCancelTrip() {
    if (!state.activeTrip) return;
    const selectedRadio = document.querySelector('input[name="cancelReason"]:checked');
    const reason = selectedRadio ? selectedRadio.value : 'Khách hủy chuyến';

    fetchPassengerApi(`/api/trip/${state.activeTrip.trip_id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason })
    })
    .then(res => res.json())
    .then(resData => {
        closeCancelModal();
        if (!resData.success) {
            alert(resData.message || 'Không thể hủy chuyến lúc này!');
            return;
        }

        returnAfterTripCancellation();
        alert('Đã hủy chuyến đi thành công!');
    })
    .catch(err => console.error(err));
}

function handleSubmitRating() {
    if (!state.activeTrip) {
        showStep('stepLocation');
        return;
    }

    const review = document.getElementById('reviewText').value.trim();
    const activeTags = Array.from(document.querySelectorAll('.comp-tag.active')).map(t => t.getAttribute('data-tag'));
    const fullReview = review ? `${activeTags.join(', ')}. ${review}` : activeTags.join(', ');

    fetchPassengerApi(`/api/trip/${state.activeTrip.trip_id}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            rating: state.selectedRating,
            review: fullReview
        })
    })
    .then(res => res.json())
    .then(result => {
        if (!result.success) {
            alert(result.message || 'Không gửi được đánh giá. Vui lòng thử lại.');
            return;
        }
        alert('Cảm ơn bạn đã đóng góp đánh giá!');
        // Reset state for new trip
        localStorage.removeItem(activeTripStorageKey());
        state.activeTrip = null;
        state.voucherQuote = null;
        state.voucherValidation = null;
        setAppliedVoucher(null);
        document.getElementById('voucherCodeInput').value = '';
        document.getElementById('reviewText').value = '';
        showStep('stepLocation');
        updateMapPoints();
    })
    .catch(() => {
        alert('Không gửi được đánh giá. Vui lòng thử lại.');
    });
}

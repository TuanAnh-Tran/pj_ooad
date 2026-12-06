import { mapView } from './state.js';

export function showStep(stepId) {
    const trackingTrip = stepId === 'stepMatching' || stepId === 'stepActiveTrip';
    document.getElementById('btnSearchRides').disabled = trackingTrip;
    document.getElementById('btnResetLocation').disabled = trackingTrip;
    for (const marker of [mapView.pickupMarker, mapView.destMarker]) {
        if (trackingTrip) marker?.dragging?.disable();
        else marker?.dragging?.enable();
    }
    if (stepId !== 'stepVehicles') {
        document.getElementById('voucherOptions').hidden = true;
    }
    document.querySelectorAll('.card-step').forEach(card => card.classList.remove('active'));
    const target = document.getElementById(stepId);
    if (target) {
        target.classList.add('active');
    }
}

export function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

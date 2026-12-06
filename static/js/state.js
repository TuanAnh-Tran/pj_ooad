export const DEFAULT_PICKUP = {
    name: 'Đại học Bách Khoa Hà Nội (Cổng Parabol)',
    lat: 21.0056,
    lng: 105.8433
};

export const state = {
    pickup: { ...DEFAULT_PICKUP },
    dest: {
        name: "",
        lat: null,
        lng: null
    },
    activeTargetMode: 'dest',
    quoteId: null,
    selectedVehicle: "bike",
    selectedFareOriginal: 0,
    selectedFareFinal: 0,
    appliedVoucher: null,
    voucherQuote: null,
    voucherValidation: null,
    paymentMethod: "cash",
    passenger: null,
    activeTrip: null,
    bookingRequest: null,
    cancellingMatching: false,
    tripSimulationInterval: null,
    matchingPollInterval: null,
    selectedRating: 5
};

export const mapView = {
    map: null,
    pickupMarker: null,
    destMarker: null,
    driverMarker: null,
    routePolyline: null,
    approachPolyline: null,
    trafficLayerGroup: null
};

export const TRIP_ROUTE_STYLE = {
    color: '#1E40AF',
    weight: 6.5,
    opacity: 0.95,
    lineJoin: 'round',
    lineCap: 'round'
};

export function hasTripInProgress() {
    const stage = state.activeTrip?.stage || state.activeTrip?.status;
    return !!(state.bookingRequest || state.cancellingMatching ||
        (state.activeTrip && stage !== 'completed' && stage !== 'cancelled'));
}

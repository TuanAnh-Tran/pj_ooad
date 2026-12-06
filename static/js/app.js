import { initPassengerAccount } from './accounts.js';
import { initCheckoutControls } from './checkout.js';
import { initHistory } from './history.js';
import { initLocationControls } from './locations.js';
import { initLeafletMap, setActiveTargetMode } from './map.js';
import { mapView } from './state.js';
import { initTrafficControls, loadTrafficData } from './traffic.js';
import { initTripDialogs } from './trip-dialogs.js';
import { initTripControls, restoreActiveTrip } from './trips.js';

document.addEventListener('DOMContentLoaded', () => {
    initPassengerAccount(() => {
        if (mapView.map) restoreActiveTrip();
    });
    initLeafletMap();
    initLocationControls();
    initCheckoutControls(restoreActiveTrip);
    initTripControls();
    initTripDialogs();
    initHistory();
    initTrafficControls();
    loadTrafficData();
    setActiveTargetMode('dest');
    restoreActiveTrip();
});

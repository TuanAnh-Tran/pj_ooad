import { state } from './state.js';

const PASSENGER_SESSION_CHANGE = 'sride_passenger_session_change';

export function openPassengerAccount() {
    document.getElementById('passengerError').textContent = '';
    document.getElementById('passengerDialog').showModal();
}

function updatePassengerAccount(passenger) {
    state.passenger = passenger;
    document.getElementById('passengerAccountLabel').textContent = passenger?.username || 'Tài khoản';
    document.getElementById('bookingActionLabel').textContent = passenger ? 'Xác nhận đặt xe' : 'Đăng nhập để đặt xe';
    document.getElementById('passengerProfileName').textContent = passenger?.username || '';
    document.getElementById('passengerProfile').hidden = !passenger;
    document.getElementById('passengerForm').hidden = !!passenger;
    document.getElementById('passengerDialogTitle').textContent = passenger ? 'Tài khoản hành khách' : 'Đăng nhập hành khách';
}

export function initPassengerAccount(onLogin) {
    const { passengerId, passengerUsername } = document.body.dataset;
    updatePassengerAccount(passengerId ? { id: Number(passengerId), username: passengerUsername } : null);

    const dialog = document.getElementById('passengerDialog');
    const form = document.getElementById('passengerForm');
    const password = document.getElementById('passengerPassword');
    const title = document.getElementById('passengerDialogTitle');
    const errorText = document.getElementById('passengerError');
    const submit = document.getElementById('btnSubmitPassenger');
    const toggle = document.getElementById('btnTogglePassengerMode');
    const logout = document.getElementById('btnPassengerLogout');
    const demo = document.getElementById('passengerDemo');
    const demoStatus = document.getElementById('passengerDemoStatus');
    let registering = false;

    function updateMode() {
        if (!state.passenger) title.textContent = registering ? 'Tạo tài khoản hành khách' : 'Đăng nhập hành khách';
        submit.textContent = registering ? 'Tạo tài khoản' : 'Đăng nhập';
        toggle.textContent = registering ? 'Quay về đăng nhập' : 'Tạo tài khoản';
        password.autocomplete = registering ? 'new-password' : 'current-password';
        password.minLength = registering ? 8 : 0;
        demo.hidden = registering;
        demoStatus.textContent = '';
        errorText.textContent = '';
    }

    document.getElementById('btnPassengerAccount').addEventListener('click', openPassengerAccount);
    document.getElementById('btnClosePassengerAccount').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        form.reset();
        registering = false;
        updateMode();
    });
    toggle.addEventListener('click', () => {
        registering = !registering;
        updateMode();
    });

    demo.querySelectorAll('[data-demo-copy]').forEach(button => {
        button.addEventListener('click', async () => {
            const credential = document.getElementById(button.dataset.demoCopy);
            try {
                await navigator.clipboard.writeText(credential.textContent);
                demoStatus.textContent = 'Đã sao chép.';
            } catch {
                const range = document.createRange();
                range.selectNodeContents(credential);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                demoStatus.textContent = 'Nhấn Ctrl+C để sao chép phần đã chọn.';
            }
        });
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = toggle.disabled = true;
        errorText.textContent = '';
        try {
            const response = await fetch(`/api/passenger/${registering ? 'register' : 'login'}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message);
            updatePassengerAccount(result.passenger);
            localStorage.setItem(PASSENGER_SESSION_CHANGE, `${result.passenger.id}:${Date.now()}`);
            dialog.close();
            onLogin();
        } catch (error) {
            errorText.textContent = error.message || 'Không thể kết nối. Vui lòng thử lại.';
        } finally {
            submit.disabled = toggle.disabled = false;
        }
    });

    logout.addEventListener('click', async () => {
        logout.disabled = true;
        errorText.textContent = '';
        try {
            const response = await fetch('/api/passenger/logout', { method: 'POST' });
            if (!response.ok) throw new Error();
            localStorage.setItem(PASSENGER_SESSION_CHANGE, `logout:${Date.now()}`);
            window.location.reload();
        } catch {
            errorText.textContent = 'Không thể đăng xuất. Vui lòng thử lại.';
            logout.disabled = false;
        }
    });

    window.addEventListener('storage', event => {
        if (event.key === PASSENGER_SESSION_CHANGE) window.location.reload();
    });
}

export function activeTripStorageKey() {
    return `sride_active_trip_${state.passenger.id}`;
}

export async function fetchPassengerApi(url, options) {
    const response = await fetch(url, options);
    if (response.status === 401) {
        window.location.reload();
        throw new Error('Phiên đăng nhập đã hết hạn.');
    }
    return response;
}

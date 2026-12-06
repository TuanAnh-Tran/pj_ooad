import { fetchPassengerApi } from './accounts.js';
import { state } from './state.js';
import { escapeHtml } from './ui.js';

let callTimerInterval = null;

export function initTripDialogs() {
    // Step 4: Active Trip Actions
    document.getElementById('btnCallDriver').addEventListener('click', openCallModal);
    document.getElementById('btnEndCall').addEventListener('click', closeCallModal);

    document.getElementById('btnChatDriver').addEventListener('click', openChatModal);
    document.getElementById('btnCloseChat').addEventListener('click', closeChatModal);
    document.getElementById('btnSendChat').addEventListener('click', handleSendChatMessage);
    document.getElementById('chatInputText').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleSendChatMessage();
    });

    document.getElementById('btnShareTrip').addEventListener('click', openSafetyModal);
    document.getElementById('btnCloseSafety').addEventListener('click', closeSafetyModal);
    document.getElementById('btnCopyTripSummary').addEventListener('click', async () => {
        const summary = document.getElementById('tripSummaryText');
        try {
            await navigator.clipboard.writeText(summary.value);
            alert('Đã sao chép thông tin chuyến đi.');
        } catch {
            summary.select();
            alert('Nhấn Ctrl+C để sao chép thông tin đã chọn.');
        }
    });
    document.getElementById('btnTriggerSOS').addEventListener('click', () => {
        alert('Đã mô phỏng thao tác SOS trong bản demo.');
        closeSafetyModal();
    });
}

function openCallModal() {
    const modal = document.getElementById('callModal');
    modal.style.display = 'flex';

    let sec = 0;
    const timerElem = document.getElementById('callTimer');
    timerElem.innerText = '00:00';

    if (callTimerInterval) clearInterval(callTimerInterval);
    callTimerInterval = setInterval(() => {
        sec++;
        const mins = String(Math.floor(sec / 60)).padStart(2, '0');
        const secs = String(sec % 60).padStart(2, '0');
        timerElem.innerText = `${mins}:${secs}`;
    }, 1000);
}

function closeCallModal() {
    if (callTimerInterval) clearInterval(callTimerInterval);
    document.getElementById('callModal').style.display = 'none';
}

function openChatModal() {
    document.getElementById('chatModal').style.display = 'flex';
    document.getElementById('chatBadge').style.display = 'none';
    loadChatMessages();
}

function closeChatModal() {
    document.getElementById('chatModal').style.display = 'none';
}

function loadChatMessages() {
    if (!state.activeTrip) return;
    fetchPassengerApi(`/api/trip/${state.activeTrip.trip_id}/messages`)
        .then(res => res.json())
        .then(msgs => {
            renderChatMessages(msgs);
        });
}

function renderChatMessages(messages) {
    const container = document.getElementById('chatMessagesList');
    container.innerHTML = '';
    messages.forEach(msg => {
        const div = document.createElement('div');
        div.className = `msg-item ${msg.sender === 'passenger' ? 'msg-passenger' : 'msg-driver'}`;
        div.innerText = msg.content;
        container.appendChild(div);
    });
    container.scrollTop = container.scrollHeight;
}

function handleSendChatMessage() {
    const input = document.getElementById('chatInputText');
    const text = input.value.trim();
    if (!text || !state.activeTrip) return;

    input.value = '';
    fetchPassengerApi(`/api/trip/${state.activeTrip.trip_id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text })
    })
    .then(res => res.json())
    .then(data => {
        if (data.success) {
            renderChatMessages(data.messages);
        }
    })
    .catch(err => console.error(err));
}

function openSafetyModal() {
    document.getElementById('safetyModal').style.display = 'flex';
}

function closeSafetyModal() {
    document.getElementById('safetyModal').style.display = 'none';
}

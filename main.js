const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const ViGEmClient = require('vigemclient');
const path = require('path');
const qrcode = require('qrcode-terminal');
// --- Configuration ---
const PORT = 5000;
const MAX_SLOTS = 4;
const SLOT_GRACE_MS = 10 * 60 * 1000; // free a slot if its phone stays offline this long

// --- ViGEmBus Setup ---
let vigem;
try {
    vigem = new ViGEmClient();
    vigem.connect();
    console.log("ViGEmBus driver connected successfully.");
} catch (err) {
    console.error("FAILED to connect to ViGEmBus driver.");
    console.error("Please install the driver from: https://github.com/nefarius/ViGEmBus/releases (it's EOL but still works)");
    console.error("The server will run in emulation-only mode (no real input).");
    vigem = null;
}

// --- Express & WS Setup ---
const app = express();
app.use(express.static(path.join(__dirname, "public")));
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// --- Slot Management ---
// slots[i] = { id, ws, controller, dpad:{Up,Down,Left,Right}, expireTimer }
const slots = new Array(MAX_SLOTS).fill(null);

const getFreeSlotIndex = () => slots.findIndex(s => s === null);
const findSlotByClientId = (clientId) => slots.findIndex(s => s && s.id === clientId);

const BUTTON_MAP = {
    A: 'A', B: 'B', X: 'X', Y: 'Y',
    Start: 'START', Back: 'BACK', Select: 'BACK', Guide: 'GUIDE',
    LeftBumper: 'LEFT_SHOULDER', RightBumper: 'RIGHT_SHOULDER',
    LeftStick: 'LEFT_THUMB', RightStick: 'RIGHT_THUMB'
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));

function sendTo(slot, obj) {
    if (slot && slot.ws && slot.ws.readyState === WebSocket.OPEN) {
        slot.ws.send(JSON.stringify(obj));
    }
}

// --- Controller Logic ---
function createController(slotIndex) {
    if (!vigem) return null;

    const controller = vigem.createX360Controller();
    controller.connect();
    console.log(`Virtual Controller for Slot ${slotIndex + 1} connected.`);

    // Rumble + LED feedback coming from the game -> forwarded to the phone.
    // (If your vigemclient version exposes this differently, this is the one line to adjust.)
    if (typeof controller.on === 'function') {
        controller.on('feedback', (fb) => {
            sendTo(slots[slotIndex], {
                type: 'RUMBLE',
                large: fb.largeMotor || 0,   // 0..255 heavy motor
                small: fb.smallMotor || 0,   // 0..255 light motor
                led: fb.ledNumber            // LED ring index chosen by the game/OS
            });
        });
    }
    return controller;
}

function resetInputs(slot) {
    const c = slot && slot.controller;
    if (!c) return;
    Object.values(BUTTON_MAP).forEach(n => { if (c.button[n]) c.button[n].setValue(false); });
    ['leftX', 'leftY', 'rightX', 'rightY', 'leftTrigger', 'rightTrigger', 'dpadHorz', 'dpadVert']
        .forEach(a => c.axis[a] && c.axis[a].setValue(0));
    slot.dpad = { Up: false, Down: false, Left: false, Right: false };
}

function destroyController(slotIndex) {
    const slot = slots[slotIndex];
    if (!slot) return;
    clearTimeout(slot.expireTimer);
    if (slot.controller) {
        try { slot.controller.disconnect(); } catch (e) { /* ignore */ }
        console.log(`Virtual Controller for Slot ${slotIndex + 1} disconnected.`);
    }
}

function applyDpad(slot) {
    const c = slot.controller;
    if (!c) return;
    const d = slot.dpad;
    c.axis.dpadHorz.setValue((d.Right ? 1 : 0) - (d.Left ? 1 : 0));
    c.axis.dpadVert.setValue((d.Up ? 1 : 0) - (d.Down ? 1 : 0));
}

// --- WebSocket Handling ---
wss.on('connection', (ws) => {
    let mySlotIndex = -1;

    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);

            if (data.type === 'HELLO') {
                const myClientId = String(data.clientId || '');
                if (!myClientId) return;
                const existingIndex = findSlotByClientId(myClientId);

                if (existingIndex !== -1) {
                    console.log(`Player ${existingIndex + 1} reconnected (ID: ${myClientId})`);
                    mySlotIndex = existingIndex;
                    const slot = slots[mySlotIndex];
                    clearTimeout(slot.expireTimer);
                    if (slot.ws && slot.ws !== ws) { try { slot.ws.close(); } catch (e) { } }
                    slot.ws = ws;
                } else {
                    const freeIndex = getFreeSlotIndex();
                    if (freeIndex === -1) {
                        ws.send(JSON.stringify({ type: 'ERROR', msg: 'Server Full' }));
                        return;
                    }
                    console.log(`Player ${freeIndex + 1} joined (ID: ${myClientId})`);
                    mySlotIndex = freeIndex;
                    slots[mySlotIndex] = {
                        id: myClientId,
                        ws,
                        controller: createController(freeIndex),
                        dpad: { Up: false, Down: false, Left: false, Right: false },
                        expireTimer: null
                    };
                }
                ws.send(JSON.stringify({ type: 'WELCOME', slot: mySlotIndex + 1 }));
                return;
            }

            if (data.type === 'PING') {
                ws.send(JSON.stringify({ type: 'PONG', ts: data.ts }));
                return;
            }

            if (mySlotIndex === -1 || !slots[mySlotIndex]) return;
            const slot = slots[mySlotIndex];

            if (data.type === 'QUIT') {
                console.log(`Player ${mySlotIndex + 1} quit manually.`);
                destroyController(mySlotIndex);
                slots[mySlotIndex] = null;
                mySlotIndex = -1;
                ws.close();
                return;
            }

            const c = slot.controller;
            if (!c) return; // emulation mode

            switch (data.type) {
                case 'BUTTON': {
                    const key = BUTTON_MAP[data.name];
                    if (key && c.button[key]) c.button[key].setValue(!!data.val);
                    break;
                }
                case 'DPAD': {
                    if (data.name in slot.dpad) {
                        slot.dpad[data.name] = !!data.val;
                        applyDpad(slot);
                    }
                    break;
                }
                case 'TRIGGER': {
                    const v = clamp(data.val, 0, 1);
                    if (data.name === 'Left') c.axis.leftTrigger.setValue(v);
                    else if (data.name === 'Right') c.axis.rightTrigger.setValue(v);
                    break;
                }
                case 'AXIS': {
                    const x = clamp(data.x, -1, 1);
                    const y = clamp(data.y, -1, 1);
                    if (data.name === 'Left') {
                        c.axis.leftX.setValue(x);
                        c.axis.leftY.setValue(y);
                    } else if (data.name === 'Right') {
                        c.axis.rightX.setValue(x);
                        c.axis.rightY.setValue(y);
                    }
                    break;
                }
            }
        } catch (e) {
            console.error("Msg Error", e);
        }
    });

    ws.on('close', () => {
        const slot = mySlotIndex !== -1 ? slots[mySlotIndex] : null;
        // Ignore stale sockets that were already replaced by a reconnect.
        if (!slot || slot.ws !== ws) return;

        console.log(`Player ${mySlotIndex + 1} socket disconnected (session kept ${SLOT_GRACE_MS / 1000}s).`);
        slot.ws = null;
        resetInputs(slot); // no stuck buttons / drifting sticks while offline

        const idx = mySlotIndex;
        slot.expireTimer = setTimeout(() => {
            if (slots[idx] === slot && !slot.ws) {
                console.log(`Player ${idx + 1} timed out, slot released.`);
                destroyController(idx);
                slots[idx] = null;
            }
        }, SLOT_GRACE_MS);
    });
});

// --- Server Start ---
server.listen(PORT, '0.0.0.0', () => {
    console.log(`
Xbox Controller Server Running!
-----------------------------------
1. Make sure your phone is on the SAME Wi-Fi.
2. Open http://<YOUR_PC_IP>:${PORT} on your phone.
-----------------------------------
`);
    const { networkInterfaces } = require('os');
       const urls = [];
    for (const name of Object.keys(networkInterfaces())) {
        for (const net of networkInterfaces()[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                urls.push(`http://${net.address}:${PORT}`);
            }
        }
    }

    // Prefer a normal home/office LAN address over VPN or virtual adapters
    const isLan = (u) => /\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u);
    const best = urls.find(isLan) || urls[0];

    urls.forEach(u => console.log(`Local: ${u}`));

    if (best) {
        console.log(`\nScan this with your phone camera (${best}):\n`);
        qrcode.generate(best, { small: true });
    }
});

(() => {
    'use strict';

    const SVGNS = 'http://www.w3.org/2000/svg';
    const $ = (id) => document.getElementById(id);

    const statusText = $('player-indicator');
    const statusDot = $('status-dot');
    const latencyMeter = $('latency-meter');
    const refreshBtn = $('refresh-btn');
    const quitBtn = $('quit-btn');
    const rumbleL = $('rumble-l');
    const rumbleR = $('rumble-r');
    const ledEls = [...document.querySelectorAll('#led-ring .led')];

    const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${location.host}`;

    // ------------------------------------------------------------------
    // Client ID (so the server gives us the same slot after a reconnect)
    // ------------------------------------------------------------------
    function getClientId() {
        let id = null;
        try { id = localStorage.getItem('xbox_controller_id'); } catch (e) { }
        if (!id) {
            id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
                const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
                return v.toString(16);
            });
            try { localStorage.setItem('xbox_controller_id', id); } catch (e) { }
        }
        return id;
    }
    const myId = getClientId();

    // ------------------------------------------------------------------
    // Status / LED helpers
    // ------------------------------------------------------------------
    function setStatus(text, color) {
        statusText.textContent = text;
        statusDot.style.background = color;
        statusDot.style.boxShadow = `0 0 8px ${color}`;
    }

    function setLed(index) {
        ledEls.forEach((el, i) => el.classList.toggle('lit', i === index));
    }

    // ------------------------------------------------------------------
    // Haptics: local button buzz + rumble coming from the game
    // ------------------------------------------------------------------
    let rumbleTimer = null;
    let rumbleLevel = 0;

    function buzz(ms = 8) {
        if (!rumbleTimer && navigator.vibrate) navigator.vibrate(ms);
    }

    function rumblePulse() {
        if (navigator.vibrate) navigator.vibrate(Math.max(10, Math.round(100 * rumbleLevel)));
    }

    function setRumble(large, small) {
        const l = Math.min(1, (large || 0) / 255);
        const s = Math.min(1, (small || 0) / 255);
        rumbleL.style.setProperty('--lvl', l);
        rumbleR.style.setProperty('--lvl', s);
        rumbleLevel = Math.max(l, s * 0.6);
        if (rumbleLevel > 0) {
            if (!rumbleTimer) {
                rumblePulse();
                rumbleTimer = setInterval(rumblePulse, 100);
            }
        } else {
            stopRumble();
        }
    }

    function stopRumble() {
        rumbleLevel = 0;
        clearInterval(rumbleTimer);
        rumbleTimer = null;
        if (navigator.vibrate) navigator.vibrate(0);
        rumbleL.style.setProperty('--lvl', 0);
        rumbleR.style.setProperty('--lvl', 0);
    }

    // ------------------------------------------------------------------
    // Connection (auto-reconnect + manual refresh button)
    // ------------------------------------------------------------------
    let ws = null;
    let pingTimer = null;
    let retryTimer = null;
    let retries = 0;
    let noRetry = false;
    let mySlot = 0;

    function connect() {
        clearTimeout(retryTimer);
        clearInterval(pingTimer);
        if (ws) {
            ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
            try { ws.close(); } catch (e) { }
        }
        noRetry = false;
        refreshBtn.hidden = true;
        setStatus('Connecting', '#ffb020');

        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
            retries = 0;
            ws.send(JSON.stringify({ type: 'HELLO', clientId: myId }));
            pingTimer = setInterval(() => {
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'PING', ts: Date.now() }));
                }
            }, 2000);
        };

        ws.onmessage = (event) => {
            let data;
            try { data = JSON.parse(event.data); } catch (e) { return; }

            if (data.type === 'WELCOME') {
                mySlot = data.slot;
                setStatus(`Player ${data.slot}`, '#33d17e');
                setLed(data.slot - 1); // default until the game sets its own LED
                if (navigator.vibrate) navigator.vibrate(20);
            } else if (data.type === 'ERROR') {
                noRetry = true;
                setStatus(data.msg, '#ff5566');
                refreshBtn.hidden = false;
            } else if (data.type === 'PONG') {
                const latency = Date.now() - data.ts;
                latencyMeter.textContent = `${latency}ms`;
                latencyMeter.style.color = latency < 20 ? '#33d17e' : latency < 100 ? '#ffd23d' : '#ff5566';
            } else if (data.type === 'RUMBLE') {
                setRumble(data.large, data.small);
                if (Number.isInteger(data.led) && data.led >= 0 && data.led < ledEls.length) setLed(data.led);
            }
        };

        ws.onclose = () => {
            clearInterval(pingTimer);
            stopRumble();
            if (quitBtn.dataset.quit === '1') return; // handled by quit flow
            setStatus('Disconnected', '#ff5566');
            refreshBtn.hidden = false;
            if (!noRetry) {
                retryTimer = setTimeout(connect, Math.min(1000 * 2 ** retries++, 5000));
            }
        };

        ws.onerror = () => { /* onclose follows */ };
    }

    refreshBtn.addEventListener('click', () => {
        quitBtn.dataset.quit = '0';
        retries = 0;
        connect();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            requestWakeLock();
            if ((!ws || ws.readyState > 1) && quitBtn.dataset.quit !== '1') connect();
        }
    });

    function sendInput(type, data) {
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type, ...data }));
        }
    }

    // ------------------------------------------------------------------
    // Plain buttons: bumpers, triggers, menu, guide, L3/R3
    // ------------------------------------------------------------------
    function bindPress(el, onDown, onUp) {
        let activeId = null;
        el.addEventListener('pointerdown', (e) => {
            if (activeId !== null) return;
            e.preventDefault();
            activeId = e.pointerId;
            el.setPointerCapture && el.setPointerCapture(e.pointerId);
            el.classList.add('active-state');
            onDown();
            buzz(8);
        });
        const release = (e) => {
            if (activeId !== e.pointerId) return;
            e.preventDefault();
            activeId = null;
            el.classList.remove('active-state');
            onUp();
        };
        el.addEventListener('pointerup', release);
        el.addEventListener('pointercancel', release);
        el.addEventListener('lostpointercapture', release);
    }

    document.querySelectorAll('[data-btn]').forEach((el) => {
        const name = el.dataset.btn;
        bindPress(el,
            () => sendInput('BUTTON', { name, val: true }),
            () => sendInput('BUTTON', { name, val: false }));
    });

    document.querySelectorAll('[data-trigger]').forEach((el) => {
        const name = el.dataset.trigger;
        bindPress(el,
            () => sendInput('TRIGGER', { name, val: 1 }),
            () => sendInput('TRIGGER', { name, val: 0 }));
    });

    // ------------------------------------------------------------------
    // Arc pads: ABXY ring and D-Pad ring (each button is an annular arc)
    // ------------------------------------------------------------------
    function polar(cx, cy, r, deg) {
        const a = (deg - 90) * Math.PI / 180; // 0deg = top, clockwise
        return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    }

    function arcPath(cx, cy, rIn, rOut, a0, a1) {
        const [x0, y0] = polar(cx, cy, rOut, a0);
        const [x1, y1] = polar(cx, cy, rOut, a1);
        const [x2, y2] = polar(cx, cy, rIn, a1);
        const [x3, y3] = polar(cx, cy, rIn, a0);
        const large = (a1 - a0) > 180 ? 1 : 0;
        return `M${x0} ${y0}A${rOut} ${rOut} 0 ${large} 1 ${x1} ${y1}` +
            `L${x2} ${y2}A${rIn} ${rIn} 0 ${large} 0 ${x3} ${y3}Z`;
    }

    /**
     * Builds a ring of 4 arcs and handles touches by angle, so you can slide
     * between arcs and press two neighbours at once (diagonals / A+B).
     */
    function buildArcPad(svg, items, { rIn, rOut, gap, spread, send }) {
        svg.setAttribute('viewBox', '0 0 200 200');
        const groups = {};

        items.forEach((it) => {
            const g = document.createElementNS(SVGNS, 'g');
            g.setAttribute('class', `arc ${it.cls}`);
            const p = document.createElementNS(SVGNS, 'path');
            p.setAttribute('d', arcPath(100, 100, rIn, rOut, it.angle - 45 + gap / 2, it.angle + 45 - gap / 2));
            const t = document.createElementNS(SVGNS, 'text');
            const [tx, ty] = polar(100, 100, (rIn + rOut) / 2, it.angle);
            t.setAttribute('x', tx);
            t.setAttribute('y', ty);
            t.textContent = it.label;
            g.append(p, t);
            svg.appendChild(g);
            groups[it.name] = g;
        });

        const pointers = new Map(); // pointerId -> Set(names)
        let pressed = new Set();

        function namesAt(e) {
            const rect = svg.getBoundingClientRect();
            const k = 200 / rect.width;
            const dx = (e.clientX - rect.left) * k - 100;
            const dy = (e.clientY - rect.top) * k - 100;
            const dist = Math.hypot(dx, dy);
            const out = new Set();
            if (dist < rIn * 0.45 || dist > rOut * 1.3) return out;
            const angle = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
            items.forEach((it) => {
                const d = Math.abs(((angle - it.angle + 540) % 360) - 180);
                if (d <= spread) out.add(it.name);
            });
            return out;
        }

        function sync() {
            const now = new Set();
            pointers.forEach((s) => s.forEach((n) => now.add(n)));
            now.forEach((n) => {
                if (!pressed.has(n)) { send(n, true); groups[n].classList.add('on'); buzz(8); }
            });
            pressed.forEach((n) => {
                if (!now.has(n)) { send(n, false); groups[n].classList.remove('on'); }
            });
            pressed = now;
        }

        svg.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            svg.setPointerCapture && svg.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, namesAt(e));
            sync();
        });
        svg.addEventListener('pointermove', (e) => {
            if (!pointers.has(e.pointerId)) return;
            e.preventDefault();
            pointers.set(e.pointerId, namesAt(e));
            sync();
        });
        const end = (e) => {
            if (!pointers.has(e.pointerId)) return;
            pointers.delete(e.pointerId);
            sync();
        };
        svg.addEventListener('pointerup', end);
        svg.addEventListener('pointercancel', end);
        svg.addEventListener('lostpointercapture', end);
    }

    // Face buttons: Y top, B right, A bottom, X left
    buildArcPad($('face-svg'), [
        { name: 'Y', label: 'Y', angle: 0, cls: 'arc-y' },
        { name: 'B', label: 'B', angle: 90, cls: 'arc-b' },
        { name: 'A', label: 'A', angle: 180, cls: 'arc-a' },
        { name: 'X', label: 'X', angle: 270, cls: 'arc-x' }
    ], {
        rIn: 38, rOut: 96, gap: 6, spread: 50,
        send: (name, val) => sendInput('BUTTON', { name, val })
    });

    // D-Pad arrows (diagonals = two arrows pressed together)
    buildArcPad($('dpad-svg'), [
        { name: 'Up', label: '\u25B2', angle: 0, cls: 'arc-dir' },
        { name: 'Right', label: '\u25B6', angle: 90, cls: 'arc-dir' },
        { name: 'Down', label: '\u25BC', angle: 180, cls: 'arc-dir' },
        { name: 'Left', label: '\u25C0', angle: 270, cls: 'arc-dir' }
    ], {
        rIn: 30, rOut: 96, gap: 6, spread: 55,
        send: (name, val) => sendInput('DPAD', { name, val })
    });

    // ------------------------------------------------------------------
    // Analog sticks (left + right), sends at most one update per frame
    // ------------------------------------------------------------------
    function makeStick(baseEl, name) {
        const thumb = baseEl.querySelector('.stick-thumb');
        let pid = null;
        let pending = null;
        let raf = 0;

        function flush() {
            raf = 0;
            if (pending) { sendInput('AXIS', { name, ...pending }); pending = null; }
        }
        function queue(x, y) {
            pending = { x, y };
            if (!raf) raf = requestAnimationFrame(flush);
        }

        function update(e) {
            const rect = baseEl.getBoundingClientRect();
            const maxR = rect.width / 2 - thumb.offsetWidth / 2;
            let dx = e.clientX - (rect.left + rect.width / 2);
            let dy = e.clientY - (rect.top + rect.height / 2);
            const dist = Math.hypot(dx, dy);
            if (dist > maxR) { dx *= maxR / dist; dy *= maxR / dist; }
            thumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
            // Screen Y is down-positive, XInput Y is up-positive -> invert Y
            queue(dx / maxR, -(dy / maxR));
        }

        baseEl.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (pid !== null) return;
            pid = e.pointerId;
            baseEl.classList.add('active');
            baseEl.setPointerCapture && baseEl.setPointerCapture(e.pointerId);
            update(e);
        });
        baseEl.addEventListener('pointermove', (e) => {
            if (e.pointerId !== pid) return;
            e.preventDefault();
            update(e);
        });
        const end = (e) => {
            if (e.pointerId !== pid) return;
            pid = null;
            baseEl.classList.remove('active');
            thumb.style.transform = 'translate(-50%, -50%)';
            pending = null;
            sendInput('AXIS', { name, x: 0, y: 0 });
        };
        baseEl.addEventListener('pointerup', end);
        baseEl.addEventListener('pointercancel', end);
        baseEl.addEventListener('lostpointercapture', end);
    }

    makeStick($('left-stick-base'), 'Left');
    makeStick($('right-stick-base'), 'Right');

    // ------------------------------------------------------------------
    // HUD: fullscreen, quit, screen wake lock
    // ------------------------------------------------------------------
    $('fullscreen-btn').addEventListener('click', async () => {
        try {
            if (!document.fullscreenElement) {
                await document.documentElement.requestFullscreen();
                if (screen.orientation && screen.orientation.lock) {
                    screen.orientation.lock('landscape').catch(() => { });
                }
            } else {
                await document.exitFullscreen();
            }
        } catch (e) { console.log(e); }
    });

    quitBtn.addEventListener('click', () => {
        if (!confirm('Disconnect and release player slot?')) return;
        quitBtn.dataset.quit = '1';
        clearTimeout(retryTimer);
        sendInput('QUIT', {});
        setStatus('Quit', '#7d8291');
        setLed(-1);
        refreshBtn.hidden = false; // tap Refresh to rejoin
        if (ws) ws.close();
    });

    let wakeLock = null;
    async function requestWakeLock() {
        try {
            if ('wakeLock' in navigator && !wakeLock) {
                wakeLock = await navigator.wakeLock.request('screen');
                wakeLock.addEventListener('release', () => { wakeLock = null; });
            }
        } catch (e) { /* not supported / denied */ }
    }
    document.addEventListener('pointerdown', requestWakeLock, { once: true });

    document.addEventListener('contextmenu', (e) => e.preventDefault());

    // ------------------------------------------------------------------
    // ------------------------------------------------------------------
    // Layout fit: biggest pad size so the two pads in each side zone
    // (staggered diagonally) never touch, whatever the screen size.
    // For a Z x R zone, circles of diameter P placed in opposite corners
    // just touch when P = (Z + R) - sqrt(2 * Z * R).
    // ------------------------------------------------------------------
    function fitLayout() {
        const zone = $('left-zone');
        const z = zone.clientWidth, r = zone.clientHeight;
        if (!z || !r) return;
        const touching = (z + r) - Math.sqrt(2 * z * r);
        const pad = Math.floor(Math.max(60, Math.min(z, r, touching * 0.94)));
        document.documentElement.style.setProperty('--pad', pad + 'px');
    }
    if ('ResizeObserver' in window) {
        new ResizeObserver(fitLayout).observe($('left-zone'));
    }
    window.addEventListener('resize', fitLayout);
    window.addEventListener('orientationchange', () => setTimeout(fitLayout, 250));
    fitLayout();

    connect();
})();

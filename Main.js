// ==UserScript==
// @name         GeoFS ATC Network - Userscripts Edition
// @namespace    geofs.atc.network
// @version      2.0.1
// @description  GeoFS ATC Network with Cloudflare radio for Safari Userscripts.
// @match        https://www.geo-fs.com/*
// @match        https://geo-fs.com/*
// @run-at       document-end
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const APP_ID = 'geofs-atc-network';
    const STORAGE_KEY = 'geofs_atc_network_settings_v1';
    const RADIO_SERVER = 'wss://black-bird-fdc5.marcus-s-makoso.workers.dev';

    const FACILITIES = [
        'DENVER TOWER',
        'DENVER GROUND',
        'DENVER APPROACH',
        'LOS ANGELES TOWER',
        'LOS ANGELES GROUND',
        'LOS ANGELES APPROACH',
        'NEW YORK TOWER',
        'NEW YORK GROUND',
        'NEW YORK APPROACH',
        'DUBAI TOWER',
        'LONDON TOWER',
        'CUSTOM'
    ];

    let settings = loadSettings();
    let lastController = '';
    let lastMessage = '';
    let aircraftRefreshTimer = null;
    let radioSocket = null;
    let radioReconnectTimer = null;
    let reconnectDelay = 1500;
    let manuallyDisconnected = false;
    let lastClearanceId = '';
    let radioConnected = false;

    function loadSettings() {
        const defaults = {
            role: '',
            facility: 'DENVER TOWER',
            customFacility: '',
            hotkey: 'Alt+Shift+A'
        };

        try {
            return Object.assign(
                defaults,
                JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
            );
        } catch (e) {
            return defaults;
        }
    }

    function saveSettings() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    }

    function getCallsign() {
        return String(geofs.userRecord?.callsign || 'UNKNOWN').trim();
    }

    function getFacility() {
        return settings.facility === 'CUSTOM'
            ? settings.customFacility.trim() || 'CUSTOM ATC'
            : settings.facility;
    }

    function waitForGeoFS() {
        if (
            !window.geofs ||
            !window.multiplayer ||
            !window.document
        ) {
            setTimeout(waitForGeoFS, 1000);
            return;
        }

        installKeyboardControls();
        showInterface();
    }

    // ------------------------------------------
    // UI HELPERS
    // ------------------------------------------

    function status(message) {
        const element = document.getElementById('gan-status');
        if (element) element.textContent = message;
    }

    function log(message, destination = 'gan-log') {
        const output = document.getElementById(destination);
        if (!output) return;

        const line = document.createElement('div');
        line.textContent =
            '[' + new Date().toLocaleTimeString() + '] ' + message;

        line.style.padding = '3px 0';
        line.style.borderBottom = '1px solid #263746';
        output.prepend(line);
    }

    function makeButton(label, callback) {
        const button = document.createElement('button');
        button.textContent = label;

        Object.assign(button.style, {
            padding: '8px',
            background: '#24495b',
            color: '#ffffff',
            border: '1px solid #56869a',
            borderRadius: '5px',
            cursor: 'pointer',
            fontWeight: 'bold'
        });

        button.addEventListener('click', callback);
        return button;
    }

    function makeLabel(text) {
        const label = document.createElement('div');
        label.textContent = text;

        Object.assign(label.style, {
            marginTop: '10px',
            marginBottom: '5px',
            color: '#bce9f1',
            fontWeight: 'bold'
        });

        return label;
    }

    function makeInput(id, placeholder) {
        const input = document.createElement('input');
        input.id = id;
        input.placeholder = placeholder;

        Object.assign(input.style, {
            width: '100%',
            boxSizing: 'border-box',
            padding: '9px',
            background: '#ffffff',
            color: '#101820',
            border: '1px solid #8298a8',
            borderRadius: '5px'
        });

        return input;
    }

    function makeTextarea(id, placeholder) {
        const textarea = document.createElement('textarea');
        textarea.id = id;
        textarea.placeholder = placeholder;

        Object.assign(textarea.style, {
            width: '100%',
            boxSizing: 'border-box',
            padding: '9px',
            minHeight: '65px',
            resize: 'vertical',
            background: '#ffffff',
            color: '#101820',
            border: '1px solid #8298a8',
            borderRadius: '5px'
        });

        return textarea;
    }

    function makeStatus() {
        const element = document.createElement('div');
        element.id = 'gan-status';
        element.textContent = 'System online.';

        Object.assign(element.style, {
            color: '#72fff0',
            marginTop: '10px',
            padding: '7px',
            background: '#183440',
            borderRadius: '4px',
            overflowWrap: 'anywhere'
        });

        return element;
    }

    function makeLog(id, heading) {
        const label = makeLabel(heading);
        const output = document.createElement('div');
        output.id = id;

        Object.assign(output.style, {
            height: '110px',
            overflowY: 'auto',
            overflowWrap: 'anywhere',
            background: '#07111c',
            color: '#eaf6ff',
            padding: '8px',
            fontSize: '11px',
            border: '1px solid #294252',
            borderRadius: '5px'
        });

        return [label, output];
    }

    // ------------------------------------------
    // DRAGGABLE AND RESIZABLE WINDOW
    // ------------------------------------------

    function createPanel(title) {
        const panel = document.createElement('div');
        panel.id = APP_ID;

        Object.assign(panel.style, {
            position: 'fixed',
            top: '90px',
            right: '18px',
            width: '350px',
            height: 'auto',
            minWidth: '280px',
            minHeight: '250px',
            maxWidth: '90vw',
            maxHeight: '85vh',
            overflow: 'auto',
            resize: 'both',
            zIndex: '999999',
            background: '#111b27',
            color: '#f4f8ff',
            border: '2px solid #38d9d0',
            borderRadius: '10px',
            padding: '12px',
            boxSizing: 'border-box',
            fontFamily: 'Arial,sans-serif',
            fontSize: '13px',
            boxShadow: '0 5px 22px #000b'
        });

        const heading = document.createElement('div');

        Object.assign(heading.style, {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '17px',
            fontWeight: 'bold',
            color: '#72fff0',
            padding: '8px',
            marginBottom: '10px',
            cursor: 'move',
            userSelect: 'none',
            background: '#203746',
            borderRadius: '5px'
        });

        const titleText = document.createElement('span');
        titleText.textContent = title;

        const closeButton = document.createElement('button');
        closeButton.textContent = '✕';

        Object.assign(closeButton.style, {
            background: '#713b46',
            color: 'white',
            border: '0',
            borderRadius: '4px',
            padding: '5px 9px',
            cursor: 'pointer'
        });

        closeButton.addEventListener('pointerdown', e => {
            e.stopPropagation();
        });

        closeButton.addEventListener('click', e => {
            e.stopPropagation();
            panel.style.display = 'none';
        });

        heading.append(titleText, closeButton);
        panel.appendChild(heading);
        document.body.appendChild(panel);

        let dragging = false;
        let startX = 0;
        let startY = 0;
        let startLeft = 0;
        let startTop = 0;

        heading.addEventListener('pointerdown', event => {
            if (event.target === closeButton) return;

            dragging = true;
            const rect = panel.getBoundingClientRect();

            startX = event.clientX;
            startY = event.clientY;
            startLeft = rect.left;
            startTop = rect.top;

            panel.style.left = rect.left + 'px';
            panel.style.top = rect.top + 'px';
            panel.style.right = 'auto';

            heading.setPointerCapture(event.pointerId);
        });

        heading.addEventListener('pointermove', event => {
            if (!dragging) return;

            panel.style.left = Math.max(
                0,
                Math.min(
                    window.innerWidth - 80,
                    startLeft + event.clientX - startX
                )
            ) + 'px';

            panel.style.top = Math.max(
                0,
                Math.min(
                    window.innerHeight - 50,
                    startTop + event.clientY - startY
                )
            ) + 'px';
        });

        heading.addEventListener('pointerup', () => {
            dragging = false;
        });

        heading.addEventListener('pointercancel', () => {
            dragging = false;
        });

        return panel;
    }

    // ------------------------------------------
    // KEYBOARD SHORTCUT PROTECTION
    // ------------------------------------------

    function isTypingTarget(target) {
        return target instanceof HTMLElement && (
            target.isContentEditable ||
            ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
        );
    }

    function shortcutName(event) {
        const parts = [];

        if (event.ctrlKey) parts.push('Ctrl');
        if (event.altKey) parts.push('Alt');
        if (event.shiftKey) parts.push('Shift');

        if (event.key.length === 1) {
            parts.push(event.key.toUpperCase());
        } else {
            parts.push(event.key);
        }

        return parts.join('+');
    }

    function hasModifier(event) {
        return event.ctrlKey || event.altKey || event.shiftKey;
    }

    function installKeyboardControls() {
        window.addEventListener('keydown', event => {
            if (isTypingTarget(event.target)) {
                event.stopImmediatePropagation();
                return;
            }

            if (
                hasModifier(event) &&
                shortcutName(event) === settings.hotkey
            ) {
                event.preventDefault();
                event.stopImmediatePropagation();

                const panel = document.getElementById(APP_ID);
                if (panel) {
                    panel.style.display =
                        panel.style.display === 'none' ? 'block' : 'none';
                }
            }
        }, true);
    }

    function addWindowControls(panel) {
        const controls = document.createElement('div');

        Object.assign(controls.style, {
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px',
            marginTop: '12px'
        });

        const shortcut = makeButton('CHANGE SHORTCUT', () => {
            status('Press a shortcut with Ctrl, Alt or Shift. ESC cancels.');

            function capture(event) {
                if (event.key === 'Escape') {
                    window.removeEventListener('keydown', capture, true);
                    status('Shortcut change cancelled.');
                    return;
                }

                if (!hasModifier(event)) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    status('A modifier key is required.');
                    return;
                }

                if (
                    ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)
                ) return;

                event.preventDefault();
                event.stopImmediatePropagation();

                settings.hotkey = shortcutName(event);
                saveSettings();

                document.removeEventListener('keydown', capture, true);
                status('Shortcut saved: ' + settings.hotkey);
            }

            document.addEventListener('keydown', capture, true);
        });

        shortcut.style.flex = '1';

        const hide = makeButton('HIDE WINDOW', () => {
            panel.style.display = 'none';
        });

        hide.style.flex = '1';

        controls.append(shortcut, hide);
        panel.appendChild(controls);

        const hint = document.createElement('div');
        hint.textContent = 'Window shortcut: ' + settings.hotkey;
        hint.style.color = '#9fc3d0';
        hint.style.fontSize = '11px';
        hint.style.marginTop = '6px';

        panel.appendChild(hint);
    }    // ------------------------------------------
    // CLOUDFLARE WEBSOCKET RADIO TRANSPORT
    // ------------------------------------------

    function facilityRoomId() {
        return String(getFacility())
            .replace(/[^A-Za-z0-9_-]/g, '')
            .slice(0, 16)
            .toUpperCase() || 'MAIN';
    }

    function disconnectRadio(manual = true) {
        manuallyDisconnected = manual;

        if (radioReconnectTimer) {
            clearTimeout(radioReconnectTimer);
            radioReconnectTimer = null;
        }

        if (radioSocket) {
            const old = radioSocket;
            radioSocket = null;

            try {
                old.close(1000, 'client disconnect');
            } catch (e) {}
        }

        radioConnected = false;
    }

    function connectRadio() {
        disconnectRadio(false);

        const callsign = getCallsign();

        if (!callsign || callsign === 'UNKNOWN') {
            status('Waiting for your GeoFS callsign...');
            return;
        }

        const facility = facilityRoomId();
        const role = settings.role === 'ATC'
            ? 'controller'
            : 'pilot';

        const url = RADIO_SERVER +
            '/room/' + encodeURIComponent(facility) + '/ws';

        status('Connecting to ' + facility + ' radio...');

        let socket;

        try {
            socket = new WebSocket(url);
        } catch (error) {
            status('Could not open radio connection.');
            scheduleReconnect();
            return;
        }

        radioSocket = socket;

        socket.onopen = () => {
            if (radioSocket !== socket) return;

            socket.send(JSON.stringify({
                type: 'join',
                callsign: callsign,
                role: role
            }));
        };

        socket.onmessage = event => {
            if (radioSocket !== socket) return;

            let message;

            try {
                message = JSON.parse(event.data);
            } catch (error) {
                return;
            }

            handleRadioMessage(message);
        };

        socket.onerror = () => {
            if (radioSocket === socket) {
                status('Radio connection error.');
            }
        };

        socket.onclose = event => {
            if (radioSocket !== socket) return;

            radioSocket = null;
            radioConnected = false;

            if (event.code === 4003 || event.code === 4008) {
                manuallyDisconnected = true;

                status(
                    event.code === 4003
                        ? 'Disconnected by ATC.'
                        : 'Callsign is banned from this facility.'
                );

                return;
            }

            if (event.code === 4001) {
                manuallyDisconnected = true;
                status('This callsign connected in another session.');
                return;
            }

            status('Radio disconnected. Reconnecting...');

            if (!manuallyDisconnected) {
                scheduleReconnect();
            }
        };
    }

    function scheduleReconnect() {
        if (manuallyDisconnected || radioReconnectTimer) return;

        const delay = reconnectDelay;
        reconnectDelay = Math.min(reconnectDelay * 1.7, 20000);

        radioReconnectTimer = setTimeout(() => {
            radioReconnectTimer = null;
            connectRadio();
        }, delay);
    }

    function sendRadioFrame(frame) {
        if (
            !radioSocket ||
            radioSocket.readyState !== WebSocket.OPEN ||
            !radioConnected
        ) {
            status('Radio is not connected yet.');
            return false;
        }

        radioSocket.send(JSON.stringify(frame));
        return true;
    }

    function handleRadioMessage(message) {
        switch (message.type) {
            case 'welcome':
                radioConnected = true;
                reconnectDelay = 1500;

                status(
                    'CONNECTED · ' +
                    message.facility +
                    ' · ' +
                    message.role.toUpperCase()
                );

                log(
                    'Connected to ' +
                    message.facility +
                    ' as ' +
                    message.callsign
                );

                if (message.peers) {
                    message.peers.forEach(peer => {
                        log(
                            peer.callsign +
                            ' online (' +
                            peer.role +
                            ')'
                        );
                    });
                }
                break;

            case 'join':
                log(
                    message.callsign +
                    ' joined (' +
                    message.role +
                    ')'
                );
                break;

            case 'leave':
                log(message.callsign + ' disconnected');
                break;

            case 'clearance':
                handleIncomingClearance(message);
                break;

            case 'radio':
                handleIncomingRadio(message);
                break;

            case 'ack':
                handleIncomingAcknowledgement(message);
                break;

            case 'broadcast':
                log(
                    'FACILITY BROADCAST — ' +
                    message.from +
                    ': ' +
                    message.text
                );
                break;

            case 'sent':
                log(
                    message.kind.toUpperCase() +
                    ' delivered to ' +
                    (message.to || 'facility') +
                    ' · ' +
                    message.id
                );
                break;

            case 'error':
                status('RADIO ERROR: ' + message.code);

                log(
                    'SERVER ERROR ' +
                    message.code +
                    ': ' +
                    message.message
                );
                break;

            case 'kicked':
                status(
                    'Kicked by ' +
                    message.by +
                    ': ' +
                    message.reason
                );
                break;
        }
    }

    function handleIncomingClearance(message) {
        if (settings.role !== 'PILOT') return;

        if (
            String(message.to || '').toUpperCase() !==
            getCallsign().toUpperCase()
        ) return;

        lastController = String(message.from || 'UNKNOWN ATC');
        lastMessage = String(message.text || '');
        lastClearanceId = String(message.id || '');

        const facility = getFacility();

        const display = document.getElementById('gan-last-message');

        if (display) {
            display.textContent = facility + '\n' + lastMessage;
        }

        status('NEW INSTRUCTION FROM ' + lastController);

        log(
            'CLEARANCE FROM ' +
            lastController +
            ': ' +
            lastMessage
        );

        if (geofs.ATC?.ui?.message) {
            geofs.ATC.ui.message({
                text: lastMessage,
                facility: { full: facility },
                priority: 1
            });
        } else if (geofs.ATC?.ui?.showSubtitle) {
            geofs.ATC.ui.showSubtitle({
                text: lastMessage,
                facility: { full: facility },
                priority: 1
            });
        }
    }

    function handleIncomingAcknowledgement(message) {
        if (settings.role !== 'ATC') return;

        log(
            'ACK FROM ' +
            message.from +
            ': ' +
            (message.text || 'Acknowledged')
        );

        status(message.from + ' — ACKNOWLEDGED');
    }

    function handleIncomingRadio(message) {
        if (settings.role === 'ATC') {
            log(
                message.from + ': ' + message.text,
                'gan-radio-log'
            );

            status('RADIO MESSAGE FROM ' + message.from);
        } else {
            lastController = String(message.from || lastController);

            log(
                'FROM ' +
                message.from +
                ': ' +
                message.text
            );

            status('RADIO FROM ' + message.from);
        }
    }

    // ------------------------------------------
    // PILOT RADIO
    // ------------------------------------------

    function sendAcknowledgement() {
        if (!lastController || !lastClearanceId) {
            status('No clearance to acknowledge.');
            return;
        }

        const frame = {
            type: 'ack',
            to: lastController,
            ack_id: lastClearanceId,
            text: 'Wilco.'
        };

        if (sendRadioFrame(frame)) {
            log('ACK SENT TO ' + lastController);
            status('Acknowledgement sent.');
            lastClearanceId = '';
        }
    }

    function sendPilotRadio(messageOverride) {
        if (!lastController) {
            status('Wait for a controller transmission first.');
            return;
        }

        const input = document.getElementById('gan-radio-message');

        const message = String(
            messageOverride !== undefined
                ? messageOverride
                : input?.value || ''
        ).trim();

        if (!message) {
            status('Enter a radio message first.');
            return;
        }

        if (
            sendRadioFrame({
                type: 'radio',
                to: lastController,
                text: message
            })
        ) {
            log('TO ' + lastController + ': ' + message);

            status('Radio message sent to ' + lastController);

            if (input) input.value = '';
        }
    }

    // ------------------------------------------
    // LIVE AIRCRAFT AND SEARCH
    // ------------------------------------------

    function getAircraft() {
        const users = multiplayer.users;

        if (!users) return [];

        const entries = Array.isArray(users)
            ? users
            : Object.values(users);

        const seen = new Set();

        return entries.filter(user => {
            if (!user) return false;

            const callsign = String(
                user.callsign || user.cs || ''
            ).trim();

            if (!callsign) return false;

            if (
                callsign.toUpperCase() ===
                getCallsign().toUpperCase()
            ) return false;

            if (seen.has(callsign.toUpperCase())) return false;

            seen.add(callsign.toUpperCase());

            return true;
        });
    }

    function refreshAircraft() {
        const select = document.getElementById('gan-target');

        if (!select || settings.role !== 'ATC') return;

        const previous = select.value;

        const search = String(
            document.getElementById('gan-aircraft-search')?.value || ''
        ).trim().toLowerCase();

        const aircraft = getAircraft().filter(user => {
            const callsign = String(
                user.callsign || user.cs || ''
            ).trim();

            return callsign.toLowerCase().includes(search);
        });

        select.innerHTML = '';

        const placeholder = document.createElement('option');

        placeholder.value = '';
        placeholder.textContent = aircraft.length
            ? 'Select aircraft...'
            : 'No matching aircraft';

        select.appendChild(placeholder);

        aircraft.forEach(user => {
            const callsign = String(
                user.callsign || user.cs || ''
            ).trim();

            const option = document.createElement('option');

            option.value = callsign;
            option.textContent = callsign;

            select.appendChild(option);
        });

        if (
            aircraft.some(user =>
                String(user.callsign || user.cs || '').trim() === previous
            )
        ) {
            select.value = previous;
        }

        const count = document.getElementById('gan-traffic-count');

        if (count) {
            count.textContent =
                'Matching aircraft: ' + aircraft.length;
        }
    }

    function transmit() {
        const target =
            document.getElementById('gan-target')?.value.trim();

        const message = String(
            document.getElementById('gan-message')?.value || ''
        ).trim();

        if (!target) {
            status('Select an aircraft first.');
            return;
        }

        if (!message) {
            status('Enter an ATC instruction.');
            return;
        }

        if (
            sendRadioFrame({
                type: 'clearance',
                to: target,
                text: message
            })
        ) {
            status('Clearance sent to ' + target);

            log('TO ' + target + ': ' + message);

            document.getElementById('gan-message').value = '';
        }
    }    // ------------------------------------------
    // ROLE SELECTION AND SWITCHING
    // ------------------------------------------

    function switchRole(role) {
        disconnectRadio(true);

        settings.role = role;
        saveSettings();

        lastController = '';
        lastMessage = '';
        lastClearanceId = '';

        showInterface();
    }

    function showInterface() {
        const old = document.getElementById(APP_ID);

        if (old) old.remove();

        if (aircraftRefreshTimer) {
            clearInterval(aircraftRefreshTimer);
            aircraftRefreshTimer = null;
        }

        if (settings.role === 'ATC') {
            buildController();
        } else if (settings.role === 'PILOT') {
            buildPilot();
        } else {
            buildRoleSelection();
        }

        if (
            settings.role === 'ATC' ||
            settings.role === 'PILOT'
        ) {
            manuallyDisconnected = false;
            connectRadio();
        }
    }

    function addRoleButton(panel) {
        const button = makeButton(
            'SWITCH ROLE',
            () => switchRole('')
        );

        button.style.width = '100%';
        button.style.marginTop = '12px';

        panel.appendChild(button);
    }

    function buildRoleSelection() {
        const panel = createPanel('GEOFs ATC NETWORK');

        const description = document.createElement('div');

        description.textContent = 'Choose your operating role.';

        panel.appendChild(description);

        const atc = makeButton(
            'ATC CONTROLLER',
            () => switchRole('ATC')
        );

        const pilot = makeButton(
            'PILOT',
            () => switchRole('PILOT')
        );

        atc.style.width = '100%';
        pilot.style.width = '100%';
        pilot.style.marginTop = '8px';

        panel.append(atc, pilot);

        const note = document.createElement('div');

        note.textContent =
            'Open controller access · Multiple facilities';

        note.style.marginTop = '12px';
        note.style.color = '#a8c5d2';

        panel.appendChild(note);

        addWindowControls(panel);
    }

    // ------------------------------------------
    // CONTROLLER INTERFACE
    // ------------------------------------------

    function buildController() {
        const panel = createPanel('GEOFs ATC NETWORK — ATC');

        panel.appendChild(makeLabel('Airport / facility'));

        const facility = document.createElement('select');

        facility.id = 'gan-facility';

        Object.assign(facility.style, {
            width: '100%',
            padding: '8px',
            background: '#ffffff',
            color: '#101820'
        });

        FACILITIES.forEach(name => {
            const option = document.createElement('option');

            option.value = name;
            option.textContent = name;

            facility.appendChild(option);
        });

        facility.value = settings.facility;

        facility.addEventListener('change', () => {
            settings.facility = facility.value;
            saveSettings();

            document.getElementById(
                'gan-custom-facility'
            ).style.display =
                facility.value === 'CUSTOM' ? 'block' : 'none';

            if (settings.role === 'ATC') {
                disconnectRadio(false);
                connectRadio();
            }
        });

        panel.appendChild(facility);

        const custom = makeInput(
            'gan-custom-facility',
            'Enter custom facility name'
        );

        custom.value = settings.customFacility;
        custom.style.marginTop = '5px';

        custom.style.display =
            settings.facility === 'CUSTOM' ? 'block' : 'none';

        custom.addEventListener('change', () => {
            settings.customFacility = custom.value;
            saveSettings();

            if (settings.role === 'ATC') {
                disconnectRadio(false);
                connectRadio();
            }
        });

        panel.appendChild(custom);

        panel.appendChild(makeLabel('Search aircraft'));

        const search = makeInput(
            'gan-aircraft-search',
            'Search callsign...'
        );

        search.addEventListener('input', refreshAircraft);

        panel.appendChild(search);

        panel.appendChild(makeLabel('Aircraft'));

        const target = document.createElement('select');

        target.id = 'gan-target';

        Object.assign(target.style, {
            width: '100%',
            padding: '8px',
            background: '#ffffff',
            color: '#101820'
        });

        panel.appendChild(target);

        const count = document.createElement('div');

        count.id = 'gan-traffic-count';
        count.textContent = 'Matching aircraft: 0';
        count.style.marginTop = '5px';

        panel.appendChild(count);

        panel.appendChild(makeLabel('ATC instruction'));

        panel.appendChild(
            makeTextarea(
                'gan-message',
                'Enter ATC instruction...'
            )
        );

        const quick = document.createElement('div');

        Object.assign(quick.style, {
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '5px',
            marginTop: '8px'
        });

        [
            ['TAXI', 'Taxi to runway as instructed.'],
            ['HOLD SHORT', 'Hold short of the runway.'],
            ['TAKEOFF', 'Cleared for takeoff.'],
            ['LAND', 'Cleared to land.'],
            ['CONTACT TOWER', 'Contact tower.'],
            ['GO AROUND', 'Go around.']
        ].forEach(([label, message]) => {
            quick.appendChild(
                makeButton(label, () => {
                    document.getElementById('gan-message').value =
                        message;
                })
            );
        });

        panel.appendChild(quick);

        const send = makeButton(
            'TRANSMIT CLEARANCE',
            transmit
        );

        send.style.width = '100%';
        send.style.marginTop = '8px';
        send.style.background = '#087f72';

        panel.appendChild(send);
        panel.appendChild(makeStatus());

        makeLog(
            'gan-radio-log',
            'PILOT RADIO — INCOMING'
        ).forEach(element => panel.appendChild(element));

        makeLog(
            'gan-log',
            'ATC TRANSMISSION LOG'
        ).forEach(element => panel.appendChild(element));

        addRoleButton(panel);
        addWindowControls(panel);

        refreshAircraft();

        aircraftRefreshTimer = setInterval(
            refreshAircraft,
            2000
        );
    }

    // ------------------------------------------
    // PILOT INTERFACE
    // ------------------------------------------

    function buildPilot() {
        const panel = createPanel(
            'GEOFs ATC NETWORK — PILOT'
        );

        const identity = document.createElement('div');

        identity.textContent = 'CALLSIGN: ' + getCallsign();
        identity.style.color = '#a8c5d2';

        panel.appendChild(identity);

        panel.appendChild(makeLabel('Airport / facility'));

        const pilotFacility = document.createElement('select');

        pilotFacility.id = 'gan-pilot-facility';

        Object.assign(pilotFacility.style, {
            width: '100%',
            padding: '8px',
            background: '#ffffff',
            color: '#101820'
        });

        FACILITIES.forEach(name => {
            const option = document.createElement('option');

            option.value = name;
            option.textContent = name;

            pilotFacility.appendChild(option);
        });

        pilotFacility.value = settings.facility;

        pilotFacility.addEventListener('change', () => {
            settings.facility = pilotFacility.value;
            saveSettings();

            const custom = document.getElementById(
                'gan-pilot-custom-facility'
            );

            if (custom) {
                custom.style.display =
                    settings.facility === 'CUSTOM'
                        ? 'block'
                        : 'none';
            }

            disconnectRadio(false);
            connectRadio();
        });

        panel.appendChild(pilotFacility);

        const pilotCustom = makeInput(
            'gan-pilot-custom-facility',
            'Enter custom facility name'
        );

        pilotCustom.value = settings.customFacility;
        pilotCustom.style.marginTop = '5px';

        pilotCustom.style.display =
            settings.facility === 'CUSTOM' ? 'block' : 'none';

        pilotCustom.addEventListener('change', () => {
            settings.customFacility = pilotCustom.value;
            saveSettings();

            disconnectRadio(false);
            connectRadio();
        });

        panel.appendChild(pilotCustom);

        panel.appendChild(makeStatus());

        panel.appendChild(
            makeLabel('Last ATC instruction')
        );

        const display = document.createElement('div');

        display.id = 'gan-last-message';
        display.textContent = 'No clearance received.';

        Object.assign(display.style, {
            minHeight: '65px',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            background: '#07111c',
            color: '#ffffff',
            padding: '10px',
            border: '1px solid #294252',
            borderRadius: '5px'
        });

        panel.appendChild(display);

        const ack = makeButton(
            'ACKNOWLEDGE INSTRUCTION',
            sendAcknowledgement
        );

        ack.style.width = '100%';
        ack.style.marginTop = '8px';
        ack.style.background = '#087f72';

        panel.appendChild(ack);

        panel.appendChild(makeLabel('PILOT RADIO'));

        const quick = document.createElement('div');

        Object.assign(quick.style, {
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '5px'
        });

        [
            ['ROGER', 'Roger.'],
            ['WILCO', 'Wilco.'],
            ['UNABLE', 'Unable.'],
            ['SAY AGAIN', 'Say again, please.']
        ].forEach(([label, message]) => {
            quick.appendChild(
                makeButton(
                    label,
                    () => sendPilotRadio(message)
                )
            );
        });

        panel.appendChild(quick);

        panel.appendChild(
            makeLabel('Custom radio message')
        );

        panel.appendChild(
            makeTextarea(
                'gan-radio-message',
                'Type your response to ATC...'
            )
        );

        const radioSend = makeButton(
            'TRANSMIT TO CONTROLLER',
            () => sendPilotRadio()
        );

        radioSend.style.width = '100%';
        radioSend.style.marginTop = '8px';
        radioSend.style.background = '#087f72';

        panel.appendChild(radioSend);

        makeLog(
            'gan-log',
            'RADIO HISTORY'
        ).forEach(element => panel.appendChild(element));

        addRoleButton(panel);
        addWindowControls(panel);
    }

    waitForGeoFS();

})();

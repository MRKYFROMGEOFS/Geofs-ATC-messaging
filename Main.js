
// ==UserScript==
// @name         GeoFS ATC Network
// @namespace    geofs.atc.network
// @version      1.3.0
// @description  Combined GeoFS ATC controller, pilot radio and live aircraft search.
// @match        https://www.geo-fs.com/*
// @match        https://geo-fs.com/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const APP_ID = 'geofs-atc-network';
    const STORAGE_KEY = 'geofs_atc_network_settings_v1';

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
    let chatHookInstalled = false;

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

    function decodeMessage(value) {
        try {
            return decodeURIComponent(value);
        } catch (e) {
            return value;
        }
    }

    function waitForGeoFS() {
        if (
            !window.geofs ||
            !window.multiplayer ||
            !window.ui ||
            !ui.chat ||
            typeof ui.chat.publish !== 'function'
        ) {
            setTimeout(waitForGeoFS, 1000);
            return;
        }

        installChatHook();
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
        document.addEventListener('keydown', event => {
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
                    document.removeEventListener('keydown', capture, true);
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
    }

    // ------------------------------------------
    // NETWORK MESSAGE TRANSPORT
    // ------------------------------------------

    function sendNetworkMessage(message) {
        if (typeof multiplayer.setChatMessage !== 'function') {
            status('GeoFS chat transport unavailable.');
            return false;
        }

        multiplayer.setChatMessage(message);
        return true;
    }

    function installChatHook() {
        if (chatHookInstalled) return;

        const originalPublish = ui.chat.publish;

        ui.chat.publish = function (data) {
            if (data && typeof data.msg === 'string') {
                const decoded = decodeMessage(data.msg);

                const radio = decoded.match(
                    /^\[ATC PILOT RADIO TO ([^\]]+)\]\s*([\s\S]*)$/i
                );

                if (radio) {
                    handlePilotRadio(data, radio);
                    return;
                }

                const acknowledgement = decoded.match(
                    /^\[ATC ACK TO ([^\]]+)\]\s*([\s\S]*)$/i
                );

                if (acknowledgement) {
                    handleAcknowledgement(data, acknowledgement);
                    return;
                }

                const clearance = decoded.match(
                    /^\[([^\]]+) TO ([^\]]+)\]\s*([\s\S]*)$/i
                );

                if (clearance) {
                    handleClearance(data, clearance);
                    return;
                }
            }

            return originalPublish.apply(this, arguments);
        };

        chatHookInstalled = true;
    }

    function handleClearance(data, match) {
        if (settings.role !== 'PILOT') return;

        const facility = match[1].trim();
        const target = match[2].trim();
        const message = match[3].trim();

        if (target.toUpperCase() !== getCallsign().toUpperCase()) return;

        lastController = String(data.cs || 'UNKNOWN ATC');
        lastMessage = message;

        const display = document.getElementById('gan-last-message');

        if (display) {
            display.textContent = facility + '\n' + message;
        }

        status('NEW INSTRUCTION FROM ' + facility);
        log('FROM ' + facility + ': ' + message);

        if (geofs.ATC?.ui?.message) {
            geofs.ATC.ui.message({
                text: message,
                facility: { full: facility },
                priority: 1
            });
        } else if (geofs.ATC?.ui?.showSubtitle) {
            geofs.ATC.ui.showSubtitle({
                text: message,
                facility: { full: facility },
                priority: 1
            });
        }
    }

    function handleAcknowledgement(data, match) {
        if (settings.role !== 'ATC') return;

        if (
            match[1].trim().toUpperCase() !==
            getCallsign().toUpperCase()
        ) return;

        const pilot = String(data.cs || 'UNKNOWN PILOT');

        log('ACK FROM ' + pilot + ': ' + match[2]);
        status(pilot + ' — ACKNOWLEDGED');
    }

    function handlePilotRadio(data, match) {
        if (settings.role !== 'ATC') return;

        if (
            match[1].trim().toUpperCase() !==
            getCallsign().toUpperCase()
        ) return;

        const pilot = String(data.cs || 'UNKNOWN PILOT');
        const message = match[2].trim();

        log(pilot + ': ' + message, 'gan-radio-log');
        status('RADIO MESSAGE FROM ' + pilot);
    }

    // ------------------------------------------
    // PILOT RADIO
    // ------------------------------------------

    function sendAcknowledgement() {
        if (!lastController || !lastMessage) {
            status('No instruction to acknowledge.');
            return;
        }

        const response =
            '[ATC ACK TO ' + lastController + '] ' +
            getCallsign() + ' ACKNOWLEDGES: ' + lastMessage;

        if (sendNetworkMessage(response)) {
            log('ACK SENT TO ' + lastController);
            status('Acknowledgement sent.');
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

        const transmission =
            '[ATC PILOT RADIO TO ' + lastController + '] ' +
            getCallsign() + ': ' + message;

        if (sendNetworkMessage(transmission)) {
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
                callsign.toUpperCase() === getCallsign().toUpperCase()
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

        if (aircraft.some(user =>
            String(user.callsign || user.cs || '').trim() === previous
        )) {
            select.value = previous;
        }

        const count = document.getElementById('gan-traffic-count');

        if (count) {
            count.textContent =
                'Matching aircraft: ' + aircraft.length;
        }
    }

    function transmit() {
        const target = document.getElementById('gan-target')?.value.trim();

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

        const transmission =
            '[' + getFacility() + ' TO ' + target + '] ' + message;

        if (sendNetworkMessage(transmission)) {
            status('Transmitted to ' + target);
            log('TO ' + target + ': ' + message);

            document.getElementById('gan-message').value = '';
        }
    }

    // ------------------------------------------
    // ROLE SELECTION AND SWITCHING
    // ------------------------------------------

    function switchRole(role) {
        settings.role = role;
        saveSettings();

        lastController = '';
        lastMessage = '';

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
    }

    function addRoleButton(panel) {
        const button = makeButton('SWITCH ROLE', () => switchRole(''));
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
        note.textContent = 'Open controller access · Multiple facilities';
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

            document.getElementById('gan-custom-facility').style.display =
                facility.value === 'CUSTOM' ? 'block' : 'none';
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
        });

        panel.appendChild(custom);

        // NEW: LIVE AIRCRAFT SEARCH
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
            makeTextarea('gan-message', 'Enter ATC instruction...')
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
                    document.getElementById('gan-message').value = message;
                })
            );
        });

        panel.appendChild(quick);

        const send = makeButton('TRANSMIT CLEARANCE', transmit);
        send.style.width = '100%';
        send.style.marginTop = '8px';
        send.style.background = '#087f72';

        panel.appendChild(send);
        panel.appendChild(makeStatus());

        makeLog('gan-radio-log', 'PILOT RADIO — INCOMING')
            .forEach(element => panel.appendChild(element));

        makeLog('gan-log', 'ATC TRANSMISSION LOG')
            .forEach(element => panel.appendChild(element));

        addRoleButton(panel);
        addWindowControls(panel);

        refreshAircraft();
        aircraftRefreshTimer = setInterval(refreshAircraft, 2000);
    }

    // ------------------------------------------
    // PILOT INTERFACE
    // ------------------------------------------

    function buildPilot() {
        const panel = createPanel('GEOFs ATC NETWORK — PILOT');

        const identity = document.createElement('div');
        identity.textContent = 'CALLSIGN: ' + getCallsign();
        identity.style.color = '#a8c5d2';
        panel.appendChild(identity);

        panel.appendChild(makeStatus());
        panel.appendChild(makeLabel('Last ATC instruction'));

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
                makeButton(label, () => sendPilotRadio(message))
            );
        });

        panel.appendChild(quick);

        panel.appendChild(makeLabel('Custom radio message'));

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

        makeLog('gan-log', 'RADIO HISTORY')
            .forEach(element => panel.appendChild(element));

        addRoleButton(panel);
        addWindowControls(panel);
    }

    waitForGeoFS();

})();

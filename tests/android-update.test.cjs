const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../app/src/main/assets/index.html'), 'utf8');
const script = html.split('// --- IN-APP UPDATE SYSTEM ---')[1].split('// --- CLOUD BACKUP LISTENERS ---')[0];

function app() {
    const elements = new Map();
    const timers = new Map();
    let timerId = 0;
    const calls = { checks: 0, downloads: 0 };
    const getElement = id => {
        if (!elements.has(id)) {
            const classes = new Set(['hidden']);
            elements.set(id, {
                textContent: '', style: {}, disabled: false, listeners: {},
                classList: { add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x) },
                addEventListener(name, fn) { this.listeners[name] = fn; },
                click() { if (!this.disabled) this.listeners.click?.(); }
            });
        }
        return elements.get(id);
    };
    const window = { AndroidBridge: {
        getAppVersionName: () => '1.2.7',
        checkForUpdate: () => calls.checks++,
        downloadLatestUpdate: () => calls.downloads++
    } };
    vm.runInNewContext(script, {
        window, getElement, showToast() {},
        setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
        clearTimeout: id => timers.delete(id),
        fetch: () => { throw Error('Native check must use AndroidBridge'); }
    });
    return { getElement, window, calls, timers };
}

test('Settings Update click calls native bridge once and shows installed version', () => {
    const a = app();
    assert.equal(a.getElement('app-version-badge').textContent, 'Version 1.2.7');
    a.getElement('check-update-btn').click();
    a.getElement('check-update-btn').click();
    assert.equal(a.calls.checks, 1);
    assert.equal(a.getElement('check-update-btn').disabled, true);
});

test('new release opens dialog; both download controls and Later work', () => {
    const a = app();
    a.getElement('check-update-btn').click();
    a.window.onUpdateCheckResult(true, { updateAvailable: true, versionName: '1.2.8', notes: 'Fixes' });
    assert.equal(a.timers.size, 0);
    assert.equal(a.getElement('check-update-btn').disabled, false);
    assert.equal(a.getElement('app-update-modal').classList.contains('hidden'), false);
    assert.equal(a.getElement('update-modal-version-badge').textContent, 'v1.2.8');
    a.getElement('update-modal-install-btn').click();
    assert.equal(a.calls.downloads, 1);
    a.getElement('update-modal-later-btn').click();
    assert.equal(a.getElement('app-update-modal').classList.contains('hidden'), true);
    a.getElement('download-update-btn').click();
    assert.equal(a.calls.downloads, 2);
});

test('already current result does not offer an update', () => {
    const a = app();
    a.getElement('check-update-btn').click();
    a.window.onUpdateCheckResult(true, { updateAvailable: false, currentVersionName: '1.2.7' });
    assert.equal(a.getElement('update-available-banner').classList.contains('hidden'), true);
    assert.match(a.getElement('app-update-status-msg').textContent, /1\.2\.7/);
    assert.equal(a.getElement('check-update-btn').disabled, false);
});

test('network failure is visible and permits a retry', () => {
    const a = app();
    a.getElement('check-update-btn').click();
    a.window.onUpdateCheckResult(false, 'HTTP 503');
    assert.match(a.getElement('app-update-status-msg').textContent, /HTTP 503/);
    a.getElement('check-update-btn').click();
    assert.equal(a.calls.checks, 2);
});

test('missing native response times out and synchronous bridge errors recover', () => {
    const a = app();
    a.getElement('check-update-btn').click();
    [...a.timers.values()][0]();
    assert.match(a.getElement('app-update-status-msg').textContent, /timed out/);
    assert.equal(a.getElement('check-update-btn').disabled, false);
    a.window.AndroidBridge.checkForUpdate = () => { throw Error('Bridge unavailable'); };
    a.getElement('check-update-btn').click();
    assert.match(a.getElement('app-update-status-msg').textContent, /Bridge unavailable/);
    assert.equal(a.timers.size, 0);
    assert.equal(a.getElement('check-update-btn').disabled, false);
});

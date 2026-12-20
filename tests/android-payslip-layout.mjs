import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const android = process.argv.includes('--android');
const assets = resolve('app/src/main/assets');
const files = new Set(['/index.html', '/korean-withholding-table.js', '/korean-payroll.js', '/factory-payslip.js']);
const server = !android && createServer((req, res) => {
    const file = req.url === '/' ? '/index.html' : req.url;
    if (!files.has(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
    res.end(readFileSync(assets + file));
});
if (server) await new Promise(done => server.listen(0, '127.0.0.1', done));
const chrome = !android && spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--no-sandbox', '--disable-crash-reporter', '--remote-debugging-port=9332', '--no-first-run', '--ignore-certificate-errors',
    '--disable-gpu', '--window-size=390,844', '--user-data-dir=' + resolve('scratch/payroll-chrome-' + Date.now()),
    'http://127.0.0.1:' + server.address().port + '/'
], { windowsHide: true, stdio: 'ignore' });

const pause = ms => new Promise(done => setTimeout(done, ms));
let ws;
try {
    let page;
    for (let attempt = 0; attempt < 80 && !page; attempt++) {
        try {
            const pages = await fetch('http://127.0.0.1:' + (android ? '9333' : '9332') + '/json/list').then(r => r.json());
            page = pages.find(tab => tab.type === 'page' && tab.url !== 'about:blank');
        } catch {}
        if (!page) await pause(250);
    }
    assert(page, 'app page available');
    const endpoint = new URL(page.webSocketDebuggerUrl);
    if (android) endpoint.host = '127.0.0.1:9333';
    ws = new WebSocket(endpoint);
    await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
    let nextId = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => {
        const result = JSON.parse(data);
        if (!result.id) return;
        pending.get(result.id)?.resolve(result);
        pending.delete(result.id);
    };
    ws.onclose = () => {
        for (const request of pending.values()) request.reject(new Error('Android WebView connection closed'));
        pending.clear();
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        const deadline = setTimeout(() => {
            pending.delete(id);
            reject(new Error('Timed out running ' + method));
        }, 15000);
        pending.set(id, {
            resolve: value => { clearTimeout(deadline); resolve(value); },
            reject: error => { clearTimeout(deadline); reject(error); }
        });
        ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
        const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (response.result.exceptionDetails) throw Error(response.result.result.description);
        return response.result.result.value;
    };
    if (!android) await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (let attempt = 0; attempt < 100; attempt++) {
        if (await evaluate('typeof window.calculateMonthSalaryData === "function" && typeof window.onCloudResult === "function"')) break;
        await pause(250);
    }
    assert.equal(await evaluate('typeof window.calculateMonthSalaryData'), 'function');
    if (android) assert.equal(await evaluate('AndroidBridge.getAppVersionName()'), '1.2.19');

    if (!android) {
        await evaluate('window.originalCheck = AndroidBridge.checkForUpdate; window.originalDownload = AndroidBridge.downloadLatestUpdate; window.checkClicks = 0; window.downloadClicks = 0; AndroidBridge.checkForUpdate = () => window.checkClicks++; AndroidBridge.downloadLatestUpdate = () => window.downloadClicks++;');
        await evaluate('document.getElementById("check-update-btn").click()');
        assert.equal(await evaluate('window.checkClicks'), 1);
        await evaluate('window.onUpdateCheckResult(true, {updateAvailable:true, versionName:"9.0-test", notes:"Synthetic update"})');
        assert.equal(await evaluate('document.getElementById("app-update-modal").classList.contains("hidden")'), false);
        await evaluate('document.getElementById("update-modal-install-btn").click()');
        assert.equal(await evaluate('window.downloadClicks'), 1);
        await evaluate('document.getElementById("update-modal-later-btn").click()');
        assert.equal(await evaluate('document.getElementById("app-update-modal").classList.contains("hidden")'), true);
        await evaluate('document.getElementById("download-update-btn").click()');
        assert.equal(await evaluate('window.downloadClicks'), 2);
        await evaluate('window.onUpdateCheckResult(false,"Test network error")');
        assert.match(await evaluate('document.getElementById("app-update-status-msg").textContent'), /Test network error/);
        await evaluate('AndroidBridge.checkForUpdate = window.originalCheck; AndroidBridge.downloadLatestUpdate = window.originalDownload;');
        console.log('Actual Update, Download, Install and Later button bindings passed in browser (mock native bridge).');
    }

    const entries = [];
    const record = (day, type, hours, pay) => entries.push({ id: entries.length + 1, date: day, type, durationMs: hours * 3600000, pay });
    for (let day = 1; day <= 22; day++) {
        const date = '2026-10-' + String(day).padStart(2, '0');
        record(date, 'regular_base', 8, 82560);
        if (day <= 20) record(date, 'regular_ot', 2.5, 38700);
        if (day <= 11) record(date, 'night_allowance', 8, 41280);
    }
    record('2026-10-31', 'bonus', 0, 448770);
    record('2025-10-23', 'paid_leave', 8, 80240);
    record('2026-10-24', 'paid_leave', 0, 0);
    record('2026-10-24', 'paid_leave', 0, 0);
    record('2026-10-25', 'paid_public_holiday', 0, 0);

    const fixture = {
        timeData: entries,
        monthlyExtras: [{ month: '2026-10', weekly_holidays: 4, manualIncome: 3823410, manualDeductions: 332825 }],
        settings: { backup_on_save_enabled: false, language: 'en', lastBackupDate: new Date().toISOString() }
    };
    const byId = 'document.getElementById.bind(document)';
    const getPay = 'window.calculateMonthSalaryData("2026-10")';
    await evaluate(byId + '("select-basic-mode-btn")?.click()');
    await pause(1800);
    for (let attempt = 0; attempt < 40; attempt++) {
        if (await evaluate('typeof window.calculateMonthSalaryData === "function" && typeof window.onCloudResult === "function"')) break;
        await pause(250);
    }
    const restore = data => '(() => { window.onCloudResult(true, "", ' + JSON.stringify(JSON.stringify(data)) +
        '); if (!document.getElementById("drive-restore-inspect-modal").classList.contains("hidden")) ' +
        'document.getElementById("drive-inspect-confirm-btn").click(); })()';
    await evaluate(restore(fixture));
    assert.deepEqual(await evaluate('(() => { const p = ' + getPay + '; return [p.grossPay, p.totalDeductions, p.netSalary, p.actual.deductions, p.comparison.matches] })()'),
        [3823410, 379040, 3444370, 332825, false]);
    assert.match(await evaluate(byId + '("summary-section").innerText'), /14\s*\/\s*15/);

    const records = 'document.querySelector("#record-table-body")';
    const modal = 'document.getElementById("payslip-modal-content")';
    await evaluate('document.querySelector(".nav-button[data-view=record-view]").click()');
    assert.equal(await evaluate(records + '.querySelectorAll("input").length'), 2);
    assert.match(await evaluate(records + '.textContent'), /3,444,370/);
    await evaluate(records + '.querySelector("[data-payslip-month]").click()');
    assert.match(await evaluate(modal + '.textContent'), /지급액 계/);
    assert.match(await evaluate(modal + '.textContent'), /공제액 계/);
    assert.equal(await evaluate('Boolean(document.getElementById("payroll-comparison-form"))'), true);
    assert.equal(await evaluate(records + '.querySelectorAll("[data-payroll-month]").length'), 0);
    assert.equal(await evaluate('Boolean(document.querySelector(".unified-payslip-table"))'), true);
    assert.equal(await evaluate(modal + '.scrollWidth <= ' + modal + '.clientWidth + 1'), true);

    const field = name => 'document.getElementById("payroll-comparison-form").elements.namedItem(' + JSON.stringify(name) + ')';
    const fill = (name, value) => evaluate('(() => { const field = ' + field(name) + '; field.value = ' +
        JSON.stringify(value) + '; field.dispatchEvent(new Event("input", {bubbles: true})); })()');
    const gap = name => evaluate(field(name) + '.closest("tr").querySelector("[data-compare-gap]").textContent');
    await fill('gross', 3823410);
    await fill('deductions', 379040);
    await fill('net', 3444370);
    await fill('line_overtimeMs', 49.75);
    await fill('line_regularotPay', 773000);
    await fill('line_incomeTax', 170000);
    await fill('line_dormitoryFee', 0);
    assert.deepEqual(await Promise.all(['gross', 'line_overtimeMs', 'line_regularotPay', 'line_incomeTax', 'line_dormitoryFee'].map(gap)),
        ['0', '-0.25', '-1,000', '-1,930', '0']);
    assert.match(await evaluate('document.querySelector("[data-comparison-status]").textContent'), /ကွာခြား|differ|차이/i);
    assert.ok(await evaluate('document.querySelectorAll("[data-group-differences]:not([hidden])").length >= 2'));

    const storage = 'JSON.parse(localStorage.getItem(AndroidBridge.isWebMock ? "dailySalaryTrackerState:basic" : "dailySalaryTrackerState"))';
    await evaluate('document.getElementById("payroll-save-comparison").click()');
    const persisted = await evaluate(storage);
    const comparison = persisted.monthlyExtras.find(row => row.month === '2026-10').payroll;
    assert.equal(comparison.actual.lines.overtimeMs, 49.75);
    assert.equal(comparison.actual.lines.dormitoryFee, 0);
    assert.equal(comparison.grossAdjustment, null);
    assert.equal(await evaluate('window.calculateMonthSalaryData("2026-10").netSalary'), 3444370);

    // Select a synthetic image through the form's real file input and verify IndexedDB persistence.
    for (let attempt = 0; attempt < 20; attempt++) {
        if (await evaluate('Boolean(document.querySelector("#photo-upload-input-1"))')) break;
        await pause(150);
    }
    await evaluate('(async () => { const canvas = document.createElement("canvas"); canvas.width = 80; canvas.height = 110;' +
        'const ctx = canvas.getContext("2d"); ctx.fillStyle = "white"; ctx.fillRect(0, 0, 80, 110);' +
        'ctx.fillStyle = "black"; ctx.fillText("TEST", 10, 15);' +
        'const image = await new Promise(done => canvas.toBlob(done, "image/png"));' +
        'const transfer = new DataTransfer(); transfer.items.add(new File([image], "test-payslip.png", {type: "image/png"}));' +
        'const input = document.getElementById("photo-upload-input-1"); input.files = transfer.files;' +
        'await window.handlePhotoFileSelected("2026-10", 1, input); })()');
    let photo = false;
    for (let attempt = 0; attempt < 30 && !photo; attempt++) {
        photo = await evaluate('!document.getElementById("payroll-view-photo").classList.contains("hidden")');
        if (!photo) await pause(150);
    }
    assert.ok(photo, 'the saved photo is accessible while editing');
    await evaluate('document.getElementById("payroll-view-photo").click()');
    assert.equal(await evaluate('document.getElementById("payslip-photo-lightbox-modal").classList.contains("hidden")'), false);
    await evaluate('document.getElementById("photo-lightbox-zoom-btn").click()');
    assert.equal(await evaluate('document.getElementById("photo-lightbox-img").style.width'), '200%');
    assert.equal(await evaluate(field('line_incomeTax') + '.value'), '170,000');
    await evaluate('document.getElementById("close-photo-lightbox-btn").click()');
    assert.match(await evaluate(modal + '.textContent'), /지급액 계/);
    for(let i=0;i<20;i++){ if(await evaluate('Boolean(document.querySelector("#payslip-photo-slots img"))')) break; await pause(150); }
    assert.equal(await evaluate('Boolean(document.querySelector("#payslip-photo-slots img"))'), true);
    assert.equal(await evaluate('document.querySelector(".factory-payslip-sheet").getBoundingClientRect().left > document.querySelector(".app-payslip-sheet").getBoundingClientRect().left'), true);
    if (!android) { const capture = await send('Page.captureScreenshot', {format:'png'}); writeFileSync('scratch/payslip-side-by-side.png',Buffer.from(capture.result.data,'base64')); }
    assert.equal(await gap('line_incomeTax'), '-1,930');
    assert.equal(await evaluate('document.querySelector("[data-comparison-group=deductions]").open'), true);
    assert.equal(await evaluate('(async () => (await window.PayslipPhotoManager.getPhotos("2026-10")).length)()'), 1);
    await evaluate(restore(persisted));
    if (!android) {
        await send('Page.reload');
        await pause(1500);
        for (let attempt = 0; attempt < 40; attempt++) {
            if (await evaluate('typeof window.calculateMonthSalaryData === "function"')) break;
            await pause(250);
        }
    }
    await evaluate('document.querySelector(".nav-button[data-view=record-view]").click()');
    await evaluate(records + '.querySelector("[data-payslip-month]").click()');
    await evaluate('document.getElementById("payslip-compare-btn").click()');
    assert.equal(await evaluate(field('line_overtimeMs') + '.value'), '49.75');
    assert.equal(await evaluate('(async () => (await window.PayslipPhotoManager.getPhotos("2026-10")).length)()'), 1);
    if (!android) {
        assert.equal(await evaluate(modal + '.scrollWidth <= ' + modal + '.clientWidth + 1'), true);
        await pause(1200);
        const screenshot = await send('Page.captureScreenshot', {format: 'png'});
        writeFileSync('scratch/android-payroll-comparison.png', Buffer.from(screenshot.result.data, 'base64'));
    }
    await evaluate('document.querySelector("[data-comparison-group=settings]").open = true');
    await fill('line_grossAdjustment', 600);
    await fill('grossAdjustment', 1000);
    await evaluate('document.getElementById("payroll-save-comparison").click()');
    assert.equal(await evaluate('window.calculateMonthSalaryData("2026-10").grossPay'), 3824410);
    assert.equal(await gap('line_grossAdjustment'), '-400');
    await evaluate('document.querySelector("#payroll-comparison-form button[value=lock]").click()');
    assert.equal(await evaluate('window.calculateMonthSalaryData("2026-10").locked'), true);
    console.log((android ? 'Android WebView' : '390px browser viewport') + ': original payslip, live differences, separate values, photo storage, and saved comparison passed.');

} finally {
    ws?.close();
    if (chrome) chrome.kill();
    if (server) server.close();
}


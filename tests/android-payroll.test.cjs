const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const payroll = require('../app/src/main/assets/korean-payroll.js');
const table = require('../app/src/main/assets/korean-withholding-table.js');
const androidHtml = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/index.html'), 'utf8');

test('official table includes all 647 brackets and 11 family columns', () => {
    assert.equal(table.length, 647);
    assert.equal(table[0][0], 770);
    assert.equal(table.at(-1)[0], 10000);
    assert.ok(table.every((row, index) => row.length === 12 && (!index || row[0] > table[index - 1][0])));
});

test('October reference computes every deduction and net without a manual override', () => {
    const gross = 3823410;
    const result = payroll.calculate(gross, '2026-10', {
        national_pension: 0, health_insurance: 3.545, long_term_care: 12.95, employment_insurance: 0.9
    });
    assert.deepEqual(result, {
        nationalPension: 0, healthInsurance: 137450, longTermCareInsurance: 18060,
        employmentInsurance: 34410, incomeTax: 171930, localIncomeTax: 17190,
        dormitoryFee: 0, totalDeductions: 379040, taxableWage: 3823410
    });
    assert.equal(gross - result.totalDeductions, 3444370);
});

test('lower-inclusive tax bands use actual monthly taxable pay', () => {
    for (const [wage, expected] of [[500000, 0], [3500000, 127220], [3819999, 169260], [3820000, 171930], [3840000, 174600], [4000000, 195960]]) {
        assert.equal(payroll.calculate(wage, '2026-10', {}).incomeTax, expected, String(wage));
    }
    const result = payroll.calculate(4000000, '2026-10', {}, {
        nonTaxable: 200000, healthBase: 3000000, employmentBase: 2500000, pensionBase: 0
    });
    assert.equal(result.taxableWage, 3800000);
    assert.equal(result.incomeTax, 169260);
    assert.equal(result.healthInsurance, 107850);
    assert.equal(result.employmentInsurance, 22500);
    assert.equal(result.nationalPension, 0);
});

test('family sizes, child credits, payment date and withholding elections are independent', () => {
    const compute = (month, options) => payroll.calculate(3500000, month, {}, options).incomeTax;
    const twoChildren = { familySize: 4, children: 2 };
    assert.equal(compute('2025-12', twoChildren), 20180);
    assert.equal(compute('2026-02', { ...twoChildren, paymentDate: '2026-02-28' }), 20180);
    assert.equal(compute('2026-02', { ...twoChildren, paymentDate: '2026-03-01' }), 3510);
    assert.equal(compute('2026-10', { ...twoChildren, withholdingPercentage: 80 }), 2800);
    assert.equal(compute('2026-10', { ...twoChildren, withholdingPercentage: 120 }), 4210);
    assert.equal(compute('2026-10', { familySize: 6, children: 3 }), 0);
    assert.equal(payroll.calculate(3820000, '2026-10', {}, { familySize: 12 }).incomeTax, 12970);
    assert.equal(payroll.calculate(3500000, '2026-10', {}, { familySize: 11, children: 1 }).incomeTax, 0);
});

test('high-income formulas continue across the appendix thresholds', () => {
    for (const [wage, expected] of [
        [10000000, 1507400], [10000001, 1532400], [14000000, 2904400], [28000000, 8118000],
        [30000000, 8902000], [45000000, 14902000], [87000000, 32542000], [88000000, 32992000]
    ]) {
        assert.equal(payroll.calculate(wage, '2026-10', {}).incomeTax, expected, String(wage));
    }
});

test('insurance honors the payroll year, explicit exemptions and separate pension base', () => {
    assert.equal(payroll.calculate(3000000, '2025-10', {}).healthInsurance, 106350);
    assert.equal(payroll.calculate(3000000, '2026-10', {}).healthInsurance, 107850);
    assert.equal(payroll.calculate(100000, '2025-10', {}).healthInsurance, 9890);
    assert.equal(payroll.calculate(100000, '2026-10', {}).healthInsurance, 10080);
    assert.equal(payroll.calculate(200000000, '2025-10', {}).healthInsurance, 4504170);
    assert.equal(payroll.calculate(200000000, '2026-10', {}).healthInsurance, 4591740);
    const settings = { national_pension: 4.75 };
    assert.equal(payroll.calculate(600000, '2026-10', settings, { pensionBase: 503999 }).nationalPension, 23890);
    assert.equal(payroll.calculate(600000, '2026-06', settings, { pensionBase: 7500000 }).nationalPension, 302570);
    assert.equal(payroll.calculate(600000, '2026-07', settings, { pensionBase: 7500000 }).nationalPension, 313020);
    assert.equal(payroll.calculate(3000000, '2026-10', {}, { healthBase: 0 }).healthInsurance, 0);
    assert.equal(payroll.calculate(3000000, '2026-10', { insurance_rates_explicit: true, health_insurance: 3.545 }).healthInsurance, 106350);
});

test('reconciliation requires all three payslip values, accepts zero and shows actual minus estimate', () => {
    const estimate = { gross: 3823410, deductions: 332825, net: 3490585 };
    const actual = { gross: 3823410, deductions: 379040, net: 3444370 };
    assert.deepEqual(payroll.compare(estimate, actual), {
        differences: { gross: 0, deductions: 46215, net: -46215 }, complete: true, consistent: true, matches: false
    });
    assert.equal(payroll.compare(actual, { ...actual, net: null }).matches, false);
    assert.equal(payroll.compare(actual, { ...actual, net: actual.gross }).consistent, false);
    assert.equal(payroll.compare(actual, actual).matches, true);
    assert.equal(payroll.compare({ gross: 0, deductions: 0, net: 0 }, { gross: 0, deductions: 0, net: 0 }).matches, true);
});

test('factory comparison reports differences by hours, earnings and deductions even when totals match', () => {
    const month = {
        payslip: { baseMs: 28800000, overtimeMs: 5400000, nightMs: 1200000, holidayMs: 0, holidayOvertimeMs: 0,
            regularbasePay: 82560, regularotPay: 23220, nightallowancePay: 1720, holidaybasePay: 0,
            holidayotPay: 0, otherallowancePay: 0, bonusPay: 5000 },
        weeklyHolidaysCount: 4, weeklyHolidayPay: 330240, grossAdjustment: -3000,
        calcDeductions: payroll.calculate(439740, '2026-10', {})
    };
    const entered = {
        baseMs: 8, overtimeMs: 1.25, nightMs: 0.33, grossAdjustment: 0, regularotPay: 22000,
        healthInsurance: 15000, incomeTax: 0, otherDeductions: 123
    };
    const groups = payroll.payslipLines(month, entered);
    const byKey = Object.fromEntries(Object.values(groups).flat().map(row => [row.key, row]));
    assert.equal(byKey.baseMs.difference, 0);
    assert.equal(byKey.overtimeMs.difference, -0.25);
    assert.equal(byKey.nightMs.difference, 0);
    assert.equal(byKey.weeklyHolidaysCount.actual, null);
    assert.equal(byKey.weeklyHolidaysCount.unit, 'days');
    assert.equal(byKey.grossAdjustment.difference, 3000);
    assert.equal(byKey.regularotPay.difference, -1220);
    assert.equal(byKey.bonusPay.difference, null);
    assert.equal(byKey.incomeTax.difference, 0);
    assert.equal(byKey.otherDeductions.difference, 123);
    assert.equal(byKey.healthInsurance.difference, -800);
    assert.deepEqual(payroll.payslipLines(month, JSON.parse(JSON.stringify(entered))), groups);
});

test('Summary card contains inline editable hour inputs and does not contain separate factory panel', () => {
    assert.equal(androidHtml.includes('summary-hour-input'), true);
    assert.equal(androidHtml.includes('summary-diff-badge'), true);
    assert.equal(androidHtml.includes('summary-factory-input-panel'), false);
    assert.equal(androidHtml.includes('summary-toggle-factory-btn'), false);
});

test('Android automatic backup batches saves and discards a pending upload on account change', () => {
    const block = androidHtml.slice(androidHtml.indexOf('        let autoCloudBackupTimer;'), androidHtml.indexOf('        const loadState ='));
    const localWrites = [];
    const cloudWrites = [];
    const timers = new Map();
    let scope = 'user_a';
    let lastTimerId = 0;
    const state = { settings: {}, timeData: [], monthlyExtras: [] };
    const save = vm.runInNewContext(block + '\nsaveState', {
        state, loadedStateStorageKey: 'device', getStateStorageKey: () => 'device',
        localStorage: { setItem: (_key, json) => localWrites.push(JSON.parse(json)) },
        window: { AndroidBridge: {
            getStorageScope: () => scope, isLoggedIn: () => true,
            backupToCloud: json => cloudWrites.push(JSON.parse(json))
        } },
        setTimeout: fn => { timers.set(++lastTimerId, fn); return lastTimerId; },
        clearTimeout: id => timers.delete(id)
    });
    const flush = () => {
        for (const [id, callback] of timers) {
            timers.delete(id);
            callback();
        }
    };

    save();
    state.monthlyExtras.push({ month: '2026-10', payroll: { actual: { gross: 3000000 } } });
    save();
    assert.equal(timers.size, 1);
    flush();
    assert.equal(cloudWrites[0].monthlyExtras[0].payroll.actual.gross, 3000000);

    save();
    scope = 'user_b';
    flush();
    assert.equal(cloudWrites.length, 1);
    save(false);
    scope = 'basic';
    save();
    assert.equal(timers.size, 0);
    assert.equal(localWrites.length, 5);
});

test('Android leave summary counts unique annual leave dates in the displayed year', () => {
    const computation = androidHtml.match(/const totalUsedLeaveDays = [\s\S]*?;/)[0];
    const timeData = [
        { date: '2025-12-30', type: 'paid_leave' },
        { date: '2026-01-01', type: 'paid_public_holiday' },
        { date: '2026-02-03', type: 'paid_leave' },
        { date: '2026-02-03', type: 'paid_leave' },
        { date: '2026-10-07', type: 'paid_leave' },
        { date: '2026-10-08', type: 'unpaid_leave' }
    ];
    assert.equal(vm.runInNewContext(computation + '\ntotalUsedLeaveDays', { state: { timeData }, monthKey: '2026-10' }), 2);
});

test('Entry modal contains custom break time controls and calculation engine respects custom break minutes', () => {
    assert.equal(androidHtml.includes('id="entry-break-control-card"'), true);
    assert.equal(androidHtml.includes('id="entry-break-chips"'), true);
    assert.equal(androidHtml.includes('id="entry-break-input"'), true);
    assert.equal(androidHtml.includes('id="entry-break-reset-btn"'), true);

    const calcFuncCode = androidHtml.slice(
        androidHtml.indexOf('const calculateShiftBreakAndNightHours ='),
        androidHtml.indexOf('window.calculateShiftBreakAndNightHours =')
    );
    const mockState = {
        settings: {
            break_time: '1',
            breaks: {
                lunch_start: '12:00',
                lunch_end: '13:00',
                dinner_start: '18:00',
                dinner_end: '18:30',
                night_snack_start: '00:00',
                night_snack_end: '01:00',
                night_ot_start: '05:00',
                night_ot_end: '05:30'
            }
        }
    };
    const fn = vm.runInNewContext(calcFuncCode + '\ncalculateShiftBreakAndNightHours', {
        state: mockState
    });

    // 08:00 to 17:00 (9 elapsed hours).
    // Default 1 hour lunch break -> 8 hours work (totalBreakMs = 60 mins).
    const defaultShift = fn('2026-11-20', '08:00', '17:00', false, false, null);
    assert.equal(defaultShift.isValid, true);
    assert.equal(defaultShift.totalBreakMs, 60 * 60 * 1000);
    assert.equal(defaultShift.totalDurationMs, 8 * 60 * 60 * 1000);
    assert.equal(defaultShift.baseDurationMs, 8 * 60 * 60 * 1000);
    assert.equal(defaultShift.otDurationMs, 0);

    // Custom 0 break minutes -> 9 hours work (8h base + 1h OT).
    const zeroBreakShift = fn('2026-11-20', '08:00', '17:00', false, false, 0);
    assert.equal(zeroBreakShift.isValid, true);
    assert.equal(zeroBreakShift.totalBreakMs, 0);
    assert.equal(zeroBreakShift.totalDurationMs, 9 * 60 * 60 * 1000);
    assert.equal(zeroBreakShift.baseDurationMs, 8 * 60 * 60 * 1000);
    assert.equal(zeroBreakShift.otDurationMs, 1 * 60 * 60 * 1000);

    // Custom 30 minutes break -> 8.5 hours work (8h base + 0.5h OT).
    const halfHourBreakShift = fn('2026-11-20', '08:00', '17:00', false, false, 30);
    assert.equal(halfHourBreakShift.isValid, true);
    assert.equal(halfHourBreakShift.totalBreakMs, 30 * 60 * 1000);
    assert.equal(halfHourBreakShift.totalDurationMs, 8.5 * 60 * 60 * 1000);
    assert.equal(halfHourBreakShift.baseDurationMs, 8 * 60 * 60 * 1000);
    assert.equal(halfHourBreakShift.otDurationMs, 0.5 * 60 * 60 * 1000);
});

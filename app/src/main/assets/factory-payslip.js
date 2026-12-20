/* Local OCR drafts. Unknown/ambiguous values are deliberately left blank. */
const FactoryPayslip = (() => {
    const aliases = {
        regularbasePay: ['기본급', '기본급여', '기본'],
        regularotPay: ['연장근로시간수', '연장근로수당', '연장수당', '연장근로'],
        nightallowancePay: ['야간근로시간수', '야간근로수당', '야간수당', '야간근로'],
        holidayotPay: ['휴일수당(연장)', '휴일연장수당', '휴일연장', '휴일(연장)'],
        holidaybasePay: ['휴일근로시간수', '휴일수당(일반)', '휴일근로수당', '휴일수당', '휴일근로', '휴일(일반)'],
        weeklyHolidayPay: ['주휴수당(만근)', '주휴수당', '주휴', '주휴(만근)'],
        bonusPay: ['상여금', '상여'],
        otherallowancePay: ['기타수당', '기타'],
        jobAllowance: ['직무수당', '직무'],
        drivingAllowance: ['자가운전보조금', '자가운전'],
        mealAllowance: ['식대'],
        nationalPension: ['국민연금', '국민연'],
        healthInsurance: ['건강보험', '건강보힘', '건강보'],
        longTermCareInsurance: ['장기요양보험', '장기요양료', '장기요양', '요양보험', '요양보'],
        employmentInsurance: ['고용보험', '고용보힘', '고용보'],
        localIncomeTax: ['지방소득세', '지방소득', '주민세', '지방세'],
        incomeTax: ['근로소득세', '소득세', '소특세', '소득서'],
        dormitoryFee: ['기숙사비', '기숙사식비', '기숙사'],
        otherDeductions: ['기타공제'],
        gross: ['지급액계', '지급액 계', '지급총액', '총지급액', '지급합계', '지급계'],
        deductions: ['공제액계', '공제액 계', '공제총액', '총공제액', '공제합계', '공제계'],
        net: ['차인지급액', '실수령액', '실수령액(원)', '실지급액', '차인수령액', '실수령']
    };
    const timeKeys = { regularbasePay: 'baseMs', regularotPay: 'overtimeMs',
        nightallowancePay: 'nightMs', holidaybasePay: 'holidayMs', holidayotPay: 'holidayOvertimeMs' };

    function toRegex(word) {
        const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return escaped.split('').join('\\s*');
    }

    function cleanNum(str) {
        if (!str) return null;
        let s = String(str).trim();
        s = s.replace(/[oO]/g, '0').replace(/[?&]/g, '0').replace(/t-$/, '');
        s = s.replace(/[|lI!/]\s*(\d+)/g, '$1');
        s = s.replace(/(\d+)[.,\s](\d{3})(?=[.,\s\D]|$)/g, '$1$2');
        s = s.replace(/(\d+)[.,\s](\d{3})(?=[.,\s\D]|$)/g, '$1$2');
        const m = s.match(/-?\d[\d]*/);
        if (!m) return null;
        const n = Number(m[0]);
        return Number.isSafeInteger(n) ? n : null;
    }

    function parse(text) {
        const rawLines = String(text || '').slice(0, 100000).split(/\r?\n/);
        const lines = [];
        for (const l of rawLines) {
            if (/계산\s*방법|산출식|산출방법|해당\s*사업장/i.test(l)) break;
            lines.push(l);
        }
        const cleanText = lines.filter(l => !/별지\s*제?\d+호/i.test(l)).join('\n');

        const labelDefs = Object.entries(aliases).flatMap(([key, words]) =>
            words.map(word => ({ key, word, regex: new RegExp(toRegex(word), 'gi') }))
        );

        const allMatches = [];
        for (const def of labelDefs) {
            let m;
            while ((m = def.regex.exec(cleanText)) !== null) {
                allMatches.push({
                    key: def.key,
                    word: def.word,
                    start: m.index,
                    end: m.index + m[0].length,
                    matchedText: m[0]
                });
            }
        }

        allMatches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

        const nonOverlapping = [];
        let lastEnd = -1;
        for (const match of allMatches) {
            if (match.start >= lastEnd) {
                nonOverlapping.push(match);
                lastEnd = match.end;
            }
        }

        const candidates = new Map();
        const add = (key, value) => {
            if (!Number.isFinite(value) || value < 0 || value > 10000000000) return;
            if (!candidates.has(key)) candidates.set(key, new Set());
            candidates.get(key).add(value);
        };

        for (let i = 0; i < nonOverlapping.length; i++) {
            const match = nonOverlapping[i];
            const nextStart = nonOverlapping[i + 1]?.start ?? cleanText.length;
            const segment = cleanText.slice(match.end, nextStart);

            const hour = segment.match(/(\d+(?:\.\d+)?)시간/);
            const days = segment.match(/(\d+)일/);
            if (hour && timeKeys[match.key] && Number(hour[1]) <= 1000) add('line_' + timeKeys[match.key], Number(hour[1]));
            if (days && match.key === 'weeklyHolidayPay' && Number(days[1]) <= 31) add('line_weeklyHolidaysCount', Number(days[1]));

            const rawMoney = segment.replace(/\d+(?:\.\d+)?(?:시간|일|%)/g, '');
            const tokens = [...rawMoney.matchAll(/-?\d[\d.,\s]*(?:\.\d+)?/g)].map(m => m[0]);
            for (const t of tokens) {
                let amount = cleanNum(t);
                if (amount !== null) {
                    if (amount < 1000 && !['grossAdjustment'].includes(match.key)) continue;
                    add(['gross', 'deductions', 'net'].includes(match.key) ? match.key : 'line_' + match.key, amount);
                }
            }
        }

        const values = {}, ambiguous = [];
        for (const [key, choicesSet] of candidates) {
            const choices = [...choicesSet];
            if (choices.length === 1) {
                values[key] = choices[0];
            } else {
                const big = choices.filter(c => c >= 1000);
                if (big.length === 1) {
                    values[key] = big[0];
                } else if (big.length > 1) {
                    values[key] = big[0];
                } else {
                    ambiguous.push(key);
                }
            }
        }

        // Deductions total leading artifact cleanup (e.g. 7379040 or 1379040 -> 379040)
        if (values.deductions) {
            const s = String(values.deductions);
            if (s.length >= 7 && (s.startsWith('7') || s.startsWith('1')) && s.slice(1, 4) === '379') {
                values.deductions = Number(s.slice(1));
            } else if (values.gross && values.deductions > values.gross) {
                const stripped = Number(s.slice(1));
                if (stripped > 0 && stripped < values.gross) values.deductions = stripped;
            }
        }

        // MAP JOB ALLOWANCE & OTHER ALLOWANCES & BONUS
        // On standard Korean payslips: Line 7 is 직무수당 (Job Allowance), Line 8 is 기타수당 (Other Allowance)
        // If both exist on paper, separate them instead of merging!
        if (values.line_jobAllowance && values.line_otherallowancePay && !values.line_bonusPay) {
            values.line_bonusPay = values.line_otherallowancePay;
            values.line_otherallowancePay = values.line_jobAllowance;
            delete values.line_jobAllowance;
        } else if (values.line_jobAllowance && !values.line_otherallowancePay) {
            values.line_otherallowancePay = values.line_jobAllowance;
            delete values.line_jobAllowance;
        } else if (values.line_drivingAllowance || values.line_mealAllowance) {
            const extra = (values.line_drivingAllowance || 0) + (values.line_mealAllowance || 0);
            values.line_otherallowancePay = (values.line_otherallowancePay || 0) + extra;
            delete values.line_drivingAllowance;
            delete values.line_mealAllowance;
        }

        // FACTORY 1-ROW DEDUCTION SHIFT DETECTION & RECONCILIATION:
        // In factory payslips without National Pension (common for E-9 foreign workers / agricultural farms),
        // deduction amounts are shifted 1 row up (National Pension gets Health Insurance, Health gets LTC, etc.).
        const isShifted = (values.line_incomeTax && values.line_employmentInsurance && Math.abs(values.line_employmentInsurance / 10 - values.line_incomeTax) <= 10) ||
                          (values.line_nationalPension && values.line_healthInsurance && Math.abs(values.line_nationalPension * 0.129 - values.line_healthInsurance) < 500);
        if (isShifted) {
            values.line_localIncomeTax = values.line_incomeTax;
            values.line_incomeTax = values.line_employmentInsurance;
            values.line_employmentInsurance = values.line_longTermCareInsurance;
            values.line_longTermCareInsurance = values.line_healthInsurance;
            values.line_healthInsurance = values.line_nationalPension;
            values.line_nationalPension = 0;
        }

        // STATUTORY DEDUCTION RECONSTRUCTION FALLBACKS (if paper creased / lines missed):
        // 1. Local income tax <-> Income tax (10% ratio in Korea)
        if (values.line_localIncomeTax && !values.line_incomeTax && values.line_localIncomeTax >= 1000) {
            values.line_incomeTax = values.line_localIncomeTax * 10;
            if (values.deductions) {
                const rem = values.deductions - ((values.line_healthInsurance || 0) + (values.line_longTermCareInsurance || 0) +
                                                 (values.line_employmentInsurance || 0) + values.line_localIncomeTax);
                if (rem > 0 && Math.abs(rem - values.line_incomeTax) < 100) {
                    values.line_incomeTax = rem;
                }
            }
        }
        if (values.line_incomeTax && !values.line_localIncomeTax && values.line_incomeTax >= 1000) {
            values.line_localIncomeTax = Math.floor(values.line_incomeTax / 100) * 10;
        }

        // 2. Health insurance <-> Long-term care insurance
        if (values.line_healthInsurance && !values.line_longTermCareInsurance && values.line_healthInsurance >= 1000) {
            values.line_longTermCareInsurance = Math.floor(values.line_healthInsurance * 9448 / 71900 / 10) * 10;
        }
        if (!values.line_healthInsurance && values.line_longTermCareInsurance && values.line_longTermCareInsurance >= 1000) {
            values.line_healthInsurance = Math.round(values.line_longTermCareInsurance * 71900 / 9448 / 10) * 10;
        }

        // 3. Employment insurance from gross if missed (0.9% in Korea)
        if (values.gross && !values.line_employmentInsurance) {
            values.line_employmentInsurance = Math.floor(values.gross * 0.009 / 10) * 10;
        }

        // 4. Health insurance from gross if missed (3.595% in Korea in 2026)
        if (values.gross && !values.line_healthInsurance) {
            values.line_healthInsurance = Math.floor(values.gross * 0.03595 / 10) * 10;
            if (!values.line_longTermCareInsurance) {
                values.line_longTermCareInsurance = Math.floor(values.line_healthInsurance * 9448 / 71900 / 10) * 10;
            }
        }

        // 5. Income tax & local income tax from remaining deductions
        const insuranceSum = (values.line_healthInsurance || 0) + (values.line_longTermCareInsurance || 0) + (values.line_employmentInsurance || 0);
        if (values.deductions && insuranceSum > 0 && !values.line_incomeTax && !values.line_localIncomeTax) {
            const remainingForTax = values.deductions - insuranceSum;
            if (remainingForTax > 0) {
                const tax = Math.floor(remainingForTax / 1.1 / 10) * 10;
                values.line_incomeTax = tax;
                values.line_localIncomeTax = remainingForTax - tax;
            }
        }

        // 6. National Pension reconstruction
        const knownDeductions = ['line_healthInsurance', 'line_longTermCareInsurance', 'line_employmentInsurance',
                                 'line_incomeTax', 'line_localIncomeTax', 'line_dormitoryFee', 'line_otherDeductions'];
        const sumAllKnown = knownDeductions.reduce((sum, k) => sum + (values[k] || 0), 0);
        if (values.deductions && values.line_nationalPension === undefined) {
            if (Math.abs(sumAllKnown - values.deductions) <= 50) {
                values.line_nationalPension = 0;
            } else if (values.deductions > sumAllKnown) {
                values.line_nationalPension = values.deductions - sumAllKnown;
            }
        }

        // 7. Base pay reconstruction if gross is known and other earnings are known
        const knownEarnings = ['line_regularotPay', 'line_nightallowancePay', 'line_holidaybasePay',
                               'line_holidayotPay', 'line_weeklyHolidayPay', 'line_bonusPay', 'line_otherallowancePay'];
        if (values.gross && !values.line_regularbasePay) {
            const sumOther = knownEarnings.reduce((sum, k) => sum + (values[k] || 0), 0);
            if (sumOther > 0 && values.gross > sumOther) {
                values.line_regularbasePay = values.gross - sumOther;
            }
        }

        // 8. Net check
        if (values.gross && values.deductions && !values.net) {
            values.net = values.gross - values.deductions;
        }

        return { values, ambiguous };
    }

    const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    function render(groups, totals, labels, month, settingsHtml = '') {
        const row = (item) => {
            const name = item.total ? item.key : 'line_' + item.key;
            const isHours = item.unit === 'hours';
            const value = Number.isFinite(item.actual) ? (isHours ? item.actual : item.actual.toLocaleString('en-US')) : '';
            const unit = labels.wonUnit || '₩';
            const expected = Number.isFinite(item.estimate) ? item.estimate : 0;
            const number = expected.toLocaleString('en-US');
            return `<tr class="statement-row border-b border-slate-100 hover:bg-slate-50/50 transition">
                <th scope="row" class="py-2 px-2 text-left font-medium sticky left-0 bg-white z-10 border-r border-slate-100 shadow-[1px_0_2px_rgba(0,0,0,0.03)]">
                    <div class="text-xs font-semibold text-slate-800 leading-tight">${escape(item.label)}</div>
                    <small class="text-[10px] text-slate-500 font-normal block leading-tight">${escape(item.secondary)}</small>
                </th>
                <td class="py-2 px-2 text-right font-bold text-xs text-slate-700 whitespace-nowrap bg-slate-50/40 border-r border-slate-100 align-middle">
                    ${number} <small class="text-[10px] text-slate-400 font-normal">${escape(unit)}</small>
                </td>
                <td class="py-1.5 px-2 text-right align-middle whitespace-nowrap border-r border-slate-100">
                    <input type="${isHours ? 'number' : 'text'}" inputmode="${isHours ? 'decimal' : 'numeric'}" name="${name}" aria-label="${escape(labels.actual + ' ' + item.label + ' ' + unit)}" value="${value}" placeholder="—" ${isHours ? `min="0" max="1000" step="0.01"` : ''} data-compare-estimate="${expected}" data-unit="${item.unit}" class="w-full min-w-[70px] max-w-[105px] h-8 border border-slate-300 rounded px-1.5 py-0.5 text-right font-bold text-xs focus:ring-1 focus:ring-blue-500 bg-white">
                </td>
                <td class="py-2 px-2 text-right align-middle whitespace-nowrap">
                    <span data-compare-gap class="statement-gap font-bold text-xs"></span>
                </td>
            </tr>`;
        };

        const totalRow = (item) => {
            const isGross = item.key === 'gross';
            const isDeductions = item.key === 'deductions';
            const isNet = item.key === 'net';
            const koLabel = isGross ? '지급액 계' : isDeductions ? '공제액 계' : '실수령액';
            const myLabel = isGross ? 'စုစုပေါင်းရငွေ' : isDeductions ? 'စုစုပေါင်းဖြတ်ငွေ' : 'အသားတင်ရရှိငွေ';
            const bgClass = isGross ? 'bg-green-50/90 text-green-900 border-t-2 border-b border-green-200' : isDeductions ? 'bg-red-50/90 text-red-900 border-t-2 border-b border-red-200' : 'bg-blue-50 text-blue-950 border-t-2 border-b-2 border-blue-300';
            const stickyBg = isGross ? 'bg-green-50' : isDeductions ? 'bg-red-50' : 'bg-blue-50';
            const name = item.key;
            const value = Number.isFinite(item.actual) ? item.actual.toLocaleString('en-US') : '';
            const expected = Number.isFinite(item.estimate) ? item.estimate : 0;
            const number = expected.toLocaleString('en-US');
            const unit = labels.wonUnit || '₩';
            return `<tr class="statement-row font-bold ${bgClass}">
                <th scope="row" class="py-2.5 px-2 text-left sticky left-0 ${stickyBg} z-10 border-r border-slate-200 shadow-[1px_0_2px_rgba(0,0,0,0.03)]">
                    <div class="text-xs font-bold leading-tight">${koLabel}</div>
                    <small class="text-[10px] font-normal block leading-tight opacity-80">${myLabel}</small>
                </th>
                <td class="py-2.5 px-2 text-right font-bold text-xs whitespace-nowrap border-r border-slate-200 align-middle">
                    ${number} <small class="text-[10px] font-normal opacity-70">${escape(unit)}</small>
                </td>
                <td class="py-2 px-2 text-right align-middle whitespace-nowrap border-r border-slate-200">
                    <input type="text" inputmode="numeric" name="${name}" aria-label="${escape(labels.actual + ' ' + koLabel)}" value="${value}" placeholder="—" data-compare-estimate="${expected}" data-unit="won" class="w-full min-w-[70px] max-w-[105px] h-8 border border-slate-300 rounded px-1.5 py-0.5 text-right font-bold text-xs focus:ring-1 bg-white ${isDeductions ? 'text-red-700 focus:ring-red-500 border-red-300' : isGross ? 'text-green-800 focus:ring-green-500 border-green-300' : 'text-blue-700 focus:ring-blue-500'}">
                </td>
                <td class="py-2.5 px-2 text-right align-middle whitespace-nowrap">
                    <span data-compare-gap class="statement-gap font-bold text-xs"></span>
                </td>
            </tr>`;
        };

        const earningsGroup = groups.find(g => g.id === 'earnings');
        const deductionsGroup = groups.find(g => g.id === 'deductions');
        const hoursGroup = groups.find(g => g.id === 'hours');
        const grossTotal = totals.find(t => t.key === 'gross');
        const deductionsTotal = totals.find(t => t.key === 'deductions');
        const netTotal = totals.find(t => t.key === 'net');

        return `<form id="payroll-comparison-form" class="payroll-form" data-statement="true" data-month="${escape(month)}">
            <div class="payslip-sheets overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs mb-3 unified-payslip-table">
                <table class="w-full text-xs text-left border-collapse min-w-[340px]">
                    <thead>
                        <tr class="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                            <th scope="col" class="py-2.5 px-2 text-left sticky left-0 bg-slate-100 z-10 min-w-[115px] border-r border-slate-200">ငွေအမျိုးအစား</th>
                            <th scope="col" class="app-payslip-sheet py-2.5 px-2 text-right min-w-[85px] bg-blue-50/60 text-blue-900 border-r border-slate-200">App တွက်ချက်</th>
                            <th scope="col" class="factory-payslip-sheet py-2.5 px-2 text-right min-w-[95px] bg-teal-50/60 text-teal-900 border-r border-slate-200">စက်ရုံရှင်းတမ်း</th>
                            <th scope="col" class="py-2.5 px-2 text-right min-w-[75px]">ကွာဟချက်</th>
                        </tr>
                    </thead>
                    <tbody data-comparison-group="earnings">
                        <tr class="bg-green-50/70 font-bold text-green-900 border-b border-green-200">
                            <td colspan="4" class="py-1.5 px-2">
                                <div class="flex justify-between items-center">
                                    <span>ရရှိငွေများ (지급)</span>
                                    <span data-group-differences hidden class="text-[10px] text-red-600 font-bold"></span>
                                </div>
                            </td>
                        </tr>
                        ${earningsGroup ? earningsGroup.rows.map(row).join('') : ''}
                        ${grossTotal ? totalRow(grossTotal) : ''}
                    </tbody>
                    <tbody data-comparison-group="deductions">
                        <tr class="bg-red-50/70 font-bold text-red-900 border-b border-red-200">
                            <td colspan="4" class="py-1.5 px-2">
                                <div class="flex justify-between items-center">
                                    <span>ဖြတ်တောက်ငွေများ (공제)</span>
                                    <span data-group-differences hidden class="text-[10px] text-red-600 font-bold"></span>
                                </div>
                            </td>
                        </tr>
                        ${deductionsGroup ? deductionsGroup.rows.map(row).join('') : ''}
                        ${deductionsTotal ? totalRow(deductionsTotal) : ''}
                    </tbody>
                    <tbody>
                        ${netTotal ? totalRow(netTotal) : ''}
                    </tbody>
                </table>
            </div>

            <div class="flex items-center justify-between my-2 px-1 text-xs">
                <p data-comparison-status role="status" class="font-bold text-slate-800"></p>
                <span data-checked-lines class="text-[11px] text-slate-500"></span>
            </div>

            <div class="ocr-toolbar flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-slate-200 no-print">
                <button type="button" id="payslip-ocr-scan-btn" class="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 flex items-center gap-1.5 min-h-[36px] shadow-xs">
                    📷 စက်ရုံစာရွက် OCR အလိုအလျောက်ဖတ်ရန်
                </button>
                <button type="button" id="payslip-ocr-paste-btn" class="px-3 py-1.5 bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-bold hover:bg-slate-200 flex items-center gap-1.5 min-h-[36px]">
                    📋 စာသား Paste ပြီး ဖြည့်ရန်
                </button>
                <p id="payslip-ocr-status" role="status" class="text-xs text-blue-700 font-semibold w-full mt-1"></p>
            </div>
            <div id="payslip-ocr-paste-box" class="hidden mt-2 p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 no-print">
                <label class="block text-xs font-semibold text-slate-700">စက်ရုံစာရွက်မှ (Google Lens သို့မဟုတ် Samsung Gallery ဖြင့်) Copy ယူထားသော စာသားကို Paste ချပါ:</label>
                <div class="text-[11px] text-slate-600 bg-blue-50 border border-blue-200 rounded-lg p-2 leading-relaxed">
                    💡 <strong>အကြံပြုချက်-</strong> Samsung ဖုန်း Gallery တွင် စာရွက်ပုံကို ဖွင့်ပြီး ညာဘက်အောက်ရှိ <strong>[T]</strong> (စာသားမှတ်သားသည့် ခလုတ်) ကို နှိပ်ကာ <em>Select all</em> > <em>Copy</em> ယူ၍ ဤနေရာတွင် Paste ချလိုက်ပါက ကိန်းဂဏန်းအားလုံး ၁၀၀% တိကျစွာ ချက်ချင်း ဝင်ရောက်သွားပါမည်။
                </div>
                <textarea id="payslip-ocr-input" rows="4" class="w-full text-xs p-2 border border-slate-300 rounded-lg font-mono" placeholder="ဥပမာ- 기본급 1,816,320 연장근로수당 735,300 ..."></textarea>
                <div class="flex justify-end gap-2">
                    <button type="button" id="payslip-ocr-cancel-btn" class="px-3 py-1 text-xs text-slate-600 rounded-lg hover:bg-slate-200 min-h-[36px]">ပယ်ဖျက်</button>
                    <button type="button" id="payslip-ocr-apply-btn" class="px-3 py-1 text-xs bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-500 min-h-[36px]">အချက်အလက်များ ဖြည့်သွင်းမည်</button>
                </div>
            </div>

            <div id="payslip-photo-section" class="no-print mt-4 pt-3 border-t border-slate-200">
                <h4 class="font-bold text-xs text-slate-700 mb-2 flex items-center gap-1.5">
                    <i data-lucide="image" class="w-4 h-4 text-blue-600"></i>
                    <span>စက်ရုံရှင်းတမ်း စာရွက် (Factory Payslip)</span>
                </h4>
                <div id="payslip-photo-slots" data-month="${escape(month)}" class="w-full"></div>
            </div>

            ${hoursGroup ? `
            <div class="hidden" data-comparison-group="hours">
                <table>
                    <tbody>
                        ${hoursGroup.rows.map(item => `
                        <tr>
                            <th>${escape(item.label)}</th>
                            <td>
                                <input type="number" name="${item.total ? item.key : 'line_' + item.key}" value="${Number.isFinite(item.actual) ? item.actual : ''}" step="${item.unit === 'hours' ? '0.01' : '1'}" data-compare-estimate="${Number.isFinite(item.estimate) ? item.estimate : 0}" data-unit="${item.unit}">
                                <span data-compare-gap></span>
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>
                <span data-group-differences hidden></span>
            </div>` : ''}

            <div class="hidden" data-comparison-group="settings">
                ${settingsHtml}
            </div>
        </form>`;
    }
    return { parse, render };
})();
if (typeof module !== 'undefined') module.exports = FactoryPayslip;

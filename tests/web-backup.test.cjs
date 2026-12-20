const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync('web_dist/index.html', 'utf8');
const storage = () => {
    const values = new Map();
    return {values, getItem:k=>values.get(k) ?? null, setItem:(k,v)=>values.set(k,String(v)), removeItem:k=>values.delete(k)};
};
function helper(fetch) {
    const localStorage = storage(), sessionStorage = storage();
    localStorage.setItem('web_user_id', 'user-a');
    sessionStorage.setItem('web_google_access_token', 'fake-token');
    sessionStorage.setItem('web_google_token_user_id', 'user-a');
    sessionStorage.setItem('web_google_drive_granted', 'true');
    sessionStorage.setItem('web_google_token_expires_at', Date.now()+3600000);
    const c = vm.createContext({localStorage,sessionStorage,fetch,console:{error(){}},window:{},setTimeout:()=>1,clearTimeout(){}});
    const start = html.indexOf('const GoogleDriveWebHelper =');
    const end = html.indexOf('\n        };',start)+'\n        };'.length;
    vm.runInContext(html.slice(start,end)+'\nthis.helper = GoogleDriveWebHelper;',c);
    return c;
}
const response = (data,status=200) => ({ok:status>=200&&status<300,status,json:async()=>data,text:async()=>typeof data==='string'?data:JSON.stringify(data)});
const restore = c => new Promise((resolve,reject)=>c.helper.restore(resolve,error=>reject(new Error(error))));
test('missing backup performs only GET and never creates a new empty file',async()=>{
    const calls=[];
    const c=helper(async(url,opts)=>{calls.push([url,opts]);return response({files:[]});});
    await assert.rejects(restore(c));
    assert.equal(calls.length,1); assert.equal(calls[0][1].method,undefined);
});
test('Drive 401 clears expired token and never treats the error as a missing file',async()=>{
    let requests=0;
    const c=helper(async()=>{requests++;return response({error:{code:401}},401);});
    await assert.rejects(restore(c));
    assert.equal(requests,1);assert.equal(c.helper.accessToken,null);
    assert.equal(c.sessionStorage.getItem('web_google_access_token'),null);
});
test('Drive 403 is surfaced without creating a file',async()=>{
    let requests=0;
    const c=helper(async()=>{requests++;return response({},403);});
    await assert.rejects(restore(c),/403/); assert.equal(requests,1);
});
test('restore skips a newer empty file and downloads the latest nonempty backup',async()=>{
    const calls=[];
    const backup=JSON.stringify({timeData:[{date:'2026-09-12',type:'regular_base'}],settings:{}});
    const c=helper(async url=>{
        calls.push(url);
        return calls.length===1?response({files:[{id:'empty',size:'0'},{id:'valid',size:'123'}]}):response(backup);
    });
    assert.equal(await restore(c),backup);
    assert.ok(calls[0].includes('orderBy=modifiedTime%20desc'));
    assert.ok(calls[1].includes('/valid?alt=media'));
});
test('empty downloaded content is an error rather than a successful backup event',async()=>{
    let calls=0;
    const c=helper(async()=>++calls===1?response({files:[{id:'a'}]}):response(''));
    await assert.rejects(restore(c));
});
test('account change while downloading rejects the old restore result',async()=>{
    let calls=0;
    const c=helper(async()=>{
        if(++calls===1)return response({files:[{id:'a'}]});
        c.localStorage.setItem('web_user_id','user-b');
        return response(JSON.stringify({timeData:[{date:'2025-02-14'}],settings:{}}));
    });
    await assert.rejects(restore(c));
});
test('expired token requires reauthorization bound to the original account',async()=>{
    const c=helper(async()=>{throw new Error('must not fetch yet');});
    c.sessionStorage.removeItem('web_google_token_expires_at');
    let expected;
    c.helper.initTokenClient=(ok,fail,id)=>{expected=id;fail('needs reauthorization');};
    await assert.rejects(restore(c),/reauthorization/);assert.equal(expected,'user-a');
});
test('a token from another account cannot be used to restore current account data',async()=>{
    const c=helper(async()=>{throw new Error('must not fetch with another account token');});
    c.sessionStorage.setItem('web_google_token_user_id','user-b'); let expected;
    c.helper.initTokenClient=(ok,fail,id)=>{expected=id;fail('reauthorization required');};
    await assert.rejects(restore(c),/reauthorization/); assert.equal(expected,'user-a');
});
test('account switch during backup lookup prevents upload of the previous account salary',async()=>{
    const calls=[];
    const c=helper(async(url,opts)=>{
        calls.push([url,opts]); c.localStorage.setItem('web_user_id','user-b');
        return response({files:[{id:'old-account-file'}]});
    });
    await assert.rejects(new Promise((resolve,reject)=>c.helper.backup('{"private":"salary"}',resolve,message=>reject(new Error(message)))));
    assert.equal(calls.length,1); assert.equal(calls[0][1].method,undefined);
});
test('choosing another Google account during restore does not replace the signed-in identity',async()=>{
    const c=helper(async()=>{throw new Error('no fetch');});
    let config;
    c.google={accounts:{oauth2:{initTokenClient:opts=>{config=opts;return{requestAccessToken(){}};}}}};
    c.window.google=c.google;
    c.helper.fetchUserInfo=(token,ok)=>ok({sub:'user-b'});
    let error;
    c.helper.initTokenClient(()=>{throw new Error('must reject other account');},message=>error=message,'user-a');
    config.callback({access_token:'fake-other-token',expires_in:3600});
    assert.ok(error);assert.equal(c.localStorage.getItem('web_user_id'),'user-a');
    assert.equal(c.helper.accessToken,null);
});
function ui() {
    const localStorage=storage();
    localStorage.setItem('web_logged_in','true');localStorage.setItem('web_login_type','real');localStorage.setItem('web_user_id','user-a');
    const c=vm.createContext({localStorage,window:{AndroidBridge:{isWebMock:true}},state:{timeData:[{date:'2026-10-01',type:'regular_base'}],monthlyExtras:[],settings:{},currentDate:new Date(),viewingYear:2026},applyTranslations(){},toYyyyMmDd:d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),render(){},console});
    const stateStart=html.indexOf('const LEGACY_STATE_STORAGE_KEY =');
    const stateEnd=html.indexOf('// --- FLATPICKR ---',stateStart);
    const restoreStart=html.indexOf('const robustParseAndNormalize =');
    const restoreEnd=html.indexOf('window.onCloudResult =',restoreStart);
    vm.runInContext(html.slice(stateStart,stateEnd)+html.slice(restoreStart,restoreEnd)+'\nthis.apply = applyRestoredBackup; this.key = getStateStorageKey();',c);
    c.localStorage.setItem(c.key,JSON.stringify(c.state));
    return c;
}
test('actual storage → restore → render path restores records and shows their month',()=>{
    const c=ui(),old=c.localStorage.getItem(c.key);
    let rendered;
    c.render=()=>rendered={month:c.state.currentDate.getMonth(),count:c.state.timeData.length};
    assert.equal(c.apply(JSON.stringify({timeData:[{date:'2025-02-14',type:'regular_base'}],settings:{}})),1);
    assert.equal(rendered.month,1);assert.equal(rendered.count,1);assert.equal(c.state.viewingYear,2025);
    assert.equal(c.localStorage.getItem(c.key+':before-restore'),old);
    assert.equal(c.localStorage.getItem('dailySalaryTrackerState:user:user-b'),null);
});
test('malformed, blank and empty-record backups leave existing data unchanged',()=>{
    for(const content of ['', '{', '[]','null','{"settings":null}',JSON.stringify({timeData:[{date:'bad'}],settings:{}}),JSON.stringify({timeData:[],settings:{}})]) {
        const c=ui(),old=c.localStorage.getItem(c.key);
        assert.throws(()=>c.apply(content));
        assert.equal(c.localStorage.getItem(c.key),old);
    }
});
test('render failure rolls back local storage and in-memory records',()=>{
    const c=ui(),old=c.localStorage.getItem(c.key);
    c.render=()=>{throw new Error('render failed');};
    assert.throws(()=>c.apply(JSON.stringify({timeData:[{date:'2025-02-14'}],settings:{}})),/render failed/);
    assert.equal(c.localStorage.getItem(c.key),old);assert.equal(c.state.timeData[0].date,'2026-10-01');
});
test('Basic mode writes only device data even when a previously signed-in account remains',()=>{
    const c=ui(); const accountData=c.localStorage.getItem(c.key);
    c.localStorage.setItem('web_entry_mode','BASIC');
    vm.runInContext('saveState()',c);
    assert.equal(c.localStorage.getItem(c.key),accountData);
    assert.equal(JSON.parse(c.localStorage.getItem('dailySalaryTrackerState:basic')).timeData.length,1);
});
test('account change cannot save the old in-memory salary under the new account',()=>{
    const c=ui(); let reloads=0; c.location={reload(){reloads++;}};
    vm.runInContext('loadState()',c);
    c.localStorage.setItem('web_user_id','user-b');
    vm.runInContext('saveState()',c);
    assert.equal(c.localStorage.getItem('dailySalaryTrackerState:user:user-b'),null);
    assert.equal(reloads,1);
});
test('Drive download → validation → account storage → rendering works together',async()=>{
    const u=ui();let calls=0,rendered=false;
    u.render=()=>{rendered=true;};
    const c=helper(async()=>++calls===1?response({files:[{id:'saved'}]}):response({timeData:[{date:'2025-02-14',type:'regular_base',pay:1000}],settings:{}}));
    await new Promise((resolve,reject)=>c.helper.restore(data=>{
        try{u.apply(data);resolve();}catch(error){reject(error);}
    },error=>reject(new Error(error))));
    assert.equal(calls,2);assert.equal(rendered,true);
    assert.equal(JSON.parse(u.localStorage.getItem(u.key)).timeData[0].pay,1000);
    assert.equal(u.state.currentDate.getFullYear(),2025);
});
test('iPhone manifest and PNG icons have valid sizes and a standalone start URL',()=>{
    const manifest=JSON.parse(fs.readFileSync('web_dist/manifest.webmanifest','utf8'));
    assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'/');
    for(const [file,size] of [['icons/apple-touch-icon.png',180],['icons/icon-192.png',192],['icons/icon-512.png',512]]) {
        const bytes=fs.readFileSync('web_dist/'+file);
        assert.equal(bytes.subarray(1,4).toString(),'PNG');assert.equal(bytes.readUInt32BE(16),size);assert.equal(bytes.readUInt32BE(20),size);
    }
    assert.ok(html.includes('rel="apple-touch-icon"'));
    assert.ok(html.includes('rel="manifest"'));
    assert.ok(fs.readFileSync('web_dist/iphone-install.html','utf8').includes('Add to Home Screen'));
});
test('downloadIfExists returns null when no cloud backup exists without throwing',async()=>{
    const c=helper(async()=>response({files:[]}));
    const data=await new Promise((resolve,reject)=>c.helper.downloadIfExists(resolve,err=>reject(new Error(err))));
    assert.equal(data,null);
});
test('downloadIfExists downloads non-empty cloud backup for auto-sync',async()=>{
    let calls=0;
    const c=helper(async()=>++calls===1?response({files:[{id:'cloud-1',size:'120'}]}):response({timeData:[{date:'2026-11-27',pay:5000}],settings:{lastModified:999}}));
    const data=await new Promise((resolve,reject)=>c.helper.downloadIfExists(resolve,err=>reject(new Error(err))));
    assert.equal(calls,2);
    assert.equal(JSON.parse(data).timeData[0].pay,5000);
});
test('Settings hides manual Google Drive backup buttons and shows clean auto-sync/local vault badges',()=>{
    assert.ok(html.includes('id="cloud-auto-sync-bar"'));
    assert.ok(html.includes('id="basic-local-vault-badge"'));
    assert.ok(html.includes('id="cloud-buttons-group" class="hidden'));
    assert.ok(html.includes('id="auto-backup-container" class="hidden'));
});
test('Basic mode loadState auto-recovers from native local backup copy when localStorage is empty',()=>{
    const u=ui();
    u.localStorage.setItem('web_entry_mode','BASIC');
    const saved=JSON.stringify({timeData:[{date:'2026-12-09',type:'regular_base',pay:90000}],settings:{hourly_rate:10320}});
    const start=html.indexOf('const BASIC_STATE_STORAGE_KEY');
    const end=html.indexOf('const applyRestoredBackup =',start);
    const storage=new Map([['web_entry_mode','BASIC']]);
    const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
    const ctx=vm.createContext({
        window:{AndroidBridge:{isWebMock:true,readLocalBackupCopy:()=>saved}},
        localStorage,
        location:{reload(){}},
        console,
        LEGACY_STATE_STORAGE_KEY:'dailySalaryTrackerState',
        state:{timeData:[],settings:{multipliers:{},breaks:{}},currentDate:new Date(),viewingYear:2026},
        getElement:()=>null,
        setTimeout:()=>1,clearTimeout:()=>{}
    });
    vm.runInContext(html.slice(start,html.indexOf('if (loadedState.settings)',start))+'if(loadedState.timeData){state.timeData=loadedState.timeData;}}catch(e){}}};\nloadState();',ctx);
    assert.equal(ctx.state.timeData.length,1);
    assert.equal(ctx.state.timeData[0].pay,90000);
    assert.ok(storage.get('dailySalaryTrackerState:basic').includes('90000'));
});
function extractMerge(sourceHtml) {
    const start = sourceHtml.indexOf('const getEffectiveSyncTimestamp =');
    const end = sourceHtml.indexOf('const applyMergedSyncState =', start);
    assert.ok(start > 0 && end > start, 'mergeSyncStates block must exist');
    const c = vm.createContext({console});
    vm.runInContext(sourceHtml.slice(start, end) + '\nthis.mergeSyncStates = mergeSyncStates; this.canonicalSyncKey = canonicalSyncKey;', c);
    return c;
}
test('mergeSyncStates preserves newer local December records when upgrading against an older cloud backup without local lastModified', () => {
    const androidHtml = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
    for (const src of [html, androidHtml]) {
        const {mergeSyncStates} = extractMerge(src);
        const local = {
            timeData: [
                {date: '2026-12-01', type: 'regular_base', startTime: '08:00', endTime: '17:00', durationMs: 28800000, pay: 82560},
                {date: '2026-12-02', type: 'regular_base', startTime: '08:00', endTime: '19:00', durationMs: 34200000, pay: 105780}
            ],
            monthlyExtras: [],
            settings: {}
        };
        const olderCloud = {
            timeData: [
                {date: '2026-11-28', type: 'regular_base', startTime: '08:00', endTime: '17:00', durationMs: 28800000, pay: 82560}
            ],
            monthlyExtras: [],
            settings: {lastBackupDate: '2026-11-29T10:00:00.000Z'}
        };
        const merged = mergeSyncStates(local, olderCloud);
        const dates = Array.from(merged.timeData, e => e.date).sort();
        assert.deepEqual(dates, ['2026-11-28', '2026-12-01', '2026-12-02']);
    }
});
test('mergeSyncStates honors explicit deletedDates tombstones and preserves non-deleted days', () => {
    const {mergeSyncStates} = extractMerge(html);
    const local = {
        timeData: [{date: '2026-12-01', type: 'regular_base', pay: 82560}],
        monthlyExtras: [],
        settings: {lastModified: 2000, deletedDates: {'2026-12-02': 2000}}
    };
    const cloud = {
        timeData: [
            {date: '2026-12-01', type: 'regular_base', pay: 82560},
            {date: '2026-12-02', type: 'regular_base', pay: 82560},
            {date: '2026-12-03', type: 'regular_base', pay: 82560}
        ],
        monthlyExtras: [],
        settings: {lastModified: 1000}
    };
    const merged = mergeSyncStates(local, cloud);
    assert.deepEqual(Array.from(merged.timeData, e => e.date).sort(), ['2026-12-01', '2026-12-03']);
});
test('recoverMissingLocalRecords merges lost December entries from before-restore and native backup', () => {
    const localStorage = storage();
    localStorage.setItem('web_logged_in', 'true');
    localStorage.setItem('web_login_type', 'real');
    localStorage.setItem('web_user_id', 'user-a');
    const activeKey = 'dailySalaryTrackerState:user:user-a';
    const novOnly = {timeData: [{date: '2026-11-28', type: 'regular_base', pay: 82560}], monthlyExtras: [], settings: {lastBackupDate: '2026-11-29T00:00:00Z'}};
    const decSnap = {timeData: [{date: '2026-12-01', type: 'regular_base', pay: 82560}, {date: '2026-12-05', type: 'regular_base', pay: 90000}], monthlyExtras: [], settings: {}};
    localStorage.setItem(activeKey, JSON.stringify(novOnly));
    localStorage.setItem(activeKey + ':before-restore', JSON.stringify(decSnap));
    let storedNative = null;
    const c = vm.createContext({
        localStorage,
        window: {AndroidBridge: {isWebMock: true, readLocalBackupCopy: () => '', storeBackupCopy: s => { storedNative = s; }}},
        state: {timeData: [], monthlyExtras: [], settings: {}, currentDate: new Date('2026-11-15T12:00:00'), viewingYear: 2026},
        applyTranslations() {},
        recomputeAllStoredRecords() {},
        showToast() {},
        toYyyyMmDd: d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
        render() {},
        console
    });
    const stateStart = html.indexOf('const LEGACY_STATE_STORAGE_KEY =');
    const stateEnd = html.indexOf('// --- FLATPICKR ---', stateStart);
    const parseStart = html.indexOf('const robustParseAndNormalize =');
    const parseEnd = html.indexOf('const applyRestoredBackup =', parseStart);
    const mergeStart = html.indexOf('const getEffectiveSyncTimestamp =');
    const mergeEnd = html.indexOf('const applyMergedSyncState =', mergeStart);
    const recStart = html.indexOf('const recoverMissingLocalRecords =');
    const recEnd = html.indexOf('const recoverFromLocalVaultIfNeeded =', recStart);
    vm.runInContext(
        html.slice(stateStart, stateEnd) + '\n' +
        html.slice(parseStart, parseEnd) + '\n' +
        html.slice(mergeStart, mergeEnd) + '\n' +
        html.slice(recStart, recEnd) + '\nloadState(); recoverMissingLocalRecords();',
        c
    );
    assert.deepEqual(Array.from(c.state.timeData, e => e.date).sort(), ['2026-11-28', '2026-12-01', '2026-12-05']);
    assert.ok(storedNative && storedNative.includes('2026-12-05'));
});
test('WebApp drive-sync-banner is mounted outside settings-view so users see 1-tap sync on the main screen', () => {
    const bannerIdx = html.indexOf('id="drive-sync-banner"');
    const settingsIdx = html.indexOf('id="settings-view"');
    assert.ok(bannerIdx > 0 && settingsIdx > 0 && bannerIdx < settingsIdx, 'drive-sync-banner must appear before settings-view');
});
test('verifyNoAccidentalDataLoss blocks silent cloud date drops and allows tombstoned deletes', () => {
    const androidHtml = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
    for (const src of [html, androidHtml]) {
        const start = src.indexOf('const getEffectiveSyncTimestamp =');
        const end = src.indexOf('const applyMergedSyncState =', start);
        const c = vm.createContext({console});
        vm.runInContext(src.slice(start, end) + '\nthis.verify = verifyNoAccidentalDataLoss; this.sig = syncEntrySignature;', c);
        const cloud = {
            timeData: [
                {date: '2026-12-08', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560},
                {date: '2026-12-09', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560},
                {date: '2026-12-12', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560}
            ],
            settings: {}
        };
        const staleCandidate = {
            timeData: [{date: '2026-12-08', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560}],
            settings: {}
        };
        const blocked = c.verify(cloud, staleCandidate);
        assert.equal(blocked.ok, false);
        assert.deepEqual(Array.from(blocked.droppedDates), ['2026-12-09', '2026-12-12']);

        const tombstoned = {
            timeData: [
                {date: '2026-12-08', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560},
                {date: '2026-12-12', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560}
            ],
            settings: {deletedDates: {'2026-12-09': 1797000000000}}
        };
        assert.equal(c.verify(cloud, tombstoned).ok, true);

        const s1 = c.sig({date: '2026-12-10', type: 'regular_base', start: '08:00', end: '17:00', durationMs: 28800000, pay: 82560, customBreakMinutes: 60});
        const s2 = c.sig({date: '2026-12-10', type: 'regular_base', start: '09:00', end: '18:00', durationMs: 28800000, pay: 82560, customBreakMinutes: 30});
        assert.notEqual(s1, s2);
    }
});
test('upload lookup prefers existing non-empty backup file over a newer 0-byte duplicate', async () => {
    const calls = [];
    const c = helper(async (url, opts) => {
        calls.push([url, opts]);
        if (calls.length === 1) return response({files: [{id: 'zero-byte', size: '0'}, {id: 'real-file', size: '512'}]});
        return response({id: 'real-file'});
    });
    await new Promise((resolve, reject) => c.helper.backup('{"timeData":[]}', resolve, err => reject(new Error(err))));
    assert.equal(calls.length, 2);
    assert.ok(calls[1][0].includes('/real-file?uploadType=media'));
});
test('WebApp autoBackupToCloud routes through merge-sync instead of blind cloud overwrite', () => {
    const localStorage = storage(), sessionStorage = storage();
    localStorage.setItem('web_logged_in', 'true');
    localStorage.setItem('web_login_type', 'real');
    localStorage.setItem('web_user_id', 'user-a');
    sessionStorage.setItem('web_google_access_token', 'tok');
    sessionStorage.setItem('web_google_token_user_id', 'user-a');
    sessionStorage.setItem('web_google_drive_granted', 'true');
    sessionStorage.setItem('web_google_token_expires_at', String(Date.now() + 3600000));
    let syncRequested = 0, directUploads = 0;
    const c = vm.createContext({
        localStorage, sessionStorage, console,
        document: {documentElement: {classList: {remove() {}}}},
        window: {requestSafeCloudSync() { syncRequested++; }},
        setTimeout: () => 1, clearTimeout() {}, showToast() {}
    });
    const helperStart = html.indexOf('const GoogleDriveWebHelper =');
    const bridgeEnd = html.indexOf('// Keep the Google popup', helperStart);
    vm.runInContext(html.slice(helperStart, bridgeEnd) + '\nthis.GoogleDriveWebHelper = GoogleDriveWebHelper;', c);
    c.GoogleDriveWebHelper.executeBackupUpload = () => { directUploads++; };
    c.window.AndroidBridge.autoBackupToCloud('{"stale":true}');
    assert.equal(syncRequested, 1, 'autoBackupToCloud must route through merge-sync by default');
    assert.equal(directUploads, 0, 'stale autoBackupToCloud must never blindly overwrite Drive');
    c.window.AndroidBridge.autoBackupToCloud('{"merged":true}', true);
    assert.equal(directUploads, 1, 'post-merge upload is permitted when allowDirectAfterMerge is true');
});
test('WebApp saveState persists pendingCloudSync when Drive token is expired and triggers banner', () => {
    const localStorage = storage();
    localStorage.setItem('web_logged_in', 'true');
    localStorage.setItem('web_login_type', 'real');
    localStorage.setItem('web_user_id', 'user-a');
    let bannerShown = false;
    const statusEl = {textContent: ''};
    const c = vm.createContext({
        localStorage, console,
        window: {
            AndroidBridge: {isWebMock: true, isLoggedIn: () => true, getEntryMode: () => 'FULL', storeBackupCopy() {}},
            updateDriveSyncBanner(v) { bannerShown = v; }
        },
        GoogleDriveWebHelper: {hasValidToken: () => false},
        getElement: id => (id === 'auto-backup-status-text' ? statusEl : null),
        location: {reload() {}},
        setTimeout: () => 1, clearTimeout() {},
        state: {timeData: [{date: '2026-12-13', type: 'regular_base', pay: 82560}], monthlyExtras: [], settings: {backup_on_save_enabled: true}}
    });
    const stateStart = html.indexOf('const LEGACY_STATE_STORAGE_KEY =');
    const stateEnd = html.indexOf('const loadState = () => {', stateStart);
    vm.runInContext(html.slice(stateStart, stateEnd) + '\nsaveState();', c);
    assert.ok(localStorage.getItem('dailySalaryTrackerState:user:user-a:pendingCloudSync'), 'pendingCloudSync must be persisted');
    assert.equal(bannerShown, true, 'expired Drive token must surface the top sync banner');
    assert.match(statusEl.textContent, /မတင်ရသေးပါ/);
});
test('startup recomputeAllStoredRecords defaults to local-only save in WebApp and MobileApp', () => {
    const androidHtml = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
    assert.ok(html.includes('const recomputeAllStoredRecords = (allowCloudBackup = false) =>'));
    assert.ok(androidHtml.includes('const recomputeAllStoredRecords = (allowCloudBackup = false) =>'));
});

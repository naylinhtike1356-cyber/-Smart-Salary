# Cloud Sync Discrepancy & Data-Loss Prevention Postmortem — 2026-12-13

## Incident Summary

- **Reported on:** 2026-12-13
- **Symptom:** MobileApp (Android) contained work records through yesterday (2026-12-12), while WebApp (`https://webdist-puce.vercel.app`) was missing records from 2026-12-09 onwards.
- **Data Integrity Impact:** Records remained intact on MobileApp local storage, but WebApp displayed a stale local snapshot from before 2026-12-09 and risked silently overwriting cloud records on any subsequent save.

## Confirmed Root Causes

1. **WebApp OAuth Drive token expires after 1 hour and is session-only (`web_dist/index.html`)**
   - `GoogleDriveWebHelper.accessToken` is stored exclusively in `sessionStorage` and expires in ~3600 seconds (or immediately when the browser/PWA closes).
   - Initial Google sign-in only requested `openid email profile` without `drive.appdata`.
   - When the user reopened WebApp days later (2026-12-13), `hasValidToken()` returned `false`, so `autoSyncFromCloud()` exited immediately without fetching 2026-12-09–12 from Google Drive.
   - Meanwhile, Settings (`#cloud-status-text`) still displayed `"Gmail ဖြင့် ချိတ်ဆက်ထားပြီး အလိုအလျောက် Cloud Sync လုပ်ဆောင်နေပါသည်"`, misleadingly implying sync was active even while stale local data was shown.
   - Any save performed while the Drive token was expired silently skipped `autoBackupToCloud()` without persisting a pending-sync flag.

2. **Blind cloud overwrite without merge-before-upload on both WebApp and MobileApp (`web_dist/index.html`, `app/src/main/assets/index.html`, `MainActivity.kt`, `GoogleDriveHelper.kt`)**
   - `saveState()` debounced 2000ms and called `autoBackupToCloud(json)`, which directly `PATCH` / `update` overwrote `salary_tracker_backup.json` on Google Drive without downloading and merging the current remote file first.
   - If a stale device (e.g. WebApp holding data through Dec 8) triggered `saveState()` (from an edit, setting change, or startup `recomputeAllStoredRecords()`), it could overwrite Drive with stale local state and erase newer Dec 9–12 entries from the cloud.

3. **Startup `recomputeAllStoredRecords()` triggered premature cloud uploads (`web_dist/index.html`, `app/src/main/assets/index.html`)**
   - `recomputeAllStoredRecords()` ran at startup before cloud sync finished (and inside `applyMergedSyncState()`). If any record pay differed, it called `saveState()`, bumping `lastModified = Date.now()` and scheduling a blind upload before cloud data was merged.

4. **MobileApp upload drops and sync-in-flight deadlock (`app/src/main/assets/index.html`, `MainActivity.kt`)**
   - `saveState()` waited 2000ms before uploading and did not persist a `pendingCloudSync` dirty flag in `localStorage`. Closing or backgrounding the phone within 2 seconds of saving—or saving while offline—dropped the upload with no automatic retry when network returned.
   - `MainActivity.triggerAutoCloudSync()` returned early without invoking `window.onAutoCloudSyncResult(false, null)` when `account == null` or within the 10s throttle window, which could leave JS `autoCloudSyncInFlight` stuck `true` indefinitely.
   - MobileApp `saveState()` gated cloud sync on `scope.startsWith('user_')`, which silently skipped cloud backup if `AccountStorage.currentScope()` fell back to `basic` despite `isLoggedIn() === true`.

5. **Duplicate or 0-byte `salary_tracker_backup.json` file mismatch (`GoogleDriveHelper.kt`, `web_dist/index.html`)**
   - `GoogleDriveHelper.uploadBackup()` updated `files[0].id` without preferring a non-empty file, while `downloadBackupIfExists()` preferred the first non-empty file.
   - `GoogleDriveWebHelper.findOrCreateAppDataFile(..., true)` matched a 0-byte file before a non-empty file whenever `createIfMissing === true`.

6. **Incomplete change signature in `syncEntrySignature()` (`web_dist/index.html`, `app/src/main/assets/index.html`)**
   - `syncEntrySignature()` read `e.startTime` / `e.endTime`, while stored entries use `e.start` / `e.end` and `customBreakMinutes`, causing time/break edits with unchanged duration/pay to go undetected during sync diffing.

## Permanent Prevention Invariants Implemented

1. **Merge-Before-Upload Only (Zero Blind Overwrites):**
   - Both WebApp and MobileApp never push raw local state directly over `salary_tracker_backup.json` during auto-sync or save.
   - Every save persists a per-account `pendingCloudSync` flag synchronously in `localStorage` and triggers a full **download → `mergeSyncStates` → anti-loss verification → upload merged union** cycle (`autoSyncFromCloud()`).
2. **Hard Anti-Data-Loss Upload Guard (`verifyNoAccidentalDataLoss`):**
   - Before any merged state is uploaded to Google Drive, code verifies that every work date present in the downloaded cloud backup is either preserved in the merged payload or explicitly listed in `settings.deletedDates` with a valid deletion timestamp. If any date would be unexpectedly dropped, the upload is aborted.
3. **No Premature Cloud Uploads from Startup Recomputation:**
   - `recomputeAllStoredRecords(allowCloudBackup = false)` defaults to local-only saves during startup and inside `applyMergedSyncState()` so it never bumps `lastModified` or triggers a premature upload before cloud merge completes.
4. **Honest Sync Status & Visible Reconnect Banner on WebApp:**
   - When WebApp is signed in but the Google Drive session token has expired, `#drive-sync-banner`, `#cloud-status-text`, and `#auto-backup-status-text` explicitly state that Drive sync is paused/expired and that Mobile updates are not pulled yet—never falsely reporting active sync.
   - One tap on `"အခု Sync လုပ်မည်"` reauthorizes Drive for the same verified account, immediately downloads and merges MobileApp records, and uploads any pending WebApp edits.
5. **Resilient MobileApp Retry & Deadlock Prevention:**
   - Reduced save sync debounce from 2000ms to 800ms, persisted `pendingCloudSync` across restarts, added `online` retry listeners, added a 30-second watchdog for in-flight sync flags, and fixed `MainActivity.triggerAutoCloudSync()` / `autoBackupToCloud()` to always report completion/failure back to WebView JS.
6. **Consistent Non-Empty Drive File Selection:**
   - Both `GoogleDriveHelper.kt` and `GoogleDriveWebHelper` always prefer the newest non-empty `salary_tracker_backup.json` file for both reads and writes, preventing split writes to 0-byte duplicates.
7. **Complete Entry Signature:**
   - `syncEntrySignature()` includes `start`/`startTime`, `end`/`endTime`, and `customBreakMinutes`.

## Safe Recovery Procedure for Existing Diverged Devices

1. Open **MobileApp** (the device with records through 2026-12-12) while online, verify signed-in Gmail in Settings, and tap **"အခု Sync လုပ်မည်"** (`#cloud-sync-now-btn`) so 2026-12-09–12 are confirmed uploaded to Google Drive.
2. Open **WebApp** (`https://webdist-puce.vercel.app/`), sign in with the **same Gmail**, and tap **"အခု Sync လုပ်မည်"** (`#drive-sync-connect-btn` or `#cloud-sync-now-btn`) **before editing anything** so WebApp pulls and merges 2026-12-09–12 from Google Drive.

## Regression Tests Added

See `tests/web-backup.test.cjs`:
- Verifies `verifyNoAccidentalDataLoss` blocks any upload that would silently drop a cloud date without an explicit tombstone.
- Verifies WebApp `autoBackupToCloud` / `saveState` never blindly overwrites newer cloud records (e.g. MobileApp Dec 9–12) when WebApp has stale Dec 1–8 data; instead it merges and preserves all days.
- Verifies WebApp `findOrCreateAppDataFile` prefers a non-empty backup file over a newer 0-byte file on upload.
- Verifies `syncEntrySignature` detects `start`/`end` and `customBreakMinutes` changes.
- Verifies `pendingCloudSync` dirty flag is persisted on save when Drive token is expired and cleared after successful merge-sync.
- Verifies WebApp never shows misleading "active auto-sync" status when Drive token is expired.

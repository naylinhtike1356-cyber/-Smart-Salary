# Web restore and iPhone installation review

Historical status on October 21: local implementation; production and physical iPhone validation pending. See [the November 2 web update](web-login-security-2026-11-02.md) for the current deployed state and remaining real-device/OAuth validation limits.

## Confirmed source defects

- Restore called a find-or-create helper and created an empty remote file when no backup existed.
- Drive file-list and create responses did not check HTTP success. A 401/403 could be treated as an empty result.
- Access tokens in sessionStorage had no expiry check. Reopening an installed web app can require reauthorization.
- loadState reset the calendar to the current month, concealing restored entries from previous months.
- The bridge announced restore success before JSON validation/storage/rendering completed.

## Changes

- Restore performs GET only, prefers the latest nonempty backup, and reports missing/empty/error responses without modifying current records.
- Record token expiry and require the originally signed-in account when reauthorizing. Reject restore results after an account switch.
- Validate restore input, preserve previous local state under the account's `:before-restore` key, and roll back storage/in-memory state on failure.
- Display the latest recorded month if the current month has no restored records; show restored entry count in Settings.
- Add standalone web manifest, branded 180/192/512 PNG icons, iPhone Safari installation guide and Settings link. No service worker or offline availability promise was added.
- `deploy-web.ps1 -Preview` deploys a preview without changing the original alias; normal invocation still targets the existing production project.

## Local checks

Run `node --test tests/web-login.test.cjs tests/web-backup.test.cjs`.
These use mocked Google/Drive responses and actual parsing, account storage, and rendering-call paths. They do not verify Google production configuration or physical Safari rendering.

## Required release validation

1. On a preview origin authorized in Google OAuth, sign in with the account that owns a known backup.
2. Restore that backup and verify dates, amounts, record count and the visible month against the source device.
3. Verify missing backups and cancelled reauthorization leave current records intact.
4. In iPhone Safari, Share → Add to Home Screen → Open as Web App (if offered) → Add. Check the icon and standalone launch.
5. In the installed app, sign in and restore again if Safari's stored state is unavailable there. Verify after closing/reopening and after token expiry.
6. Publish to the original alias only after those checks pass. Keep the source device's data until confirmed.

The production URL could not be inspected in this session: web retrieval returned inaccessible and browser attachment timed out. Real Google Drive account data was not accessed. No production deployment was performed for this change.

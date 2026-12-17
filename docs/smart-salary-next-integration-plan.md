# Smart Salary Next — integration and release gates

## Purpose
This branch is an isolated development line. The existing production WebApp and Android release are not changed by this branch.

## Source baseline
- Android baseline: `feature/android-payslip-ocr-records-20261116`
- This baseline includes on-device Korean ML Kit OCR, review-before-save behavior, payroll line-item comparison, and App-minus-Factory difference calculations.
- Android payroll/OCR regression tests: `tests/android-payroll.test.cjs` and `tests/android-payslip-ocr.test.cjs`.
- The QA workflow runs Node tests and a debug APK build. The debug APK is QA-only and must not be treated as a production update.

## Confirmed Web/Mobile gap
- `app/src/main/assets/index.html` includes the Korean payslip OCR flow and detailed comparison UI.
- `web_dist/index.html` does not contain the same OCR/parser and comparison implementation.
- The Android asset HTML references local scripts `korean-withholding-table.js`, `korean-payroll.js`, and `korean-payslip-ocr.js`; those assets are not currently present in `web_dist/`.
- The Android asset HTML also contains Android-specific version/bridge handling. It must not be copied wholesale into the WebApp without a deliberate browser implementation and tests.
- Current WebApp and Android source version metadata do not match the user-confirmed production versions. Do not use source metadata as proof of live production version.

## Data and account safety requirements
1. Keep the existing Google account identity and Google Drive App Data backup contract. Do not create a second database, OAuth client, or isolated account namespace.
2. Before changing sync behavior, trace both clients' save, upload, download, restore, conflict, and account-switch paths.
3. Treat backup and synchronization as separate capabilities. Do not claim real-time sync until the same record can be verified after a write/read cycle on both clients.
4. Make schema changes additive and backward-compatible. Never delete or overwrite user records during migration.
5. Verify that local payslip photos are preserved/restored independently of JSON state before claiming a complete backup.

## Payroll reconciliation requirements
- Display gross, each earning line, each deduction line, deductions total, and actual net.
- Show per-field differences using one convention: `App − Factory`.
- Keep factory-entered values distinct from calculated values.
- Missing or conflicting OCR values must remain unresolved and be presented for manual review.
- OCR suggestions must never overwrite existing user-entered values or auto-mark a payslip as verified.
- A matching net total alone must not mark every payslip line as verified.

## Release gates
1. Port the payroll/OCR logic into the browser implementation; do not ship the Android HTML as a WebApp substitute.
2. Add browser regression tests for Web/Mobile parity, account isolation, sync, restore, and non-destructive migration.
3. Run Android Node tests and Gradle debug/release builds on the exact release commit.
4. Test both clients against the same test account and confirm records survive restart, sign-out/sign-in, and restore.
5. Verify the production APK signing-certificate SHA-256 against the installed app before allowing an in-place update. Do not publish or distribute an APK signed with a different key as an update.
6. Deploy only from this isolated branch/project after the browser parity tests pass. Do not connect this project to the existing production deployment.
7. Obtain explicit approval before merging to `main`, changing the current production domain, or publishing an Android production release.

## Current status
- Isolated branch created from the Android OCR baseline.
- Android QA workflow branch filter extended to this branch.
- No WebApp source has been replaced or deployed.
- No database, account, backup, or sync configuration has been changed.
- No production APK has been built, signed, or released from this branch.

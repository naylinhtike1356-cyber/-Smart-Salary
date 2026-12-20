# Web login and account isolation update — 2026-11-02

Target: `https://webdist-puce.vercel.app`, Vercel `naylin/web_dist`, project `prj_l4sGH6geD7HZuALGXmSXWTOA7JCR`.

Web version: `web-2026-11-02.1`. Staged production build: `dpl_6WF4ynL5pz8cRCPERDQbGuEhV56T` (`webdist-k3b8ftk9a-naylin.vercel.app`).

Status: promoted to production and explicitly assigned to `webdist-puce.vercel.app`. Public HTML and security headers verified after assignment. The old public alias did not automatically follow promotion, so `deploy-web.ps1` now explicitly updates it after a successful normal production deployment; Preview and Stage do not run that assignment.

## Fixed in this update

- Ignore OAuth and userinfo callbacks after timeout, cancellation, sign out, or a newer sign-in attempt.
- Verify Google identity before saving the returned token; reject missing tokens and invalid expiry values.
- Bind cached Drive tokens to the verified account and granted Drive scope.
- Request profile scopes for sign-in; request Drive App Data permission when Backup/Restore is used. Denied Drive consent leaves the account data intact.
- Cancel Drive file lookup/upload when the account or access token changes during the request.
- Keep Basic Mode writes in the device storage key even if a previously signed-in profile remains.
- Pin the loaded account storage key so an account change cannot save old in-memory salary data under a different account. Reload tabs when account/mode storage changes.
- Sign out immediately, invalidate pending authentication, and return to the mode chooser while retaining saved salary data.
- Route the legacy web login entry point through the same sign-in/error flow.
- Show Facebook/Instagram/WebView users Chrome/Safari instructions and a copyable canonical link. Do not attempt Google OAuth in detected embedded browsers.
- Add popup-compatible COOP and CSP restrictions on object embedding, base URLs, and framing. This CSP does not restrict script sources and is not a complete XSS defense.

## Verification

- `node --test tests/web-login.test.cjs tests/web-backup.test.cjs`: 33 tests passed.
- Tests cover popup refusal/cancellation, missing SDK/token, timeout/retry, late identity callbacks, sign out, denied Drive permissions, cross-account tokens, backup races, Basic/Full storage isolation, restore rollback, and existing backup/iPhone assets.
- Staged HTML returned HTTP 200 and SHA-256 `1fa56c34a12dd8c4811e6b1addfbeea3a8ecd2962a5025d4ecaf8b3866bd4e45`, matching local source.
- Staged responses contain `Cross-Origin-Opener-Policy: same-origin-allow-popups`, the configured CSP, `nosniff`, frame denial, and existing privacy/permission headers.
- The original public URL returned HTTP 200 with the same SHA-256 and web version as the staged/tested build, and all expected security headers.
- Deployment-script syntax and an isolated Vercel command simulation passed; the normal production path explicitly assigns the original alias using the returned build URL.
- Browser automation is disabled in the user's Work settings. Google account sign-in/consent, production OAuth origin configuration, and physical Chrome/Safari behavior have not been verified. The tests simulate Google responses; they do not establish that Google Cloud configuration or a particular user's sign-in succeeds.
- The Android APK is unchanged. This is a web deployment.

## References

- [Google token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model): user gestures, short-lived tokens, incremental scope consent.
- [Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid): authorized JavaScript origins and popup-compatible COOP.
- [Google OAuth policies](https://developers.google.com/identity/protocols/oauth2/policies): embedded user-agent restrictions.

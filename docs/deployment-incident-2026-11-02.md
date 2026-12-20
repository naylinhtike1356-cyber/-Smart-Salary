# Smart Salary production restoration — 2026-11-02

The public URL `https://webdist-puce.vercel.app` incorrectly served VoiceBrainLive 1.6.2 (Build 15).

## Recovery

- Vercel owner: `naylin` (`team_DL04XbV2Wiyt4AsfEPU1SPVb`).
- Salary project: `web_dist` (`prj_l4sGH6geD7HZuALGXmSXWTOA7JCR`).
- Incorrect deployment: `dpl_Hnc6taYwyHPBSQnxuvZvQzYsY7r5`, `webdist-h7kzbomww-naylin.vercel.app`.
- Restored production deployment: `dpl_74Yw5LjFTRC4RJ6d8QKiwfnaUSFh`, `webdist-qclgxylfs-naylin.vercel.app`, created October 22.
- Promoted the existing production build without rebuilding or changing application data.

## Evidence

- Downloaded public HTML before recovery contained the VoiceBrainLive download page.
- Authenticated retrieval of the October 22 deployment contained Smart Salary, with SHA-256 `495f8dd38b726d577deaa2ba115a75160ca4b61a7b7f7189b511d32fef8c26f5`, identical to local `web_dist/index.html`.
- Downloaded public HTML after promotion had the same hash as that restored build.
- Public `release.json` reports Smart Salary 1.1.0, versionCode 2.
- Downloaded public `SmartSalaryTracker.apk` SHA-256: `a5d7404e83f2c6fbac542e07b7afabe17bb3f11789239215cf5dfad58c359ae8`, matching release metadata.

## Cause and prevention

VoiceBrainLive's `web_dist/.vercel/project.json` contains the exact same project and team IDs as SalaryTracker. Its `scripts/publish-release.ps1` deployed that directory directly to production and hardcoded the Salary domain for verification.

SalaryTracker's deploy script now checks website identity, release URL, and APK hash in addition to linked project/team identity.

VoiceBrainLive must use a dedicated Vercel project and domain before its next publication. Its publisher fix is installed: it rejects the Salary project ID and domains, requires an explicit production origin, and propagates deployment failures. The existing incorrect project link remains in place, but this publisher now refuses to use it. Direct manual CLI deployments still require checking the project and domain explicitly.

## Validation

- All 22 existing web login/backup tests passed.
- PowerShell syntax checks passed for both deployment scripts.
- Publisher guard checks rejected a missing origin, the Salary domain, and the Salary project ID before any deployment occurred.
- The installed VoiceBrainLive publisher also rejected the current incorrect Salary project link.
- Original VoiceBrainLive publisher backup: `scratch/voicebrain-publish-release.before.ps1` in SalaryTracker.

# GitHub Direct Release & Signing Keys Guide (Smart Salary Tracker)

ဤမှတ်တမ်းသည် Local စက်ကို မမှီခိုဘဲ GitHub မှတစ်ဆင့် Smart Salary Tracker App ကို တိုက်ရိုက် Build လုပ်ခြင်း၊ Update ထုတ်ခြင်းနှင့် Signing Key များကို လုံခြုံစွာ သိမ်းဆည်းခြင်းအတွက် လမ်းညွှန်ဖြစ်ပါသည်။

---

## 1. လုံခြုံရေးစည်းမျဉ်း (Security Rule)

> **အရေးကြီးသည်:** Android Signing Keystore (`.keystore` / `.jks`), Password များနှင့် Vercel Token များကို Git Repository (Code ဖိုင်များထဲ) သို့ **လုံးဝ Commit/Push မလုပ်ရပါ**။  
> ၎င်းတို့ကို GitHub ၏ **GitHub Actions Secrets** (`Settings -> Secrets and variables -> Actions`) ထဲတွင်သာ သိမ်းဆည်းရပါမည်။

---

## 2. GitHub တွင် သိမ်းဆည်းရမည့် Key / Secrets စာရင်း

Repository: `https://github.com/naylinhtike1356-cyber/-Smart-Salary`  
နေရာ: **GitHub Repo -> Settings -> Secrets and variables -> Actions -> New repository secret**

| Secret Name | တန်ဖိုး / ရှင်းလင်းချက် | မှတ်ချက် |
| :--- | :--- | :--- |
| `ANDROID_KEYSTORE_BASE64` | လက်ရှိ App ကို Sign ထိုးထားသော Keystore ဖိုင် (`C:\Users\nayli\.android\debug.keystore`) ကို Base64 ပြောင်းထားသော စာသား | ရှိပြီးသား App ပေါ် Update တင်နိုင်ရန် ဤ Keystore တစ်ခုတည်းကိုသာ အမြဲသုံးရမည် |
| `ANDROID_KEYSTORE_PASSWORD` | `android` | Keystore password |
| `ANDROID_KEY_ALIAS` | `androiddebugkey` | Key alias |
| `ANDROID_KEY_PASSWORD` | `android` | Key password |
| `VERCEL_TOKEN` *(Optional)* | Vercel Account Token | Web (`webdist-puce.vercel.app`) ကို GitHub မှတိုက်ရိုက် deploy လုပ်လိုပါက သုံးရန် |

### လက်ရှိ App Signing Info (Reference)
- **Application ID:** `com.naylinhtike.salarytracker`
- **Current Version:** `1.2.19` (`versionCode = 22`)
- **Production Web URL:** `https://webdist-puce.vercel.app`
- **Vercel Project ID:** `prj_l4sGH6geD7HZuALGXmSXWTOA7JCR`
- **Vercel Team ID:** `team_DL04XbV2Wiyt4AsfEPU1SPVb`

---

## 3. Local မှ Keystore ကို GitHub Secrets သို့ တိုက်ရိုက်ထည့်သွင်းနည်း (တစ်ကြိမ်သာ)

PowerShell တွင် အောက်ပါအတိုင်း run ပါက GitHub CLI (`gh`) ဖြင့် Secrets များကို လုံခြုံစွာ တိုက်ရိုက်တင်ပေးနိုင်ပါသည်-

```powershell
# 1. GitHub CLI login ဝင်ပါ (တစ်ကြိမ်သာ)
gh auth login

# 2. Keystore ကို Base64 ပြောင်းပြီး GitHub Secret ထဲသို့ တိုက်ရိုက်ထည့်ပါ
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore"))
$b64 | gh secret set ANDROID_KEYSTORE_BASE64 --repo naylinhtike1356-cyber/-Smart-Salary

# 3. ကျန် Signing Secrets များကို ထည့်ပါ
gh secret set ANDROID_KEYSTORE_PASSWORD --body "android" --repo naylinhtike1356-cyber/-Smart-Salary
gh secret set ANDROID_KEY_ALIAS --body "androiddebugkey" --repo naylinhtike1356-cyber/-Smart-Salary
gh secret set ANDROID_KEY_PASSWORD --body "android" --repo naylinhtike1356-cyber/-Smart-Salary
```

---

## 4. နောက်ပိုင်း Local မကြည့်ဘဲ GitHub မှတိုက်ရိုက် App Update ထုတ်နည်း

1. GitHub (သို့မဟုတ် Codespaces / Web Editor) တွင် `app/build.gradle.kts` ၌ `versionCode` နှင့် `versionName` ကို မြှင့်ပြီး `main` branch သို့ commit လုပ်ပါ။
2. GitHub Repository -> **Actions** tab -> **Android Build & Release** workflow ကို ဖွင့်ပါ။
3. **Run workflow** ကို နှိပ်ပါ-
   - `create_release`: `true` ရွေးပါ (GitHub Release အဖြစ် APK တင်လိုပါက)
   - `release_tag`: ဥပမာ `v1.2.20` ဟု ထည့်ပါ
4. Workflow ပြီးဆုံးပါက Signed APK ကို **Artifacts** (`SmartSalaryTracker-release-apk`) သို့မဟုတ် **Releases** မှ တိုက်ရိုက် Download ရယူနိုင်ပါသည်။

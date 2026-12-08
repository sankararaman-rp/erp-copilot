# Bug Report – Login (Admin and Normal user) – final

| | |
|---|---|
| **Application** | ERP Consultant Copilot – https://erp-consultant-copilot.onrender.com |
| **App version tested** | `main` @ e0f297e (login fix BUG-01 in 6d0e132) |
| **Module** | Login – Admin user and Normal user |
| **Test suites** | `tests/login/admin-user/admin-login.spec.ts`, `tests/login/normal-user/user-login.spec.ts` (Playwright 1.65.2) |
| **Browsers** | First run: Chromium, Google Chrome, Safari (WebKit). Final run: Chromium (headed) |
| **Final run** | 08-Dec-2026, 21:06–21:21 (`node scripts/run-all.js --headed`) |
| **Status** | **All bugs closed. 46 / 46 login tests passed.** |

## Final result

| Suite | Total | Passed | Failed | Skipped | HTML report |
|---|---|---|---|---|---|
| Login – Admin | 25 | 25 | 0 | 0 | `test-results/login/admin/report` (`npm run report:admin`) |
| Login – Normal user | 21 | 21 | 0 | 0 | `test-results/login/normal-user/report` (`npm run report:user`) |

Screenshot of every test case: `test-results/login/admin/screenshots/chromium/`, `test-results/login/normal-user/screenshots/chromium/`.

## Summary

| ID | Title | Severity | Priority | Status | Test cases |
|---|---|---|---|---|---|
| BUG-01 | Login error revealed whether an email address has an account | Medium (Security) | High | **Fixed – verified** (app commit 6d0e132; final run 08-Dec-2026) | TC_ADM_09, TC_USR_14 (+ dashboard TC-025) |
| ~~BUG-02~~ | ~~"Keep me signed in" does not keep the admin signed in~~ | – | – | **Withdrawn – not a bug** (see below) | TC_ADM_21 |
| TEST-03 | Test code: the sign-in lockout banner was not read, so TC_ADM_19 / TC_USR_19 wrongly noted "no brute-force protection" | – | – | **Fixed in test code** – confirm in the next run | TC_ADM_19, TC_USR_19 |

---

## BUG-01 – Login error revealed whether an email address has an account (fixed)

| | |
|---|---|
| **Severity** | Medium (Security – account enumeration) |
| **Priority** | High |
| **Test cases** | TC_ADM_09 – Login with unregistered email; TC_USR_14 – Deleted user cannot log in |
| **Status** | **Fixed – verified** |

**Steps to reproduce (original)**
1. Open https://erp-consultant-copilot.onrender.com/#login
2. Enter an email that is **not** registered, e.g. `not.registered@example.com`, and click **Continue with email**.
3. Go back, enter a **registered** email, continue, enter a wrong password and click **Sign in**.

**Expected result:** both cases show the same generic message, so the page does not tell anyone whether an email is registered.

**Actual result (before the fix)**
- Unregistered email: **"We couldn’t find an account with that email."** at the email step; the password step was never shown.
- Registered email + wrong password: **"Incorrect password. 2 attempts left before a 30-second lockout."**

Evidence (before): `evidence/BUG-01-TC_ADM_09-chromium.png`, `-chrome.png`, `-safari.png`.

**Fix (6d0e132):** the email step always continues to the password step (`/check-email` no longer reveals whether the account exists), and a failed sign-in shows **"Incorrect email or password."** for both unknown emails and wrong passwords.

**Verified (final run 08-Dec-2026):**
- TC_ADM_09: an unregistered email reaches the password step and gets the same generic message as a wrong password.
- TC_USR_14: a deleted user gets "Incorrect email or password.", with nothing saying the account is gone.
- Dashboard TC-025: same result, and no `login` audit entry is written.

---

## BUG-02 – Withdrawn (not an application bug)

On re-check, a "Keep me signed in" session **does** survive a browser restart: reopening the browser and opening the site (`/`) lands on the Admin Dashboard. The earlier failure came from the test, which opened the reopened browser directly on the login URL (`/#login`) and reloaded it. The test now opens the site root, as described in TC_ADM_21. TC_ADM_21 passed in the final run.

---

## TEST-03 – Test code: the lockout banner was not read (fixed)

**Not an app bug.** TC_ADM_19 and TC_USR_19 (5 wrong passwords in a row) passed, but noted *"No lockout / cooldown / captcha after 5 wrong passwords – no brute-force protection"*. The messages they recorded were:

| Attempt | Message shown |
|---|---|
| 1 | Incorrect email or password. |
| 2 | Incorrect email or password. |
| 3 | Incorrect email or password. 2 attempts left before a 30-second lockout. |
| 4 | Incorrect email or password. 1 attempt left before a 30-second lockout. |
| 5 | *(nothing read)* |

The app **does** lock sign-in after the 5th wrong password. It shows a separate banner, `data-testid="login-lockout"`: **"Too many failed attempts. Try again in N seconds."** The server also refuses sign-in while locked (`error: 'locked'`). The test only read the email error, password error and error banner, so it saw an empty message on attempt 5.

**Fix (test code, `tests/login/support/config.ts`):** the lockout banner was added to the login error locations (`TEST_IDS.loginLockout`). Attempt 5 now reads the lockout message, the false note goes away, and other login tests now recognise a lockout and wait it out.

**To confirm:** `npx playwright test tests/login --project=chromium --headed --grep "_19 "` – attempt 5 should show "Too many failed attempts. Try again in … seconds." and no "no brute-force protection" note.

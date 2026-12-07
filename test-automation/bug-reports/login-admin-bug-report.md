# Bug Report – Admin Login

| | |
|---|---|
| **Application** | ERP Consultant Copilot – https://erp-consultant-copilot.onrender.com |
| **Module** | Login – Admin user |
| **Test suite** | `tests/login/admin-user/admin-login.spec.ts` (Playwright 1.65.2) |
| **Browsers** | Chromium, Google Chrome, Safari (WebKit) – latest run |
| **Updated** | 07-Dec-2026 |

## Summary

| ID | Title | Severity | Priority | Status | Test case |
|---|---|---|---|---|---|
| BUG-01 | Login error reveals whether an email address has an account | Medium (Security) | High | **Open – confirmed in 3 browsers** | TC_ADM_09 |
| ~~BUG-02~~ | ~~"Keep me signed in" does not keep the admin signed in~~ | – | – | **Withdrawn – not a bug** (see below) | TC_ADM_21 |

---

## BUG-01 – Login error reveals whether an email address has an account

| | |
|---|---|
| **Severity** | Medium (Security – account enumeration) |
| **Priority** | High |
| **Test cases** | TC_ADM_09 – Login with unregistered email; TC_USR_14 – Deleted user cannot log in (a deleted user gets the same "We couldn’t find an account" message instead of the generic error) |
| **Browsers** | Chromium, Google Chrome, Safari (WebKit) – same result in all; the message comes from the app, not the browser |
| **Reproducible** | Always |

**Pre-conditions:** None.

**Steps to reproduce**
1. Open https://erp-consultant-copilot.onrender.com/#login
2. Enter an email that is **not** registered, e.g. `not.registered@example.com`
3. Click **Continue with email**
4. Note the message
5. Go back, enter a **registered** email (e.g. the admin email), click **Continue with email**
6. Enter a wrong password and click **Sign in**
7. Note the message

**Expected result**
Both cases show the **same generic message** (e.g. *"Invalid email or password"*), so the page does not tell anyone whether an email address is registered.

**Actual result**
- Unregistered email (step 4): **"We couldn’t find an account with that email."** shown under the Email field; the password step is never shown.
- Registered email + wrong password (step 7): **"Incorrect password. 2 attempts left before a 30-second lockout."**

Anyone can use the difference to find out which email addresses have accounts (e.g. find the admin's address, then try passwords against it).

**Test failure (Playwright, same in all 3 browsers)**
```
Error: same generic error as a wrong password
Expected: "Incorrect password. 2 attempts left before a 30-second lockout."
Received: "We couldn’t find an account with that email."
```

**Evidence:** `evidence/BUG-01-TC_ADM_09-chromium.png`, `-chrome.png`, `-safari.png`

**Suggested fix**
Do not check whether the account exists at the email step. Always move to the password step, and on a failed sign-in show one generic message for both "unknown email" and "wrong password".

**Tracking in the test suite:** TC_ADM_09 and TC_USR_14 are marked `test.fail()` with a `bug: BUG-01` annotation. It is reported as "expected to fail" until the fix is deployed; after the fix Playwright reports it as an unexpected pass, and the `test.fail()` line is removed.

---

## BUG-02 – Withdrawn (not an application bug)

On re-check, a "Keep me signed in" session **does** survive a browser restart: reopening the browser and opening the site (`/`) lands on the Admin Dashboard. The earlier failure came from the test, which opened the reopened browser directly on the login URL (`/#login`) and reloaded it. The test now opens the site root, as described in TC_ADM_21.

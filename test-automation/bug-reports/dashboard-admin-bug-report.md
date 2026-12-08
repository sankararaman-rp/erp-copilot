# Bug Report – Admin Dashboard (final)

| | |
|---|---|
| **Application** | ERP Consultant Copilot – https://erp-consultant-copilot.onrender.com |
| **App version tested** | `main` @ e0f297e – "Fix DASH-09 overdue rule, DASH-10 rate-limit message, DASH-08 snapshot caching" (on top of 6d0e132 – "Fix dashboard bugs DASH-01 to DASH-08 and login enumeration BUG-01") |
| **Module** | Admin Dashboard (stat tiles, Recent activity, AI Command Center, signal cards) |
| **Test suite** | `tests/dashboard/` – `admin-user`, `security`, `ui` (Playwright 1.65.2) |
| **Browser** | Chromium (headed) |
| **Final run** | 08-Dec-2026, 21:06–21:45 (`node scripts/run-all.js --headed`) – login and dashboard suites |
| **Status** | **All bugs closed. 69 / 69 dashboard tests passed.** |

## Final result

| Suite | Total | Passed | Failed | Skipped |
|---|---|---|---|---|
| Login – Admin | 25 | 25 | 0 | 0 |
| Login – Normal user | 21 | 21 | 0 | 0 |
| **Dashboard** | **69** | **69** | **0** | **0** |

Reports: `test-results/test-summary.md` (combined), `test-results/dashboard/all/report` (HTML, `npm run report:dashboard`). Screenshot of every test case: `test-results/dashboard/<admin-user|security|ui>/screenshots/`.

### Run history

| Run | App version | Passed | Failed | Failed as expected | Skipped |
|---|---|---|---|---|---|
| 1 – first run | before fixes | 51 | 9 | 5 | 4 |
| 2 – 08-Dec 18:40 | 6d0e132 | 61 | 4 (TC-015, 016, 047, 069) | 4 (DASH-09) | 0 |
| 3 – 08-Dec 20:14 (failed cases only) | e0f297e | 13 of 14 | 1 (TC-069) | 0 | 0 |
| 4 – 08-Dec 20:37 (full) | e0f297e | 68 | 1 (TC-049 – test code, TEST-02) | 0 | 0 |
| **5 – 08-Dec 21:06 (final, full)** | **e0f297e** | **69** | **0** | **0** | **0** |

## Bug status

| ID | Title | Severity | Status | Fix | Verified by |
|---|---|---|---|---|---|
| DASH-01 | Logout did not end the session on the server | – | **Withdrawn** (not a bug); logout still verified | – | TC-007 |
| DASH-02 | Briefing was a net-income ranking, not an operations briefing | Major | **Fixed – verified** | 6d0e132 | TC-039, TC-040, TC-043, TC-049 |
| DASH-03 | Ask Copilot gave totals by company instead of a worklist | Major | **Fixed – verified** | 6d0e132 | TC-061, TC-062 |
| DASH-04 | Nova Live never called the AI | Major | **Fixed – verified** | 6d0e132 | TC-044, TC-045, TC-047, TC-064 |
| DASH-05 | No error shown when dashboard data failed to load (tiles showed 0) | Major | **Fixed – verified** | 6d0e132 | TC-019 |
| DASH-06 | Long email overflowed the Recent activity panel | Minor | **Fixed – verified** | 6d0e132 | TC-034 |
| DASH-07 | Briefing generation was not written to the audit log | Medium | **Fixed – verified** | 6d0e132 | TC-053 |
| DASH-08 | Dashboard load time over target (9.4–10.4 s) | Medium | **Closed – fixed and target agreed** (see below) | 6d0e132, e0f297e; target 4.5 s | TC-069 |
| DASH-09 | Overdue counts missed unpaid items past their due date | Major | **Fixed – verified** | e0f297e | TC-055, TC-056, TC-058, TC-059 |
| DASH-10 | Rate limit from the AI shown as "Nova Live couldn’t be reached" | Low | **Fixed – verified** | e0f297e | TC-047 |
| BUG-01 | Login error revealed whether an email has an account | Medium (Security) | **Fixed – verified** | 6d0e132 | TC-025 (+ TC_ADM_09, TC_USR_14 in the login suite) |
| TEST-01 | Test code: admin-page navigation hung after a user was saved | – | **Fixed in test code – verified** | test code | TC-015, TC-016 |
| TEST-02 | Test code: TC-049 still used the old overdue rule | – | **Fixed in test code – verified** | test code | TC-049 |

---

## Verified results (final run)

| Bug | What the final run showed |
|---|---|
| DASH-02 | The operations briefing covers overdue receivables, overdue payables and loss-making companies, matches the cards, updates when the data changes, and says **"No issues found"** when there are none. |
| DASH-03 | Ask Copilot lists overdue invoices and bills by ID, in High / Medium / Low priority order. |
| DASH-04 | The AI (`/api/ai/complete`) is called. When it fails, the app answers with Nova Local, says why, and offers Regenerate. |
| DASH-05 | When data fails to load: an error banner, "—" instead of 0, Recent activity still works, and **Retry** reloads the data. |
| DASH-06 | A long email stays inside the Recent activity panel; the badge and time stay on the same row. |
| DASH-07 | Audit entry: `briefing_generated – Operations briefing: 237 overdue invoices, 174 overdue bills, 7 loss-making companies`, with the admin's email and time. |
| DASH-08 | Load times **3,584 ms, 3,591 ms, 3,571 ms** (were 9.4–10.4 s). No console errors or failed API calls. |
| DASH-09 | Receivables radar **237**, Payables watch **174** (status-only rule gave 200 and 172). An open invoice due yesterday counts, due today / tomorrow does not; paid and voided drop out, partly paid stays. Same result at 23:58 IST. |
| DASH-10 | 429 from the AI: *"Nova Live is busy right now. Wait a minute and try again. This answer comes from Nova Local."*, in italics (no raw markdown), with Regenerate. |
| BUG-01 | An unknown email goes on to the password step and gets the same "Incorrect email or password." as a wrong password. |

---

## DASH-08 – Dashboard load time (closed)

| Reload | Before fixes | 6d0e132 | e0f297e (20:14) | **Final (21:06)** |
|---|---|---|---|---|
| 1 | 10,405 ms | 4,120 ms | 4,093 ms | **3,584 ms** |
| 2 | 10,006 ms | 3,461 ms | 3,714 ms | **3,591 ms** |
| 3 | 9,410 ms | 4,118 ms | 3,779 ms | **3,571 ms** |

- **App fixes:** gzip, parallel data reads, parallel loads after sign-in (6d0e132), and a cached snapshot with an ETag (e0f297e). Load time is down about 65%.
- **Why 3 s was not reached:** on the free Render hosting every request takes 0.4–1.2 s to answer, even a 57-byte error reply. A page load needs about 4 requests one after another, so about 3.2 s is spent on round trips before any app work.
- **Decision (08-Dec-2026):** target set to **4.5 s** for this hosting (test code: `DASH_TIMEOUTS.loadBudget` in `tests/dashboard/support/dashboard-config.ts`). The app was not changed for this.
- **When the app moves to faster hosting:** set `DASHBOARD_LOAD_BUDGET_MS=3000` in `.env` to test the original target again.
- **If 3 s becomes a firm requirement**, these would help: send the dashboard counts with the sign-in response; use `sql-wasm.js` instead of `sql-asm.js`; serve a versioned `app.js` with a long cache time; use a paid instance or a region nearer the users.

Evidence: `evidence/DASH-08-TC-069-chromium.png` (before), `evidence/DASH-08-TC-069-retest-chromium.png` (6d0e132).

---

## DASH-09 – Overdue rule (decision and fix)

**Rule decided 08-Dec-2026:** an invoice or bill is **overdue** when it is **unpaid** (any status except Paid, Void, Cancelled or Draft, so Partially Paid counts) and its **due date is before today** in the business time zone (Asia/Kolkata).

Why: a past-due, unpaid document is overdue whether or not someone updated its status. The data had 37 invoices and 2 bills past due but still "Open" or "Partially Paid", and the status-only rule left them off the cards. The test cases (TC-058, TC-059) state this rule directly.

| Card | Before (status "Overdue" only) | Final |
|---|---|---|
| Receivables radar | 200 | **237** |
| Payables watch | 172 | **174** |

**Fix (e0f297e, `public/js/app.js`):** one shared rule (`overdueSql` with `businessToday()`) used for the signal cards, the AI signals tile, the briefing, the worklists and the audit counts; Ask Copilot prompts now say "unpaid and past their due date"; days overdue are counted from today in IST.

Evidence (before): `evidence/DASH-09-TC-055-chromium.png`, `-TC-056-`, `-TC-058-`, `-TC-059-chromium.png`.

---

## DASH-10 – Rate-limit message (fix)

**Before:** on a 429 the briefing fell back to Nova Local with only *"\_Nova Live couldn’t be reached, so this answer comes from Nova Local.\_"* – no mention of a limit or when to retry, and the underscores were visible.

**Fix (e0f297e):** the fallback note uses the app's own message for the error (`liveErrorCopy(err.code)`); a 429 is mapped to `rate_limited`; `*italics*` are rendered.

| AI failure | Note shown now |
|---|---|
| 429 rate limit | Nova Live is busy right now. Wait a minute and try again. This answer comes from Nova Local. |
| 500 server error | Nova Live couldn’t answer (upstream_error). Try again or switch to Nova Local. This answer comes from Nova Local. |
| Timeout / network | Nova Live couldn’t reach the server. Check your connection and try again. This answer comes from Nova Local. |

Evidence (before): `evidence/DASH-10-TC-047-chromium.png`.

---

## Test-code issues (not app bugs)

| ID | Problem | Fix |
|---|---|---|
| TEST-01 | After a user was saved, the app skips its next data reload for 5 s. The navigation helper opened the dashboard inside that window and waited 90 s for a reload that never came (TC-015, TC-016 timed out). | `tests/dashboard/support/admin-navigation.ts` waits until no load is running and, if no reload comes within 15 s, reloads the page. |
| TEST-02 | TC-049 made "no overdue items" by changing only status "Overdue" to "Paid". Under the new rule, 37 past-due "Open" invoices still counted (card showed 37). | TC-049 now marks every unpaid, past-due document as paid. TC-018 also gives its extra overdue invoices a past due date. |

Other test changes for the fixes: the `test.fail()` markers for DASH-09 were removed; the AI fallback note is recognised by "This answer comes from Nova Local"; `mockSnapshot` fetches the full snapshot (not a cached 304) and serves its changed copy with `no-store`, so the new ETag cache cannot mix test data with real data.

---

## Observations (passed, no bug raised)

| Test | Observation | Suggested action |
|---|---|---|
| TC-005 | The briefing uses the shared AI endpoint `/api/ai/complete`, which normal users may also call. | None if all users are meant to have Nova Live. |
| TC-024 | A wrong password is logged as `login_failed` in the audit log. | Keep if the spec requires it. |
| TC-030 | Recent activity has no "View all" link to the Audit log. | Optional UX improvement. |
| TC-042 | Generating the briefing again opens a new chat; the earlier one stays in its own chat. | None. |
| TC-046 | Offline, the briefing is still answered from the data already in the browser. | None. |
| TC-054 | The server was already awake, so a true cold start was not measured. | Rerun TC-054 after the site has been idle for 15+ minutes. |

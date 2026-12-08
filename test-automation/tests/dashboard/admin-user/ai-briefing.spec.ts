import type { Page } from '@playwright/test';
import { test, expect, observe } from '../support/fixtures';
import { trackPageErrors } from '../../login/support/network';
import { ADMIN } from '../../login/support/test-data';
import { auditAddedSince, auditMark, getSnapshot } from '../support/admin-api';
import type { AdminDashboardPage } from '../support/admin-dashboard.page';
import type { ChatPage } from '../support/chat.page';
import { companyName, isUnpaid, knownValues, lossMakingCompanyIds, todayIn } from '../support/erp-data';
import { AI_BLOCKED, aiFailureShown, expectNoSecretsShown, openPrompt, sendWithAiFault } from '../support/flows';
import { countRequests, mockSnapshot, type AiFault } from '../support/mocks';
import { DASH_PATHS, DASH_TEXT, DASH_TIMEOUTS, SIGNALS } from '../support/dashboard-config';

/**
 * "Generate briefing" opens the chat workspace with the briefing prompt filled in; the
 * admin sends it and the briefing is the chat answer. These tests follow that flow.
 */

const lower = (s: string) => s.toLowerCase();

/** Clicks Generate briefing and checks the chat opened with the briefing prompt. */
async function openBriefing(adminDashboard: AdminDashboardPage, chat: ChatPage): Promise<string> {
  const prompt = await openPrompt(adminDashboard.briefingButton, chat);
  expect(prompt, 'Generate briefing carries the briefing prompt').toMatch(DASH_TEXT.briefingPrompt);
  return prompt;
}

/** Sends the briefing with the AI provider failing as `fault` (Nova Live on). */
const briefingWithAiFault = (page: Page, adminDashboard: AdminDashboardPage, chat: ChatPage, fault: AiFault, timeout?: number) =>
  sendWithAiFault(page, adminDashboard, chat, (d) => d.briefingButton, fault, timeout);

test.describe('Admin Dashboard - AI Briefing', () => {
  test('TC-039 - Generate briefing returns an operations briefing', async ({ adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    await openBriefing(adminDashboard, chat);

    await chat.watchLoadingState();
    const took = await chat.sendAndWait();

    expect(await chat.sawLoading(), 'loading state shown while running (Send turns into Stop)').toBe(true);
    expect(took, `briefing appears within ${DASH_TIMEOUTS.briefingBudget / 1000} s`).toBeLessThan(DASH_TIMEOUTS.briefingBudget);
    const text = await chat.replyTextWithTable();
    expect(
      {
        receivables: DASH_TEXT.receivables.test(text),
        payables: DASH_TEXT.payables.test(text),
        profitability: DASH_TEXT.profitability.test(text),
      },
      `briefing covers receivables, payables and profitability. Briefing: "${text.slice(0, 400)}"`,
    ).toEqual({ receivables: true, payables: true, profitability: true });
  });

  test('TC-040 - Briefing figures match the signal cards', async ({ adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const receivables = await adminDashboard.signalNumber('receivables');
    const payables = await adminDashboard.signalNumber('payables');
    const { tables } = await getSnapshot();
    const lossNames = lossMakingCompanyIds(tables).map((id) => companyName(tables, id));

    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();
    const text = await chat.replyTextWithTable();
    const labels = await chat.replyTableLabels();

    expect.soft(text, `overdue invoices figure (${receivables})`).toMatch(new RegExp(`\\b${receivables}\\b`));
    expect.soft(text, `overdue bills figure (${payables})`).toMatch(new RegExp(`\\b${payables}\\b`));
    expect.soft(lossNames.filter((n) => !text.includes(n)), 'loss-making companies missing from the briefing').toEqual([]);
    const known = knownValues(tables);
    const invented = labels.filter((l) => !/^[\d\s.,%$€£₹+-]*[KMB]?$/.test(l) && !known.has(l));
    expect(invented, 'every name in the briefing exists in ERP Data').toEqual([]);
  });

  test('TC-041 - Rapid clicks send only one request', async ({ page, adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const aiCalls = countRequests(page, /\/api\/ai\/complete/);
    const prompt = await adminDashboard.promptOf(adminDashboard.briefingButton);

    await adminDashboard.briefingButton.evaluate((button: HTMLElement) => {
      for (let i = 0; i < 5; i++) button.click();
    });
    await chat.expectOpenedWith(prompt); // prompt is filled in once, not 5 times
    await chat.sendButton.evaluate((button: HTMLElement) => {
      for (let i = 0; i < 5; i++) button.click();
    });
    await chat.waitForAnswer(1);
    await page.waitForTimeout(2_000); // a duplicate would show up by now

    await expect(chat.userMessages, 'only one briefing request').toHaveCount(1);
    await expect(chat.replies, 'one briefing shown').toHaveCount(1);
    expect(aiCalls.calls, 'at most one AI request').toBeLessThanOrEqual(1);
  });

  test('TC-042 - Regenerate replaces the previous briefing', async ({ page, adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();
    const firstChat = page.url();
    const firstFigures = await chat.answerFigures();

    await adminDashboard.goto();
    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();

    await expect(chat.replies, 'no duplicate briefing blocks').toHaveCount(1);
    if (page.url() !== firstChat) observe('Generating again opens a new chat; the earlier briefing stays in its own chat.');
    expect(await chat.answerFigures(), 'figures stay the same').toEqual(firstFigures);
  });

  test('TC-043 - Briefing reflects data changes', async ({ page, adminDashboard, chat }) => {
    // Counts as the dashboard shows them now, so the test works with the app's overdue rule
    // before and after the DASH-09 fix.
    await adminDashboard.openAsAdmin();
    const receivables = await adminDashboard.signalNumber('receivables');
    const signals = await adminDashboard.tileNumber('aiSignals');
    // Mark 5 invoices as paid (served to this page only). They are overdue under both rules:
    // status "Overdue" and due before today.
    const today = todayIn();
    await mockSnapshot(page, (t) => {
      t.documents
        .filter((d) => d.doc_type === 'Invoice' && lower(String(d.status)) === 'overdue' && String(d.due_date ?? '') < today)
        .slice(0, 5)
        .forEach((d) => (d.status = 'Paid'));
    });

    await adminDashboard.reload();

    expect(await adminDashboard.signalNumber('receivables'), 'Receivables radar').toBe(receivables - 5);
    expect(await adminDashboard.tileNumber('aiSignals'), 'AI signals').toBe(signals - 5);
    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();
    expect(await chat.replyTextWithTable(), `briefing uses ${receivables - 5}`).toMatch(new RegExp(`\\b${receivables - 5}\\b`));
  });

  test('TC-044 - AI provider error shows a friendly message', async ({ page, adminDashboard, chat }) => {
    const aiCalled = await briefingWithAiFault(page, adminDashboard, chat, 'server-error');

    await expectNoSecretsShown(page);
    test.skip(!aiCalled, AI_BLOCKED);
    const failure = await aiFailureShown(chat);
    expect(failure.message, 'clear error message').toMatch(DASH_TEXT.friendlyError);
    await expect(failure.retry, 'retry is possible').toBeVisible();
    await expect(chat.sendButton, 'Send is enabled again').toBeVisible();
  });

  test('TC-045 - Slow AI response times out cleanly', async ({ page, adminDashboard, chat }) => {
    test.setTimeout(2 * DASH_TIMEOUTS.slowAi + 180_000);
    const aiCalled = await briefingWithAiFault(page, adminDashboard, chat, 'slow', DASH_TIMEOUTS.slowAi + 60_000);

    test.skip(!aiCalled, AI_BLOCKED);
    await expect(chat.stopButton, 'no endless spinner').toHaveCount(0);
    const failure = await aiFailureShown(chat);
    expect(failure.message, 'timeout message').toMatch(DASH_TEXT.friendlyError);
    await expect(failure.retry, 'retry is possible').toBeVisible();
  });

  test('TC-046 - Generate briefing while offline', async ({ page, adminDashboard, chat }) => {
    const pageErrors = trackPageErrors(page);
    await adminDashboard.openAsAdmin();
    await openBriefing(adminDashboard, chat);

    await page.context().setOffline(true);
    await chat.sendAndWait().catch(() => {}); // either an answer or an error is fine here
    if (await chat.errorNote.last().isVisible()) {
      await expect(chat.errorNote.last(), 'network error message').toContainText(DASH_TEXT.friendlyError);
    } else {
      observe('Offline: the briefing was still answered (it runs on the company data already loaded in the browser).');
    }
    await expect(page.locator('body'), 'page does not crash').not.toHaveText(/^\s*$/);
    expect(pageErrors, 'no uncaught errors while offline').toEqual([]);

    await page.context().setOffline(false);
    await adminDashboard.goto();
    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();
    await expect(chat.lastReply.getByTestId('error-note'), 'works again once back online').toHaveCount(0);
    expect(await chat.replyText()).not.toBe('');
  });

  test('TC-047 - Rate limit (429) from the AI provider', async ({ page, adminDashboard, chat }) => {
    const aiCalled = await briefingWithAiFault(page, adminDashboard, chat, 'rate-limit');

    await expectNoSecretsShown(page);
    test.skip(!aiCalled, AI_BLOCKED);
    const failure = await aiFailureShown(chat);
    expect(failure.message, 'no raw error JSON').not.toMatch(DASH_TEXT.rawJson);
    expect(failure.message, `says it is a limit and when to retry (shown: "${failure.message}")`).toMatch(DASH_TEXT.rateLimit);
    expect.soft(failure.message, 'no raw markdown marks around the note').not.toMatch(/^[_*]|[_*]$/);
    await expect(failure.retry, 'the user can try again').toBeVisible();
  });

  test('TC-048 - Navigate away while the briefing is generating', async ({ page, adminDashboard, chat }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    await adminDashboard.openAsAdmin();
    await openBriefing(adminDashboard, chat);

    await chat.sendButton.click();
    await page.goto(DASH_PATHS.users);
    await page.goto(DASH_PATHS.dashboard);
    await adminDashboard.waitReady();
    await page.waitForTimeout(3_000);

    expect(pageErrors, 'no crash').toEqual([]);
    expect(consoleErrors, 'no console errors').toEqual([]);
    await expect(adminDashboard.briefingButton, 'dashboard shows a clean state').toBeEnabled();
    for (const key of SIGNALS) await expect(adminDashboard.signal(key)).toBeVisible();
  });

  test('TC-049 - Briefing when there are no signals', async ({ page, adminDashboard, chat }) => {
    const today = todayIn();
    await mockSnapshot(page, (t) => {
      // Nothing overdue: every unpaid invoice / bill past its due date (any status, not only
      // "Overdue" - DASH-09 rule) is marked paid.
      for (const d of t.documents) {
        const pastDue = String(d.due_date ?? '') !== '' && String(d.due_date) < today;
        if (lower(String(d.status)) === 'overdue' || (isUnpaid(d.status) && pastDue)) d.status = 'Paid';
      }
      for (const f of t.financial_statements) f.net_income = Math.abs(Number(f.net_income));
    });
    await adminDashboard.openAsAdmin();

    for (const key of SIGNALS) expect(await adminDashboard.signalNumber(key), `"${key}" card`).toBe(0);
    expect(await adminDashboard.tileNumber('aiSignals')).toBe(0);

    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();
    const text = await chat.replyTextWithTable();
    expect(text, 'does not invent overdue items or losses').not.toMatch(
      /\b[1-9][\d,]*\s+(overdue|loss-making|companies (with|reporting) (a )?(net )?loss)/i,
    );
    expect.soft(text, 'says there are no issues').toMatch(/\bno (overdue|issues?|loss)|\bnone\b|\b0 overdue|all (paid|profitable)/i);
  });

  test('TC-053 - Briefing generation is recorded in the Audit log', async ({ adminDashboard, adminPages, chat }) => {
    await adminDashboard.openAsAdmin();
    const mark = await auditMark();

    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait();

    // The app sends the audit event in the background, so allow it a few seconds to arrive.
    const briefingEntries = async () =>
      (await auditAddedSince(mark, ADMIN.email)).filter((a) => !['login', 'logout', 'login_failed'].includes(a.action));
    await expect
      .poll(async () => (await briefingEntries()).length, { message: 'an Audit log entry for the briefing', timeout: 15_000 })
      .toBeGreaterThan(0);
    const [entry] = await briefingEntries();
    observe(`Audit entry: ${entry.action} - ${entry.detail}`);
    expect(entry.action, 'action names the briefing').toMatch(/briefing/i);

    // Audit log page shows it with the admin email and the time.
    const rows = await adminPages.auditRows(10);
    const row = rows.find((r) => r.Action === entry.action);
    expect(row, `Audit log page lists the briefing (latest rows: ${rows.map((r) => `${r.Action} ${r.Detail}`).join(' | ')})`).toBeTruthy();
    expect(row!.Actor.toLowerCase(), 'with the admin email').toBe(ADMIN.email.toLowerCase());
    expect(row!.Time, 'with the time').not.toBe('');
  });

  test('TC-054 - First briefing after the server has been idle (Render cold start)', async ({ page, loginPage, adminDashboard, chat }) => {
    test.setTimeout(300_000);
    const started = Date.now();
    await loginPage.goto();
    const wake = Date.now() - started;
    observe(
      wake > 15_000
        ? `Server was asleep: sign-in page took ${Math.round(wake / 1000)} s to appear (cold start).`
        : `Server was already awake (${Math.round(wake / 1000)} s); a cold start needs 15+ min idle before this test.`,
    );

    await loginPage.loginAs(ADMIN);
    await adminDashboard.waitReady();
    await openBriefing(adminDashboard, chat);
    await chat.sendAndWait(120_000);

    if (await chat.errorNote.last().isVisible()) {
      await expect(chat.errorNote.last(), 'clear wait / retry message').toContainText(DASH_TEXT.friendlyError);
      await expect(chat.retryButton.last()).toBeVisible();
    } else {
      expect(await chat.replyText(), 'briefing is shown (no silent failure)').not.toBe('');
    }
    await expect(page.locator('body')).not.toHaveText(/^\s*$/);
  });
});

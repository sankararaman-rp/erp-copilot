import { test, expect, observe } from '../support/fixtures';
import { adminSession, getSnapshot, type Row, type Tables } from '../support/admin-api';
import { AdminDashboardPage, seedSession } from '../support/admin-dashboard.page';
import type { ChatPage } from '../support/chat.page';
import {
  addDays,
  appOverdueCount,
  cloneRow,
  companyName,
  documentIdsIn,
  isUnpaid,
  lossMakingCompanyIds,
  specOverdueCount,
  todayIn,
} from '../support/erp-data';
import { AI_BLOCKED, aiFailureShown, expectNoSecretsShown, openPrompt, sendWithAiFault } from '../support/flows';
import { mockSnapshot, workspaceCounts } from '../support/mocks';
import { BUSINESS_TIME_ZONE, DASH_PATHS, DASH_TEXT, type SignalKey } from '../support/dashboard-config';

/**
 * Overdue rule (DASH-09, decided 08-Dec-2026, fixed in app commit e0f297e): an invoice or bill
 * is overdue when it is unpaid (any status except Paid / Void / Cancelled / Draft, so partly
 * paid counts) and its due date is before today in the business time zone.
 */
const DASH_09 = {
  annotation: {
    type: 'retest',
    description:
      'DASH-09 (bug-reports/dashboard-admin-bug-report.md) - overdue = unpaid and due before today; fixed in the app, this test confirms the fix',
  },
};

const lower = (s: unknown) => String(s ?? '').toLowerCase();
const isOverdue = (d: Row) => lower(d.status) === 'overdue';
/** Overdue under the agreed rule (unpaid, due before today) or the app's current rule (status "Overdue"). */
const overdueUnderEitherRule = (d: Row | undefined, today = todayIn()) =>
  !!d && (isOverdue(d) || (isUnpaid(d.status) && String(d.due_date ?? '') !== '' && String(d.due_date) < today));

/** Clicks the card's Ask Copilot, sends the prompt and waits for the answer. Returns the prompt. */
async function askCopilot(dashboard: AdminDashboardPage, chat: ChatPage, key: SignalKey): Promise<string> {
  const prompt = await openPrompt(dashboard.signal(key), chat);
  await chat.sendAndWait();
  return prompt;
}

/** Documents of one type mentioned in the answer, and those of them that are not overdue. */
function mentionedDocuments(text: string, tables: Tables, docType: 'Invoice' | 'Bill') {
  const ids = documentIdsIn(text, tables, docType);
  const notOverdue = ids.filter((id) => !overdueUnderEitherRule(tables.documents.find((d) => d.document_id === id)));
  return { ids, notOverdue };
}

test.describe('Admin Dashboard - Signal Cards & Ask Copilot', () => {
  test('TC-055 - Receivables radar counts overdue invoices', DASH_09, async ({ adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const card = await adminDashboard.signalNumber('receivables');
    const { tables } = await getSnapshot();

    const expected = specOverdueCount(tables, 'Invoice', todayIn());

    expect(
      card,
      `card = unpaid invoices due before today (${expected}); status "Overdue" only would give ${appOverdueCount(tables, 'Invoice')}`,
    ).toBe(expected);
  });

  test('TC-056 - Payables watch counts overdue bills', DASH_09, async ({ adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const card = await adminDashboard.signalNumber('payables');
    const { tables } = await getSnapshot();

    const expected = specOverdueCount(tables, 'Bill', todayIn());

    expect(
      card,
      `card = unpaid bills due before today (${expected}); status "Overdue" only would give ${appOverdueCount(tables, 'Bill')}`,
    ).toBe(expected);
  });

  test('TC-057 - Profitability watch counts companies with a net loss', async ({ adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const card = await adminDashboard.signalNumber('profitability');
    const { tables } = await getSnapshot();

    const lossMaking = lossMakingCompanyIds(tables);

    expect(card, `companies with net income below 0: ${lossMaking.map((id) => companyName(tables, id)).join(', ')}`).toBe(
      lossMaking.length,
    );
  });

  test('TC-058 - Due-date boundary for overdue', DASH_09, async ({ browser, page, adminDashboard }) => {
    const today = todayIn();
    /** Adds three open invoices due yesterday, today and tomorrow (served to the page only). */
    const addBoundaryInvoices = (tables: Tables) => {
      const template = tables.documents.find((d) => d.doc_type === 'Invoice')!;
      for (const [label, offset] of [['yesterday', -1], ['today', 0], ['tomorrow', 1]] as const) {
        tables.documents.push(
          cloneRow(template, { document_id: `PW-DUE-${label}`, status: 'Open', due_date: addDays(today, offset) } as Partial<Row>),
        );
      }
    };

    await adminDashboard.openAsAdmin();
    const before = await adminDashboard.signalNumber('receivables');
    await mockSnapshot(page, addBoundaryInvoices);
    await adminDashboard.reload();
    expect(await adminDashboard.signalNumber('receivables'), 'only the invoice due yesterday is added').toBe(before + 1);

    // Same check with the browser clock at 23:58 IST (the server may run in UTC).
    if (BUSINESS_TIME_ZONE !== 'Asia/Kolkata') {
      observe(`Midnight check is written for IST; skipped for BUSINESS_TIME_ZONE=${BUSINESS_TIME_ZONE}.`);
      return;
    }
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, timezoneId: 'Asia/Kolkata' });
    try {
      const late = await context.newPage();
      await late.clock.install({ time: new Date(`${today}T23:58:00+05:30`) });
      await seedSession(late, await adminSession());
      await mockSnapshot(late, addBoundaryInvoices);
      const lateDashboard = new AdminDashboardPage(late);
      await lateDashboard.goto();
      expect(await lateDashboard.signalNumber('receivables'), 'same result close to midnight IST').toBe(before + 1);
    } finally {
      await context.close();
    }
  });

  test('TC-059 - Paid, partly paid and voided items', DASH_09, async ({ page, adminDashboard }) => {
    await adminDashboard.openAsAdmin();
    const receivables = await adminDashboard.signalNumber('receivables');
    const payables = await adminDashboard.signalNumber('payables');

    const today = todayIn();
    await mockSnapshot(page, (tables) => {
      for (const type of ['Invoice', 'Bill']) {
        // Overdue under both rules (status "Overdue" and due before today), so all three count before the change.
        const [paid, partly, voided] = tables.documents.filter(
          (d) => d.doc_type === type && isOverdue(d) && String(d.due_date ?? '') < today,
        );
        paid.status = 'Paid';
        partly.status = 'Partially Paid';
        voided.status = 'Void';
      }
    });
    await adminDashboard.reload();

    // Fully paid and voided drop out; partly paid stays.
    expect(await adminDashboard.signalNumber('receivables'), 'Receivables: -2 (paid, voided)').toBe(receivables - 2);
    expect(await adminDashboard.signalNumber('payables'), 'Payables: -2 (paid, voided)').toBe(payables - 2);
  });

  test('TC-060 - Company with exactly zero net income', async ({ page, adminDashboard }) => {
    const { tables } = await getSnapshot();
    const target = lossMakingCompanyIds(tables)[0];
    await adminDashboard.openAsAdmin();
    const before = await adminDashboard.signalNumber('profitability');

    await mockSnapshot(page, (t) => {
      for (const f of t.financial_statements) if (f.company_id === target && Number(f.net_income) < 0) f.net_income = 0;
    });
    await adminDashboard.reload();

    expect(
      await adminDashboard.signalNumber('profitability'),
      `${companyName(tables, target)} with net income 0 is not counted`,
    ).toBe(before - 1);
  });

  test('TC-061 - Ask Copilot from Receivables radar', async ({ adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const { tables } = await getSnapshot();

    const prompt = await askCopilot(adminDashboard, chat, 'receivables');
    const text = await chat.replyTextWithTable();

    expect(prompt, 'receivables prompt').toMatch(DASH_TEXT.receivables);
    const { ids, notOverdue } = mentionedDocuments(text, tables, 'Invoice');
    expect(ids.length, `reply lists overdue invoices. Reply: "${text.slice(0, 300)}"`).toBeGreaterThan(0);
    expect(notOverdue, 'every invoice listed is overdue in ERP Data').toEqual([]);
    expect.soft(text, 'reply gives a priority').toMatch(/priority|rank|urgent|high|first/i);
  });

  test('TC-062 - Ask Copilot from Payables watch', async ({ adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const { tables } = await getSnapshot();

    const prompt = await askCopilot(adminDashboard, chat, 'payables');
    const text = await chat.replyTextWithTable();

    expect(prompt, 'payables prompt').toMatch(DASH_TEXT.payables);
    const { ids, notOverdue } = mentionedDocuments(text, tables, 'Bill');
    expect(ids.length, `reply lists overdue bills. Reply: "${text.slice(0, 300)}"`).toBeGreaterThan(0);
    expect(notOverdue, 'every bill listed is overdue in ERP Data').toEqual([]);
  });

  test('TC-063 - Ask Copilot from Profitability watch', async ({ adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const { tables } = await getSnapshot();
    const lossNames = lossMakingCompanyIds(tables).map((id) => companyName(tables, id));

    const prompt = await askCopilot(adminDashboard, chat, 'profitability');
    const text = await chat.replyTextWithTable();

    expect(prompt, 'profitability prompt').toMatch(DASH_TEXT.profitability);
    expect(
      lossNames.filter((name) => !text.includes(name)),
      `reply names all ${lossNames.length} loss-making companies (missing ones listed)`,
    ).toEqual([]);
  });

  test('TC-064 - Ask Copilot when the AI service is down', async ({ page, adminDashboard, chat }) => {
    const aiCalled = await sendWithAiFault(page, adminDashboard, chat, (d) => d.signal('receivables'), 'server-error');

    await expectNoSecretsShown(page);
    await expect(page.locator('body'), 'no blank screen').not.toHaveText(/^\s*$/);
    await expect(chat.userMessages.first(), 'the prompt is kept').toContainText(/Analyze invoices/i);
    test.skip(!aiCalled, AI_BLOCKED);
    const failure = await aiFailureShown(chat);
    expect(failure.message, 'error message').toMatch(DASH_TEXT.friendlyError);
    await expect(failure.retry, 'retry option').toBeVisible();
  });

  test('TC-065 - Ask Copilot updates the Chats tile', async ({ page, adminDashboard, chat }) => {
    await adminDashboard.openAsAdmin();
    const before = await adminDashboard.tileNumber('chats');

    await askCopilot(adminDashboard, chat, 'receivables');
    await page.goto(DASH_PATHS.dashboard);
    await adminDashboard.waitReady();

    const after = await adminDashboard.tileNumber('chats');
    expect([before, before + 1], `Chats tile goes up by 1 (or stays if a chat is reused): ${before} -> ${after}`).toContain(after);
    if (after === before) observe('Ask Copilot reused an existing chat; the Chats tile did not change.');
    expect(after, 'tile matches the chats stored in the workspace').toBe((await workspaceCounts(page)).chats);
  });
});

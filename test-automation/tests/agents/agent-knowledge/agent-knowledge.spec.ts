import fs from 'fs';
import { test, expect, observe, askAgent } from '../support/fixtures';
import { AGENTS_IDS, AGENTS_PATHS, AGENTS_TEXT, AGENTS_TIMEOUTS, LIMITS, SEED_AGENTS } from '../support/agents-config';
import { sizedFile, textFile, type UploadFile } from '../support/agents.page';
import { agentCounts, readWorkspace } from '../support/workspace';

const { acme, globex, initech } = SEED_AGENTS;

/** Minimal files of the sheet's types (contents only need to look like the real format). */
/** A small, valid one-page PDF whose page really shows `text` (the app extracts text from page content streams). */
const PDF = (text: string) => {
  const content = `BT /F1 12 Tf 72 720 Td (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`;
  return Buffer.from(
    [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
      `4 0 obj << /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj`,
      '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
      'trailer << /Root 1 0 R >>',
      '%%EOF',
      '',
    ].join('\n'),
    'latin1',
  );
};
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const fileOf = (name: string, mimeType: string, buffer: Buffer): UploadFile => ({ name, mimeType, buffer });

test.describe('Agent detail - Knowledge', () => {
  // Precondition: Acme opened via Admin console > Agents > Open; Knowledge tab.
  test.beforeEach(async ({ adminAgents, agentDetail }) => {
    agentDetail.session = await adminAgents.openAsAdmin(AGENTS_PATHS.adminAgents);
    await adminAgents.waitReady();
    await adminAgents.openButton(acme.name).click();
    await agentDetail.waitReady();
    await agentDetail.selectTab('knowledge');
  });

  test.describe('Listing', () => {
    test('KN-01 - Documents list', async ({ page, agentDetail }) => {
      await expect(agentDetail.docRows, 'all 5 documents listed').toHaveCount(acme.docs);
      const headers = (await agentDetail.docTable.locator('thead th').allInnerTexts()).map((h) => h.trim());

      for (const row of await agentDetail.docRows.all()) {
        await expect(row.getByTestId(AGENTS_IDS.docName), 'name').not.toBeEmpty();
        await expect(row.getByTestId(AGENTS_IDS.docType), 'type').toHaveText(/^(TXT|CSV|MD|JSON|PDF|DOCX|XLSX)$/);
        await expect(row.getByTestId(AGENTS_IDS.docSize), 'size').toHaveText(/\d+(\.\d+)? (B|KB|MB)/);
        await expect(row.locator('td').nth(headers.indexOf('Added')), 'upload date').toHaveText(/ago|just now|\d/i);
      }
      expect(headers.some((h) => /status/i.test(h)) || (await page.getByText(/indexed/i).count()) > 0, "status column (e.g. 'Indexed')").toBe(true);
    });
  });

  test.describe('Upload', () => {
    test('KN-02 - Upload a valid document', async ({ agentDetail, adminAgents }) => {
      const passagesBefore = await (async () => {
        await agentDetail.selectTab('overview');
        const n = await agentDetail.statNumber(AGENTS_IDS.statPassages);
        await agentDetail.selectTab('knowledge');
        return n;
      })();

      // ~1 MB PDF with readable text: "Petty Cash maps to 10100 Petty Cash" etc.
      const coa = PDF('Acme chart of accounts. Petty Cash maps to NetSuite account 10100 Petty Cash. Business Bank Account maps to 10200 Operating Bank.');
      await agentDetail.upload([fileOf('Acme_COA.pdf', 'application/pdf', Buffer.concat([coa, Buffer.alloc(1_000_000 - coa.length, 0x20)]))]);

      await expect(agentDetail.docRow('Acme_COA.pdf'), 'listed (indexed)').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.kbCount, 'badge 5 -> 6').toHaveText('6');
      await agentDetail.selectTab('overview');
      await expect(agentDetail.stat(AGENTS_IDS.statDocs), 'Overview Documents 6').toHaveText('6');
      expect(await agentDetail.statNumber(AGENTS_IDS.statPassages), 'passages increase').toBeGreaterThan(passagesBefore);
      await adminAgents.open();
      expect((await adminAgents.rowFor(acme.name)).documents, 'admin Documents 6').toBe('6');
    });

    test('KN-03 - Upload every supported file type', async ({ agentDetail }) => {
      const files: UploadFile[] = [
        fileOf('pw_type_check.pdf', 'application/pdf', PDF('PDF type check')),
        fileOf('pw_type_check.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.concat([ZIP_MAGIC, Buffer.from('docx')])),
        fileOf('pw_type_check.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.concat([ZIP_MAGIC, Buffer.from('xlsx')])),
        textFile('pw_type_check.csv', 'Zoho Account,NetSuite Account\nPetty Cash,10100 Petty Cash', 'text/csv'),
        textFile('pw_type_check.txt', 'Plain text type check for the knowledge base.'),
        textFile('pw_type_check.md', '# Markdown type check\n\nUsed by the automated tests.', 'text/markdown'),
      ];
      for (const file of files) {
        await agentDetail.upload([file]);
        await expect.soft(agentDetail.docRow(file.name), `${file.name.split('.').pop()!.toUpperCase()} uploads and indexes`).toBeVisible({
          timeout: AGENTS_TIMEOUTS.ui,
        });
      }
      observe(`The app's upload accepts ${LIMITS.allowedTypes.join(', ')}; the sheet also lists PDF, DOCX and XLSX.`);
    });

    test('KN-04 - Upload multiple files at once', async ({ agentDetail }) => {
      const before = Number(await agentDetail.docCount.innerText());

      await agentDetail.upload([
        textFile('pw_multi_1.txt', 'First of three files uploaded together.'),
        textFile('pw_multi_2.csv', 'Field,Value\nTerms,Net 30', 'text/csv'),
        textFile('pw_multi_3.md', '# Third file\n\nUploaded together with two others.', 'text/markdown'),
      ]);

      await expect(agentDetail.toast(/uploaded 3 documents/i)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.docCount, 'count +3').toHaveText(String(before + 3));
      for (const name of ['pw_multi_1.txt', 'pw_multi_2.csv', 'pw_multi_3.md']) await expect(agentDetail.docRow(name)).toBeVisible();
    });

    test('KN-05 - Drag and drop upload', async ({ agentDetail }) => {
      const before = Number(await agentDetail.docCount.innerText());

      await agentDetail.dropFiles([textFile('pw_dropped.txt', 'This file was dropped on the upload area.')]);

      await expect(agentDetail.docRow('pw_dropped.txt'), 'uploads same as Browse').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.docCount).toHaveText(String(before + 1));
    });

    test('KN-06 - Unsupported file type', async ({ agentDetail }) => {
      const before = Number(await agentDetail.docCount.innerText());

      for (const file of [fileOf('setup.exe', 'application/octet-stream', Buffer.from('MZ fake exe')), fileOf('archive.zip', 'application/zip', ZIP_MAGIC)]) {
        await agentDetail.upload([file]);
        const error = agentDetail.toasts.getByText(file.name);
        await expect(error, `${file.name}: validation error`).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
        await expect(error, 'names the allowed types').toContainText(/\.txt|\.csv|\.md|\.json/);
        await expect(agentDetail.docRow(file.name), `${file.name} not added`).toHaveCount(0);
      }
      await expect(agentDetail.docCount).toHaveText(String(before));
    });

    test('KN-07 - File larger than size limit', async ({ agentDetail }, testInfo) => {
      const before = Number(await agentDetail.docCount.innerText());

      // Over the app's 1 MB limit, in a type it accepts
      await agentDetail.upload([sizedFile('pw_too_large.csv', LIMITS.maxFileBytes + 1024, 'text/csv')]);
      await expect(agentDetail.toasts.getByText('pw_too_large.csv'), 'error states the size limit').toContainText(AGENTS_TEXT.tooLarge, {
        timeout: AGENTS_TIMEOUTS.ui,
      });

      // The sheet's 60 MB PDF (written to disk: too big to pass from memory)
      const bigPdf = testInfo.outputPath('big_60mb.pdf');
      fs.mkdirSync(testInfo.outputDir, { recursive: true });
      fs.writeFileSync(bigPdf, Buffer.concat([PDF('large'), Buffer.alloc(60 * 1024 * 1024, 0x20)]));
      await agentDetail.fileInput.setInputFiles(bigPdf);
      await expect(agentDetail.toasts.getByText('big_60mb.pdf'), '60 MB PDF: error').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect.soft(agentDetail.toasts.getByText('big_60mb.pdf'), '60 MB PDF: error states the size limit').toContainText(AGENTS_TEXT.tooLarge);

      await expect(agentDetail.docCount, 'files not added').toHaveText(String(before));
    });

    test('KN-08 - Empty (0 KB) file', async ({ agentDetail }) => {
      const before = Number(await agentDetail.docCount.innerText());

      await agentDetail.upload([textFile('empty.txt', '')]);

      await expect(agentDetail.toasts.getByText('empty.txt'), 'error').toContainText(AGENTS_TEXT.emptyFile, { timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.docRow('empty.txt'), 'file not added').toHaveCount(0);
      await expect(agentDetail.docCount).toHaveText(String(before));
    });

    test('KN-09 - Corrupted or password-protected PDF', async ({ agentDetail }) => {
      await agentDetail.selectTab('overview');
      const passages = await agentDetail.statNumber(AGENTS_IDS.statPassages);
      await agentDetail.selectTab('knowledge');

      for (const file of [
        fileOf('corrupt.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n\x00\x01garbage-without-objects')),
        fileOf('locked.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF')),
      ]) {
        await agentDetail.upload([file]);
        const failed = agentDetail.toasts.getByText(file.name).or(agentDetail.docRow(file.name).getByText(/failed|error/i));
        await expect(failed, `${file.name}: failed status with reason`).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      }

      await agentDetail.selectTab('overview');
      expect(await agentDetail.statNumber(AGENTS_IDS.statPassages), 'not counted in passages').toBe(passages);
    });

    test('KN-10 - Scanned image-only PDF', async ({ agentDetail }) => {
      await agentDetail.upload([fileOf('scan.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF'))]);

      const row = agentDetail.docRow('scan.pdf');
      const warning = agentDetail.toasts.getByText(/no text|couldn.t extract|scan\.pdf/i).or(row.getByTestId(AGENTS_IDS.docChunks).filter({ hasText: /^0$/ }));
      await expect(warning, "0 passages / 'no text extracted' warning").toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
    });

    test('KN-11 - Duplicate file name', async ({ page, agentDetail }) => {
      // The sheet re-uploads Acme_COA.pdf; an existing Acme document name is used (PDF is not an accepted type).
      const existing = 'chart_of_accounts_mapping.csv';
      const before = await agentCounts(page, acme.id);

      await agentDetail.upload([textFile(existing, 'Zoho Account,NetSuite Account\nPetty Cash,10100 Petty Cash', 'text/csv')]);

      await expect(agentDetail.toasts.getByText(existing), 'warning / replace option').toContainText(AGENTS_TEXT.duplicateFile, {
        timeout: AGENTS_TIMEOUTS.ui,
      });
      await expect(agentDetail.docRow(existing), 'no silent duplicate').toHaveCount(1);
      expect((await agentCounts(page, acme.id)).docs).toBe(before.docs);
    });

    test('KN-12 - Long / special-character file name', async ({ agentDetail }) => {
      // Sheet name with an accepted extension (.xlsx itself is covered by KN-03).
      const name = 'Zoho→NetSuite Mapping (v2) #final_ünï.csv';

      await agentDetail.upload([textFile(name, 'Zoho Account,NetSuite Account\nSales,40000 Product Revenue', 'text/csv')]);

      await expect(agentDetail.docRow(name), 'upload works; name displayed correctly').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      await expect(agentDetail.docRow(name).getByTestId(AGENTS_IDS.docName)).toHaveText(name);
    });

    test('KN-13 - Network drops during upload', async ({ page, agentDetail }) => {
      const name = 'pw_large_upload.txt';
      const file = sizedFile(name, 900 * 1024, 'text/plain');

      await page.context().setOffline(true);
      try {
        await agentDetail.upload([file]);
        await page.waitForTimeout(1_500);
      } finally {
        await page.context().setOffline(false);
      }

      const saved = (await readWorkspace(page)).docs.find((d) => d.agentId === acme.id && d.name === name);
      if (saved) {
        expect(saved.size, 'no half-uploaded document').toBe(file.buffer.length);
        observe('Documents are read in the browser, so the upload completed while offline (no server transfer to break).');
      } else {
        await expect(agentDetail.toasts.getByText(AGENTS_TEXT.offline), 'error shown').toBeVisible();
        await expect(agentDetail.docRow(name), 'no half-uploaded document listed').toHaveCount(0);
        await agentDetail.upload([file]);
        await expect(agentDetail.docRow(name), 'retry possible').toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      }
    });

    test('KN-14 - Cancel an upload in progress', async ({ agentDetail }) => {
      const name = 'pw_cancel_upload.txt';
      const uploadCard = agentDetail.dropzone.locator('xpath=ancestor::section[1]');

      await agentDetail.upload([sizedFile(name, LIMITS.maxFileBytes - 1024, 'text/plain')]);

      const cancel = uploadCard.getByRole('button', { name: /cancel/i });
      await expect(cancel, 'Cancel control while the upload is in progress').toBeVisible({ timeout: 2_000 });
      await cancel.click();
      await expect(agentDetail.docRow(name), 'file not added').toHaveCount(0);
    });
  });

  test.describe('View', () => {
    test('KN-15 - Preview / download a document', async ({ page, agentDetail }) => {
      const name = 'vendor_bill_approval_sop.txt';
      const doc = (await readWorkspace(page)).docs.find((d) => d.agentId === acme.id && d.name === name)!;

      await agentDetail.docRow(name).getByTestId(AGENTS_IDS.viewDoc).click();

      const modal = page.getByTestId(AGENTS_IDS.docModal);
      await expect(modal, 'correct file opens').toBeVisible();
      await expect(modal, 'file name').toContainText(name);
      const shown = await modal.innerText();
      for (const line of doc.content.split('\n').map((l) => l.trim()).filter(Boolean)) {
        expect(shown, `content intact: "${line.slice(0, 40)}..."`).toContain(line);
      }
    });
  });

  test.describe('Delete doc', () => {
    test('KN-16 - Delete a document', async ({ agentDetail, adminAgents }) => {
      const name = 'item_mapping.csv';
      await agentDetail.selectTab('overview');
      const before = { docs: await agentDetail.statNumber(AGENTS_IDS.statDocs), passages: await agentDetail.statNumber(AGENTS_IDS.statPassages) };
      await agentDetail.selectTab('knowledge');

      await agentDetail.deleteDocument(name);

      await expect(agentDetail.docRow(name), 'removed from list').toHaveCount(0);
      await expect(agentDetail.kbCount, 'badge decreases').toHaveText(String(before.docs - 1));
      await agentDetail.selectTab('overview');
      await expect(agentDetail.stat(AGENTS_IDS.statDocs), 'Documents card decreases').toHaveText(String(before.docs - 1));
      expect(await agentDetail.statNumber(AGENTS_IDS.statPassages), 'passages decrease').toBeLessThan(before.passages);
      await adminAgents.open();
      expect((await adminAgents.rowFor(acme.name)).documents, 'admin count decreases').toBe(String(before.docs - 1));
    });

    test('KN-17 - Cancel document delete', async ({ agentDetail }) => {
      const name = 'item_mapping.csv';

      await agentDetail.docRow(name).getByTestId(AGENTS_IDS.deleteDoc).click();
      await expect(agentDetail.confirmModal).toBeVisible();
      await agentDetail.confirmCancel.click();

      await expect(agentDetail.confirmModal).toBeHidden();
      await expect(agentDetail.docRow(name), 'document remains').toHaveCount(1);
      await expect(agentDetail.kbCount).toHaveText(String(acme.docs));
    });
  });

  test.describe('Retrieval', () => {
    const factDoc = 'pw_pune_petty_cash.txt';
    const fact = 'Petty cash account 10150 is used for the Pune office petty cash float.';
    const question = 'Which petty cash account is used for the Pune office?';

    test('KN-18 - New document is used in answers', async ({ agentDetail, chat }) => {
      await agentDetail.upload([textFile(factDoc, fact)]);
      await expect(agentDetail.docRow(factDoc)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });

      const answer = await askAgent(agentDetail, chat, acme.id, question);

      expect(answer, 'agent answers with the new fact').toContain('10150');
    });

    test('KN-19 - Deleted document no longer used', async ({ agentDetail, chat }) => {
      await agentDetail.upload([textFile(factDoc, fact)]);
      await expect(agentDetail.docRow(factDoc)).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });
      expect(await askAgent(agentDetail, chat, acme.id, question), 'fact is used while the document exists').toContain('10150');

      // 1. Delete that doc
      await agentDetail.open(acme.id, 'knowledge');
      await agentDetail.deleteDocument(factDoc);

      // 2. Ask the same question
      const answer = await askAgent(agentDetail, chat, acme.id, question);
      expect(answer, 'agent no longer returns that fact').not.toContain('10150');
    });
  });

  test.describe('Isolation', () => {
    test('KN-20 - Knowledge is isolated per agent', async ({ agentDetail, chat }) => {
      await agentDetail.upload([textFile('pw_zebra_rebate.txt', 'Zebra rebate code ZR-7781 applies to all Acme distributors.')]);
      await expect(agentDetail.docRow('pw_zebra_rebate.txt')).toBeVisible({ timeout: AGENTS_TIMEOUTS.ui });

      const answer = await askAgent(agentDetail, chat, globex.id, 'What is the zebra rebate code for distributors?');

      expect(answer, "Globex cannot answer from Acme's document").not.toContain('ZR-7781');
      await expect(chat.lastReply).not.toContainText('pw_zebra_rebate.txt');
    });
  });

  test.describe('Security', () => {
    test('KN-21 - Script in file name', async ({ page, agentDetail, dialogs }) => {
      const name = '<img src=x onerror=alert(1)>.txt';

      await agentDetail.upload([textFile(name, 'File whose name contains an HTML image tag with a script handler.')]);

      await expect(agentDetail.docRow(name).getByTestId(AGENTS_IDS.docName), 'name shown as plain text').toHaveText(name, {
        timeout: AGENTS_TIMEOUTS.ui,
      });
      await expect(page.locator('img[src="x"]'), 'no image element injected').toHaveCount(0);
      expect(dialogs, 'no script runs').toEqual([]);
    });
  });

  test.describe('Empty state', () => {
    test('KN-22 - Knowledge empty state', async ({ agentDetail }) => {
      await agentDetail.open(initech.id, 'knowledge');

      await expect(agentDetail.emptyDocs, "'No documents yet'").toContainText(AGENTS_TEXT.noDocuments);
      await expect(agentDetail.dropzone, 'upload button / area').toBeVisible();
    });
  });
});

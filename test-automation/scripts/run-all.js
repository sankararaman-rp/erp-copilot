/**
 * Runs the full regression in this order, one suite after another:
 *   1. Login - admin        tests/login/admin-user   -> test-results/login/admin/
 *   2. Login - normal user  tests/login/normal-user  -> test-results/login/normal-user/
 *   3. Dashboard (all)      tests/dashboard          -> test-results/dashboard/all/  (+ screenshots per category)
 *   4. Users (all)          tests/users              -> test-results/users/all/      (+ screenshots per category)
 * A suite with failures does not stop the next one. At the end it writes a combined summary:
 *   test-results/test-summary.md
 *
 * Usage:
 *   npm run test:all                          (Chromium, headless)
 *   npm run test:all -- --headed              (watch the browser)
 *   npm run test:all -- --project=edge        (another browser; default is chromium)
 * Any extra option is passed to every "playwright test" run.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// Only BASE_URL is used here (shown in the summary); credentials are never printed.
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const SUITES = [
  {
    name: 'Login - Admin',
    tests: 'tests/login/admin-user',
    results: 'test-results/login/admin',
    screenshots: ['test-results/login/admin/screenshots'],
  },
  {
    name: 'Login - Normal user',
    tests: 'tests/login/normal-user',
    results: 'test-results/login/normal-user',
    screenshots: ['test-results/login/normal-user/screenshots'],
  },
  {
    name: 'Dashboard (admin-user, security, ui)',
    tests: 'tests/dashboard',
    results: 'test-results/dashboard/all',
    screenshots: [
      'test-results/dashboard/admin-user/screenshots',
      'test-results/dashboard/security/screenshots',
      'test-results/dashboard/ui/screenshots',
    ],
  },
  {
    name: 'Users (admin console > Users)',
    tests: 'tests/users',
    results: 'test-results/users/all',
    screenshots: ['test-results/users/<category>/screenshots'],
  },
];

const extraArgs = process.argv.slice(2);
const args = extraArgs.some((a) => a.startsWith('--project')) ? extraArgs : ['--project=chromium', ...extraArgs];

const stripAnsi = (s) => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
const firstLine = (s) =>
  stripAnsi(s)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' ')
    .replace(/\|/g, '\\|')
    .slice(0, 220);
const fmtTime = (ms) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
};

/** Every test in a Playwright JSON report, with its outcome. */
function collectTests(report) {
  const out = [];
  const walk = (suite) => {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const last = (t.results || [])[t.results.length - 1] || {};
        out.push({
          title: spec.title,
          file: spec.file,
          status: t.status, // expected | unexpected | flaky | skipped
          resultStatus: last.status,
          error: firstLine((last.error && last.error.message) || (last.errors && last.errors[0] && last.errors[0].message)),
          note: [...(t.annotations || []), ...(last.annotations || [])]
            .filter((a) => a.type === 'skip' || a.type === 'fixme')
            .map((a) => a.description)
            .join('; '),
        });
      }
    }
    for (const child of suite.suites || []) walk(child);
  };
  for (const s of report.suites || []) walk(s);
  return out;
}

const runs = [];
const started = new Date();

for (const suite of SUITES) {
  console.log(`\n========== ${suite.name}  (${suite.tests}) ==========\n`);
  const resultsFile = path.join(ROOT, suite.results, 'results.json');
  fs.rmSync(resultsFile, { force: true }); // never report an old run

  const env = { ...process.env };
  delete env.RESULTS_DIR; // let playwright.config.ts pick the folder from the test path
  const t0 = Date.now();
  const child = spawnSync('npx', ['playwright', 'test', suite.tests, ...args], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  const duration = Date.now() - t0;

  let tests = null;
  if (fs.existsSync(resultsFile)) {
    try {
      tests = collectTests(JSON.parse(fs.readFileSync(resultsFile, 'utf8')));
    } catch (e) {
      console.error(`Could not read ${resultsFile}: ${e.message}`);
    }
  }
  runs.push({ suite, exitCode: child.status, duration, tests });
}

/* ---------- combined summary ---------- */
const count = (tests, pred) => (tests ? tests.filter(pred).length : 0);
const lines = [];
lines.push('# Test run summary', '');
lines.push(`| | |`, `|---|---|`);
lines.push(`| **Started** | ${started.toLocaleString('en-IN')} |`);
lines.push(`| **Finished** | ${new Date().toLocaleString('en-IN')} |`);
lines.push(`| **Options** | \`${args.join(' ')}\` |`);
lines.push(`| **Application** | ${process.env.BASE_URL || '(BASE_URL from .env)'} |`);
lines.push('');
lines.push('## Results', '');
lines.push('| Suite | Total | Passed | Failed | Failed as expected | Flaky | Skipped | Time | HTML report |');
lines.push('|---|---|---|---|---|---|---|---|---|');
let anyFailed = false;
for (const r of runs) {
  const t = r.tests;
  if (!t) {
    anyFailed = true;
    lines.push(`| ${r.suite.name} | – | – | – | – | – | – | ${fmtTime(r.duration)} | run did not finish (exit code ${r.exitCode}) |`);
    continue;
  }
  const passed = count(t, (x) => x.status === 'expected' && x.resultStatus === 'passed');
  const failedAsExpected = count(t, (x) => x.status === 'expected' && x.resultStatus === 'failed');
  const failed = count(t, (x) => x.status === 'unexpected');
  if (failed) anyFailed = true;
  lines.push(
    `| ${r.suite.name} | ${t.length} | ${passed} | **${failed}** | ${failedAsExpected} | ${count(t, (x) => x.status === 'flaky')} | ${count(
      t,
      (x) => x.status === 'skipped',
    )} | ${fmtTime(r.duration)} | \`${r.suite.results}/report\` |`,
  );
}
lines.push('');

for (const r of runs) {
  if (!r.tests) continue;
  const failed = r.tests.filter((x) => x.status === 'unexpected' || x.status === 'flaky');
  const skipped = r.tests.filter((x) => x.status === 'skipped');
  if (!failed.length && !skipped.length) continue;
  lines.push(`## ${r.suite.name}`, '');
  if (failed.length) {
    lines.push('**Failed**', '', '| Test case | File | Error |', '|---|---|---|');
    for (const f of failed) lines.push(`| ${f.title}${f.status === 'flaky' ? ' (flaky)' : ''} | ${f.file} | ${f.error || '–'} |`);
    lines.push('');
  }
  if (skipped.length) {
    lines.push('**Skipped**', '', '| Test case | Reason |', '|---|---|');
    for (const s of skipped) lines.push(`| ${s.title} | ${(s.note || '–').replace(/\|/g, '\\|')} |`);
    lines.push('');
  }
}

lines.push('## Where to find everything', '');
lines.push('| Suite | HTML report (open with the command) | Screenshot of every test case |');
lines.push('|---|---|---|');
for (const r of runs) {
  lines.push(
    `| ${r.suite.name} | \`npx playwright show-report ${r.suite.results}/report\` | ${r.suite.screenshots.map((s) => `\`${s}\``).join('<br>')} |`,
  );
}
lines.push('');
lines.push('Playwright artifacts (failure screenshots, error context) are in `<results folder>/artifacts`.');

const summaryFile = path.join(ROOT, 'test-results', 'test-summary.md');
fs.mkdirSync(path.dirname(summaryFile), { recursive: true });
fs.writeFileSync(summaryFile, lines.join('\n') + '\n');

console.log('\n========== Summary ==========\n');
console.log(lines.slice(lines.indexOf('## Results') + 2, lines.indexOf('## Results') + 4 + runs.length).join('\n'));
console.log(`\nCombined summary: ${path.relative(ROOT, summaryFile)}`);
process.exit(anyFailed ? 1 : 0);

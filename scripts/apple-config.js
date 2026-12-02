// Checks Sign in with Apple credentials and prints the environment variables to set.
//
//   npm run apple:config -- --p8 path/to/AuthKey_XXXXXXXXXX.p8 --team ABCDE12345 --client com.example.web
//
// Options:
//   --p8      the private key file downloaded from Apple (Keys › Sign in with Apple)
//   --team    your 10-character Team ID (Membership details)
//   --key     the 10-character Key ID (defaults to the one in the .p8 file name)
//   --client  the Services ID identifier (NOT the App ID / bundle ID)
//   --base    public origin of the app (defaults to APP_BASE_URL or the Render URL)
//
// It checks the values' formats and that the key signs an Apple client secret. Apple itself only
// confirms the credentials during a real sign-in on the deployed site.
const fs = require('fs');
const path = require('path');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const fail = (message) => {
  console.error('✗ ' + message);
  process.exit(1);
};

(async () => {
  const p8 = arg('p8');
  if (!p8)
    fail('Pass --p8 <path to AuthKey_XXXXXXXXXX.p8>. Run with --help-style options shown at the top of this file.');
  if (!fs.existsSync(p8)) fail(`File not found: ${p8}`);
  const privateKey = fs.readFileSync(p8, 'utf8').trim();
  if (!/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/.test(privateKey))
    fail('That file is not a .p8 private key (expected BEGIN/END PRIVATE KEY lines).');

  const keyId = arg('key') || (path.basename(p8).match(/AuthKey_([A-Z0-9]{10})\.p8$/i) || [])[1];
  const teamId = arg('team');
  const clientId = arg('client');
  const base = (arg('base') || process.env.APP_BASE_URL || 'https://erp-consultant-copilot.onrender.com').replace(
    /\/+$/,
    '',
  );

  if (!/^[A-Z0-9]{10}$/.test(keyId || ''))
    fail('Key ID must be 10 letters/digits. Pass --key, or keep the original AuthKey_<KEYID>.p8 file name.');
  if (!/^[A-Z0-9]{10}$/.test(teamId || ''))
    fail('Team ID must be 10 letters/digits (developer.apple.com › Membership details). Pass --team.');
  if (!clientId) fail('Pass --client <Services ID>, e.g. com.nexturn.erpcopilot.web');
  if (!clientId.includes('.'))
    fail('The Services ID looks wrong; it is a reverse-domain identifier such as com.nexturn.erpcopilot.web.');
  if (!base.startsWith('https://'))
    console.warn('! Apple only accepts https return URLs on a real domain; localhost will not work.');

  const { importPKCS8, SignJWT } = await import('jose');
  let key;
  try {
    key = await importPKCS8(privateKey, 'ES256');
  } catch (e) {
    fail('Apple key could not be loaded: ' + e.message);
  }
  const clientSecret = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setSubject(clientId)
    .setAudience('https://appleid.apple.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
  console.log('✓ Private key loads and signs an Apple client secret.');

  // Apple can only confirm the credentials during a real sign-in, so the final check is to try
  // "Continue with Apple" on the deployed site.
  void clientSecret;
  const redirectUri = base + '/api/auth/oauth/apple/callback';

  console.log('\nIn Apple Developer › Identifiers › your Services ID › Sign in with Apple › Configure, set:');
  console.log('  Domains and Subdomains: ' + new URL(base).host);
  console.log('  Return URLs:            ' + redirectUri);
  console.log('\nAdd these environment variables in Render (and .env for local testing):\n');
  console.log('APP_BASE_URL=' + base);
  console.log('APPLE_CLIENT_ID=' + clientId);
  console.log('APPLE_TEAM_ID=' + teamId);
  console.log('APPLE_KEY_ID=' + keyId);
  console.log('APPLE_PRIVATE_KEY=' + privateKey.replace(/\r?\n/g, '\\n'));
  console.log('\nKeep the .p8 file private: never commit it to git.');
})();

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { parse } = require('dotenv');

const file = path.resolve(__dirname, '../.env');
const contents = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const existing = process.env.ASSISTANT_ENCRYPTION_KEY || parse(contents).ASSISTANT_ENCRYPTION_KEY;
if (existing && Buffer.from(existing, 'base64').length !== 32) {
  console.error('ASSISTANT_ENCRYPTION_KEY must be 32 bytes encoded as base64. Check your configuration. No changes made.');
  process.exitCode = 1;
} else if (existing) {
  console.log('Assistant encryption key already configured. No changes made.');
} else {
  fs.appendFileSync(file, '\nASSISTANT_ENCRYPTION_KEY=' + randomBytes(32).toString('base64') + '\n', { mode: 0o600 });
  console.log('Assistant encryption key added to the API .env. Keep it private and include it in protected backups.');
}

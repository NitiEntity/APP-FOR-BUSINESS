// scripts/create_platform_admin.js - CLI tool to provision a Tier-1 Platform Administrator without hardcoded secrets
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createPlatformAdminUser } = require('../platformControl');

const DB_PATH = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(__dirname, '..', 'portal_accounting.db');

function main() {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : '';
  };
  const username = getArg('--username') || process.env.PLATFORM_ADMIN_USERNAME || '';
  const password = getArg('--password') || process.env.PLATFORM_ADMIN_PASSWORD || '';
  const fullName = getArg('--name') || 'Platform Administrator';
  const email = getArg('--email') || '';

  if (!username || !password) {
    console.error('Usage: node scripts/create_platform_admin.js --username <user> --password <strong_password> [--name "Name"] [--email "ops@saas.com"]');
    process.exit(1);
  }

  const rawDb = new DatabaseSync(DB_PATH);
  rawDb.exec('PRAGMA foreign_keys = ON;');
  const created = createPlatformAdminUser(rawDb, { username, password, full_name: fullName, email });
  rawDb.close();
  console.log(JSON.stringify({ success: true, admin: created }, null, 2));
}

if (require.main === module) {
  main();
}

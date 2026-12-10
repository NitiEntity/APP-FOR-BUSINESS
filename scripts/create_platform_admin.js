// scripts/create_platform_admin.js - CLI tool to provision Tier-1 Platform Administrator (and optional Lifetime-Free Owner Workspace) without hardcoded secrets
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createPlatformAdminUser, bootstrapFirstOwner, needsOwnerBootstrap } = require('../platformControl');
const { ensureSchemaMigrations } = require('../db');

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
  const phone = getArg('--phone') || '';
  const businessName = getArg('--business') || getArg('--owner-business') || '';
  const businessUsername = getArg('--business-username') || '';
  const stateName = getArg('--state') || 'Assam';
  const gstRegime = getArg('--gst-regime') || 'regular_gst';
  const gstin = getArg('--gstin') || '';
  const industryType = getArg('--industry') || 'general';
  const accountingMode = getArg('--accounting-mode') || 'built_in';
  const accountingSoftware = getArg('--accounting-software') || 'universal';

  if (!username || !password) {
    console.error('Usage: node scripts/create_platform_admin.js --username <user> --password <strong_password> [--name "Owner Name"] [--email "owner@domain.com"] [--business "Owner Company" --business-username <biz_user> --state "Assam" --gstin "<GSTIN>"]');
    process.exit(1);
  }

  const rawDb = new DatabaseSync(DB_PATH);
  rawDb.exec('PRAGMA foreign_keys = ON;');
  ensureSchemaMigrations(rawDb);

  if (businessName && needsOwnerBootstrap(rawDb)) {
    const res = bootstrapFirstOwner(rawDb, {
      username,
      password,
      full_name: fullName,
      email,
      phone,
      business_name: businessName,
      business_username: businessUsername,
      state_name: stateName,
      gst_regime: gstRegime,
      gstin,
      industry_type: industryType,
      accounting_mode: accountingMode,
      accounting_software: accountingSoftware
    });
    rawDb.close();
    console.log(JSON.stringify({
      success: true,
      admin: res.platformAdmin,
      ownerWorkspace: res.ownerWorkspace ? {
        tenantId: res.ownerWorkspace.tenant.id,
        slug: res.ownerWorkspace.tenant.slug,
        businessName: res.ownerWorkspace.tenant.business_name,
        businessUsername: res.ownerWorkspace.businessUser.username,
        subscriptionStatus: res.ownerWorkspace.subscription.status,
        isLifetimeFree: Boolean(res.ownerWorkspace.subscription.is_lifetime_free)
      } : null
    }, null, 2));
    return;
  }

  const created = createPlatformAdminUser(rawDb, { username, password, full_name: fullName, email, phone });
  rawDb.close();
  console.log(JSON.stringify({ success: true, admin: created }, null, 2));
}

if (require.main === module) {
  main();
}

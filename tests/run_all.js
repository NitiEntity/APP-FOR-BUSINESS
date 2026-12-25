// tests/run_all.js - Deterministic Multi-Suite Test Runner (Zero Dependency on Live Server or Live DB Mutation)
const path = require('node:path');

const SUITES = [
  { name: '01 Authentication & Registration Security (Phase 1A)', file: './authentication/phase1a_registration_security.test.js' },
  { name: '02 Owner Bootstrap, Admin Console & Simple Mode (Phase 1.5/1B)', file: './platform/phase1b_admin_and_owner_ux.test.js' },
  { name: '03 API & CDN Security Hardening (Phase 1.7)', file: './security/phase1_7_api_hardening.test.js' },
  { name: '04 15-Domain Multi-Tenant Isolation & RBAC (Phase 1.6)', file: './security/phase1_6_tenant_isolation.test.js' },
  { name: '05 Universal Double-Entry Accounting Engine (Phase 3)', file: './accounting/phase3_double_entry.test.js' },
  { name: '06 Multi-Accounting Connectors & Sync Engine (Phase 4)', file: './connectors/phase4_universal_connectors.test.js' },
  { name: '07 Tier-1 Platform Governance & Consent Grants (Phase 5)', file: './platform/phase5_governance.test.js' },
  { name: '08 Commercial SaaS Billing & Webhook Security (Phase 6)', file: './commercial/phase6_saas_billing.test.js' },
  { name: '09 Pre-Deploy Docker Audit & Backup Restore DR', file: './recovery/predeploy_and_backup_restore.test.js' },
  { name: '10 Live DB Read-Only Guard & Git Hygiene', file: './integration/live_db_safety_check.test.js' },
  { name: '11 Tally Ledger Master, Custom Groups & Create/Alter XML (Phase K)', file: './connectors/phase_k_ledger_master_tally_xml.test.js' },
  { name: '12 Unified Catalogue, Bulk SAC Re-categorize & GSTR-1/3B (Phase N)', file: './accounting/phase_n_unified_catalogue_gstr.test.js' }
];

async function main() {
  const startAll = Date.now();
  const report = [];
  let failedSuites = 0;
  let totalAssertions = 0;

  console.log('==================================================================');
  console.log('NITI ENTITY BUSINESS CONNECT - AUTOMATED TEST SUITE RUNNER');
  console.log('==================================================================');

  for (const s of SUITES) {
    const t0 = Date.now();
    console.log(`\n[RUN] ${s.name}`);
    try {
      const mod = require(path.resolve(__dirname, s.file));
      const summary = await mod.run();
      const ms = Date.now() - t0;
      totalAssertions += summary.total || 0;
      if (summary.failed > 0) {
        failedSuites++;
        report.push({ suite: s.name, status: 'FAIL', ...summary, ms });
      } else {
        report.push({ suite: s.name, status: 'PASS', ...summary, ms });
      }
    } catch (err) {
      failedSuites++;
      const ms = Date.now() - t0;
      console.error(`  [FAIL] ${s.name}: ${err.message}`);
      report.push({ suite: s.name, status: 'FAIL', total: 0, passed: 0, failed: 1, error: err.message, ms });
    }
  }

  const totalMs = Date.now() - startAll;
  console.log('\n==================================================================');
  console.log('TEST EXECUTION SUMMARY');
  console.log('==================================================================');
  for (const r of report) {
    console.log(`${r.status.padEnd(4)} | ${r.suite} (${r.passed}/${r.total} checks, ${r.ms}ms)`);
  }
  console.log('------------------------------------------------------------------');
  console.log(`SUITES: ${report.length - failedSuites}/${report.length} passed | CHECKS: ${totalAssertions} executed | FAILED SUITES: ${failedSuites} | TIME: ${totalMs}ms`);

  if (failedSuites > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('RUNNER FATAL:', err);
  process.exit(1);
});

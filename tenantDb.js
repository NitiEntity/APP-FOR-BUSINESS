// tenantDb.js - Fail-Closed Multi-Tenant Database Scoping Wrapper
// Enforces tenant_id (and optional branch_id) isolation across all operational tables
// while routing legacy `settings` table queries to per-tenant `tenant_settings`.

const SCOPED_TABLES = new Set([
  'audit_logs',
  'automation_logs',
  'automation_rules',
  'bank_reconciliations',
  'chart_of_accounts',
  'cloud_inbound_events',
  'credit_debit_notes',
  'crm_follow_ups',
  'crm_lead_assignments',
  'crm_lead_interactions',
  'crm_leads',
  'crm_quotations',
  'crm_referrals',
  'crm_renewals',
  'crm_tasks',
  'customer_consent_logs',
  'customer_payments',
  'customer_reactivations',
  'customers',
  'daybook_adjustments',
  'facebook_campaigns',
  'financial_periods',
  'gbp_posts',
  'gbp_qna',
  'gbp_reviews',
  'journal_entries',
  'journal_lines',
  'lead_campaigns',
  'ledger_groups',
  'production_audit_checks',
  'promotional_templates',
  'purchases',
  'sale_items',
  'sales',
  'service_requests',
  'services',
  'sessions',
  'stock_movements',
  'supplier_payments',
  'sync_conflicts',
  'sync_jobs',
  'sync_queue',
  'tally_connectors',
  'tally_logs',
  'tally_master_groups',
  'tally_master_ledgers',
  'tally_master_stock_items',
  'tally_reconciliation',
  'tally_reports_cache',
  'tally_sync_audit',
  'tally_vouchers',
  'users',
  'verified_backup_logs',
  'webhook_dedup_events',
  'whatsapp_campaigns',
  'whatsapp_conversations',
  'whatsapp_messages',
  'whatsapp_templates'
]);

const BRANCH_TABLES = new Set([
  'sales',
  'purchases',
  'customer_payments',
  'supplier_payments',
  'crm_leads',
  'crm_quotations',
  'service_requests',
  'daybook_adjustments',
  'bank_reconciliations',
  'stock_movements',
  'journal_entries',
  'credit_debit_notes'
]);

const SQL_KEYWORDS = new Set([
  'WHERE', 'SET', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'CROSS', 'ON',
  'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'VALUES',
  'SELECT', 'FROM', 'AS', 'AND', 'OR'
]);

/**
 * Mask SQL string literals ('...') and comments so regex/token scans never touch literal contents
 */
function maskSqlLiterals(sql) {
  const literals = [];
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j++;
          break;
        }
        j++;
      }
      const token = `__LIT_${literals.length}__`;
      literals.push(sql.slice(i, j));
      out += token;
      i = j;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      let j = sql.indexOf('\n', i);
      if (j === -1) j = sql.length;
      out += ' ';
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return { masked: out, literals };
}

function unmaskSqlLiterals(str, literals) {
  return str.replace(/__LIT_(\d+)__/g, (_, idx) => literals[Number(idx)]);
}

/**
 * Scope top-level parenthesized subqueries recursively (outside string literals)
 */
function scopeParenthesizedSubqueries(maskedSql, tenantId, branchId) {
  let result = '';
  let i = 0;
  while (i < maskedSql.length) {
    if (maskedSql[i] === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < maskedSql.length && depth > 0) {
        if (maskedSql[j] === '(') depth++;
        else if (maskedSql[j] === ')') depth--;
        j++;
      }
      const inner = maskedSql.slice(i + 1, j - 1);
      if (/^\s*SELECT\b/i.test(inner)) {
        result += '(' + scopeMaskedSql(inner, tenantId, branchId) + ')';
      } else {
        result += '(' + scopeParenthesizedSubqueries(inner, tenantId, branchId) + ')';
      }
      i = j;
    } else {
      result += maskedSql[i];
      i++;
    }
  }
  return result;
}

function normalizeTableName(raw) {
  return String(raw || '').replace(/^["`\[]|["`\]]$/g, '').trim().toLowerCase();
}

function extractAlias(candidate) {
  if (!candidate) return null;
  const upper = candidate.toUpperCase();
  if (SQL_KEYWORDS.has(upper)) return null;
  return candidate;
}

/**
 * Find top-level index of a SQL clause keyword (ignoring nested parentheses)
 */
function findTopLevelKeyword(sql, keywordRegex) {
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth === 0) {
      const slice = sql.slice(i);
      const m = slice.match(keywordRegex);
      if (m && m.index === 0) {
        // Ensure previous char wasn't identifier char
        const prev = i > 0 ? sql[i - 1] : ' ';
        if (!/[A-Za-z0-9_$]/.test(prev)) {
          return i;
        }
      }
    }
    i++;
  }
  return -1;
}

function splitTopLevelCsv(str) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') depth = Math.max(0, depth - 1);
    else if (str[i] === ',' && depth === 0) {
      parts.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(str.slice(start).trim());
  return parts;
}

function rewriteSettingsQuery(sql, tenantId) {
  let out = sql;
  if (/^\s*UPDATE\s+["`]?settings["`]?\s+/i.test(out)) {
    out = out.replace(/^\s*UPDATE\s+["`]?settings["`]?/i, 'UPDATE tenant_settings');
    if (/\bWHERE\s+id\s*=\s*1\b/i.test(out)) {
      out = out.replace(/\bWHERE\s+id\s*=\s*1\b/gi, `WHERE tenant_id = ${tenantId}`);
    } else if (!/\btenant_id\b/i.test(out)) {
      const wIdx = findTopLevelKeyword(out, /^WHERE\b/i);
      if (wIdx !== -1) {
        out = out.slice(0, wIdx + 5) + ` tenant_id = ${tenantId} AND (` + out.slice(wIdx + 5) + ')';
      } else {
        out += ` WHERE tenant_id = ${tenantId}`;
      }
    }
    return out;
  }

  if (/^\s*INSERT\b/i.test(out) && /\bINTO\s+["`]?settings["`]?\b/i.test(out)) {
    out = out.replace(/\bINTO\s+["`]?settings["`]?\b/i, 'INTO tenant_settings');
    // Let standard insert logic inject tenant_id if absent
    const insertMatch = out.match(/^(\s*INSERT\b[\s\S]*?\bINTO\s+tenant_settings\s*)\(([^)]+)\)\s*VALUES\s*\(([\s\S]+)\)\s*;?\s*$/i);
    if (insertMatch && !/\btenant_id\b/i.test(insertMatch[2])) {
      return `${insertMatch[1]}(tenant_id, ${insertMatch[2]}) VALUES (${tenantId}, ${insertMatch[3]})`;
    }
    return out;
  }

  if (/\bFROM\s+["`]?settings["`]?\b/i.test(out)) {
    out = out.replace(/\bFROM\s+["`]?settings["`]?\b/gi, 'FROM tenant_settings');
    out = out.replace(/\bSELECT\s+id\s*,/i, 'SELECT tenant_id AS id,');
    if (/\bWHERE\s+id\s*=\s*1\b/i.test(out)) {
      out = out.replace(/\bWHERE\s+id\s*=\s*1\b/gi, `WHERE tenant_id = ${tenantId}`);
    } else if (!/\btenant_id\b/i.test(out)) {
      const tailIdx = findTopLevelKeyword(out, /^(ORDER\s+BY|GROUP\s+BY|LIMIT|HAVING)\b/i);
      const wIdx = findTopLevelKeyword(out, /^WHERE\b/i);
      if (wIdx !== -1) {
        out = out.slice(0, wIdx + 5) + ` tenant_id = ${tenantId} AND (` +
          (tailIdx !== -1 ? out.slice(wIdx + 5, tailIdx) + ') ' + out.slice(tailIdx) : out.slice(wIdx + 5) + ')');
      } else if (tailIdx !== -1) {
        out = out.slice(0, tailIdx) + ` WHERE tenant_id = ${tenantId} ` + out.slice(tailIdx);
      } else {
        out += ` WHERE tenant_id = ${tenantId}`;
      }
    }
    return out;
  }

  return out;
}

function scopeMaskedSql(maskedSql, tenantId, branchId) {
  let sql = maskedSql.trim();
  if (!sql) return sql;

  // Reject PRAGMA / DDL or system control tampering if unexpected? Allow PRAGMA reads safely.
  if (/^\s*PRAGMA\b/i.test(sql)) return sql;

  // Map legacy singleton `settings` -> `tenant_settings`
  if (/\bsettings\b/i.test(sql) && !/\btenant_settings\b/i.test(sql)) {
    return rewriteSettingsQuery(sql, tenantId);
  }

  // Recursively scope any parenthesized SELECT subqueries first
  sql = scopeParenthesizedSubqueries(sql, tenantId, branchId);

  // 1. INSERT INTO <table> (...) VALUES (...) [ON CONFLICT ...]
  const insMatch = sql.match(/^(\s*INSERT(?:\s+OR\s+\w+)?\s+INTO\s+)(["`]?[A-Za-z0-9_]+["`]?)\s*\(([^)]+)\)\s*(VALUES\s*[\s\S]+)$/i);
  if (insMatch) {
    const tbl = normalizeTableName(insMatch[2]);
    if (!SCOPED_TABLES.has(tbl)) return sql;
    const colsRaw = insMatch[3];
    const colsLower = colsRaw.split(',').map(c => c.trim().toLowerCase());
    if (colsLower.includes('tenant_id')) return sql;

    const rest = insMatch[4];
    const valOpenIdx = rest.indexOf('(');
    if (valOpenIdx === -1) return sql;
    // Find matching closing paren of first VALUES tuple
    let depth = 0;
    let valCloseIdx = -1;
    for (let i = valOpenIdx; i < rest.length; i++) {
      if (rest[i] === '(') depth++;
      else if (rest[i] === ')') {
        depth--;
        if (depth === 0) {
          valCloseIdx = i;
          break;
        }
      }
    }
    if (valCloseIdx === -1) return sql;

    const addCols = ['tenant_id'];
    const addVals = [String(tenantId)];
    if (branchId && BRANCH_TABLES.has(tbl) && !colsLower.includes('branch_id')) {
      addCols.push('branch_id');
      addVals.push(String(branchId));
    }

    const newCols = `${addCols.join(', ')}, ${colsRaw}`;
    const newTuple = `${addVals.join(', ')}, ${rest.slice(valOpenIdx + 1, valCloseIdx)}`;
    let newRest = rest.slice(0, valOpenIdx + 1) + newTuple + rest.slice(valCloseIdx);
    // If ON CONFLICT(idempotency_key) / ON CONFLICT(name) still appears without tenant_id, fix it
    newRest = newRest.replace(/\bON\s+CONFLICT\s*\(\s*(?!tenant_id\b)([A-Za-z0-9_,\s]+)\)/gi, 'ON CONFLICT(tenant_id, $1)');
    return `${insMatch[1]}${insMatch[2]} (${newCols}) ${newRest}`;
  }

  // 2. UPDATE <table> SET ... [WHERE ...]
  const updMatch = sql.match(/^(\s*UPDATE(?:\s+OR\s+\w+)?\s+)(["`]?[A-Za-z0-9_]+["`]?)\s+(?:AS\s+)?([A-Za-z0-9_]+)?\s*(SET\b[\s\S]+)$/i);
  if (updMatch) {
    const tbl = normalizeTableName(updMatch[2]);
    if (!SCOPED_TABLES.has(tbl)) return sql;
    if (/\btenant_id\s*=\s*/i.test(sql)) return sql;

    const wIdx = findTopLevelKeyword(sql, /^WHERE\b/i);
    if (wIdx !== -1) {
      const beforeWhere = sql.slice(0, wIdx + 5);
      const afterWhere = sql.slice(wIdx + 5).trim();
      return `${beforeWhere} tenant_id = ${tenantId} AND (${afterWhere})`;
    }
    return `${sql} WHERE tenant_id = ${tenantId}`;
  }

  // 3. DELETE FROM <table> [WHERE ...]
  const delMatch = sql.match(/^(\s*DELETE\s+FROM\s+)(["`]?[A-Za-z0-9_]+["`]?)([\s\S]*)$/i);
  if (delMatch) {
    const tbl = normalizeTableName(delMatch[2]);
    if (!SCOPED_TABLES.has(tbl)) return sql;
    if (/\btenant_id\s*=\s*/i.test(sql)) return sql;

    const wIdx = findTopLevelKeyword(sql, /^WHERE\b/i);
    if (wIdx !== -1) {
      const beforeWhere = sql.slice(0, wIdx + 5);
      const afterWhere = sql.slice(wIdx + 5).trim();
      return `${beforeWhere} tenant_id = ${tenantId} AND (${afterWhere})`;
    }
    return `${sql} WHERE tenant_id = ${tenantId}`;
  }

  // 4. SELECT ... FROM <table> [alias] [(LEFT|INNER|...) JOIN <table> [alias] ON ...] [WHERE ...]
  if (/^\s*SELECT\b/i.test(sql)) {
    const fromIdx = findTopLevelKeyword(sql, /^FROM\b/i);
    if (fromIdx === -1) return sql;

    const afterFrom = sql.slice(fromIdx + 4);
    const fromMatch = afterFrom.match(/^\s*(["`]?[A-Za-z0-9_]+["`]?)(?:\s+(?:AS\s+)?([A-Za-z0-9_]+))?/i);
    if (!fromMatch) return sql;

    const tbl = normalizeTableName(fromMatch[1]);
    if (!SCOPED_TABLES.has(tbl)) {
      // Derived table FROM (SELECT ...) already had inner SELECT scoped by scopeParenthesizedSubqueries!
      return sql;
    }

    const alias = extractAlias(fromMatch[2]);
    const qualifier = alias || tbl;

    // Check top-level WHERE vs tail clauses (GROUP BY, HAVING, ORDER BY, LIMIT)
    const whereRelIdx = findTopLevelKeyword(afterFrom, /^WHERE\b/i);
    const tailRelIdx = findTopLevelKeyword(afterFrom, /^(GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT|UNION)\b/i);

    let result = sql;
    if (!new RegExp(`\\b(?:${qualifier}\\.)?tenant_id\\s*=`, 'i').test(afterFrom.slice(0, tailRelIdx !== -1 ? tailRelIdx : afterFrom.length))) {
      if (whereRelIdx !== -1) {
        const absWhere = fromIdx + 4 + whereRelIdx;
        const absEnd = tailRelIdx !== -1 ? (fromIdx + 4 + tailRelIdx) : sql.length;
        const whereBody = sql.slice(absWhere + 5, absEnd).trim();
        result = sql.slice(0, absWhere + 5) + ` ${qualifier}.tenant_id = ${tenantId} AND (${whereBody}) ` + sql.slice(absEnd);
      } else if (tailRelIdx !== -1) {
        const absTail = fromIdx + 4 + tailRelIdx;
        result = sql.slice(0, absTail) + ` WHERE ${qualifier}.tenant_id = ${tenantId} ` + sql.slice(absTail);
      } else {
        result = sql + ` WHERE ${qualifier}.tenant_id = ${tenantId}`;
      }
    }

    // Also ensure any JOINed scoped tables carry `<jAlias>.tenant_id = <tenantId>` in ON condition
    result = result.replace(/\b((?:LEFT|INNER|RIGHT|CROSS)?\s*JOIN\s+)(["`]?[A-Za-z0-9_]+["`]?)(?:\s+(?:AS\s+)?([A-Za-z0-9_]+))?\s+ON\s+/gi, (full, jKw, jTblRaw, jAliasRaw) => {
      const jTbl = normalizeTableName(jTblRaw);
      if (!SCOPED_TABLES.has(jTbl)) return full;
      const jAlias = extractAlias(jAliasRaw) || jTbl;
      return `${jKw}${jTblRaw}${jAliasRaw ? ' ' + jAliasRaw : ''} ON ${jAlias}.tenant_id = ${tenantId} AND `;
    });

    return result;
  }

  return sql;
}

/**
 * Rewrite raw SQL to enforce tenant_id isolation safely across string literals & subqueries
 */
function scopeSql(rawSql, tenantId, branchId = null) {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error(`[TenantDb] Fail-closed: invalid tenantId (${tenantId})`);
  }
  const safeBranch = (Number.isInteger(branchId) && branchId > 0) ? branchId : null;
  const { masked, literals } = maskSqlLiterals(String(rawSql || ''));
  const scoped = scopeMaskedSql(masked, tenantId, safeBranch);
  return unmaskSqlLiterals(scoped, literals);
}

/**
 * Create a Tenant-Scoped Database Proxy around raw DatabaseSync
 */
function createTenantDb(rawDb, tenantId, branchId = null) {
  if (!rawDb) throw new Error('[TenantDb] rawDb required');
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error(`[TenantDb] Fail-closed: valid tenantId required, received ${tenantId}`);
  }
  const safeBranch = (Number.isInteger(branchId) && branchId > 0) ? branchId : null;

  return {
    isTenantScoped: true,
    tenantId,
    branchId: safeBranch,
    prepare(sql) {
      const scopedSql = scopeSql(sql, tenantId, safeBranch);
      return rawDb.prepare(scopedSql);
    },
    exec(sql) {
      const text = String(sql || '').trim();
      // Only allow transaction control directly through scoped proxy
      if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(text)) {
        return rawDb.exec(text);
      }
      throw new Error('[TenantDb] Direct raw exec() blocked inside tenant scope');
    }
  };
}

module.exports = {
  SCOPED_TABLES,
  BRANCH_TABLES,
  scopeSql,
  createTenantDb
};

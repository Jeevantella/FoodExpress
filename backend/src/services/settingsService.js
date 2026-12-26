import { db } from '../config/db.js';
import { emitAdminEvent } from './socketService.js';

function parseSettingValue(raw, type) {
  if (type === 'number') return Number(raw);
  if (type === 'boolean') return String(raw).toLowerCase() === 'true';
  if (type === 'json') {
    try {
      return JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return raw;
}

export function getAllSettingsRaw() {
  return db.prepare('SELECT * FROM system_settings ORDER BY category, key').all();
}

export function getSettingsMap() {
  const rows = db.prepare('SELECT key, value, value_type FROM system_settings').all();
  const map = {};
  for (const row of rows) {
    map[row.key] = parseSettingValue(row.value, row.value_type);
  }
  return map;
}

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value, value_type FROM system_settings WHERE key = ?').get(key);
  if (!row) return fallback;
  return parseSettingValue(row.value, row.value_type);
}

export function logRequirementChange({
  entityType,
  entityId,
  fieldName,
  previousValue,
  updatedValue,
  changedBy,
  reason,
}) {
  db.prepare(
    `INSERT INTO requirement_change_logs
     (entity_type, entity_id, field_name, previous_value, updated_value, changed_by_id, changed_by_name, changed_by_role, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entityType,
    String(entityId),
    fieldName,
    String(previousValue ?? ''),
    String(updatedValue ?? ''),
    changedBy?.id || null,
    changedBy?.full_name || 'System',
    changedBy?.role || 'system',
    reason || 'Administrative update'
  );
}

export function logAudit({ actor, action, targetType, targetId = '', details = '' }) {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_email, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(actor?.id || null, actor?.email || 'system@foodexpress.in', action, targetType, String(targetId), details);
}

export function updateSystemSetting({ key, value, adminUser, reason }) {
  const existing = db.prepare('SELECT * FROM system_settings WHERE key = ?').get(key);
  if (!existing) {
    const err = new Error(`Unknown system setting: ${key}`);
    err.statusCode = 404;
    throw err;
  }

  let serializedValue;
  if (existing.value_type === 'json') {
    serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
    JSON.parse(serializedValue); // validate JSON
  } else if (existing.value_type === 'number') {
    const num = Number(value);
    if (Number.isNaN(num) || num < 0) {
      const err = new Error(`Invalid numeric value for ${key}`);
      err.statusCode = 400;
      throw err;
    }
    serializedValue = String(num);
  } else if (existing.value_type === 'boolean') {
    serializedValue = String(Boolean(value === true || value === 'true'));
  } else {
    serializedValue = String(value ?? '').trim();
  }

  if (existing.value !== serializedValue) {
    db.prepare(
      `UPDATE system_settings SET value = ?, updated_by = ?, updated_at = datetime('now') WHERE key = ?`
    ).run(serializedValue, adminUser.id, key);

    logRequirementChange({
      entityType: 'system_setting',
      entityId: key,
      fieldName: existing.label,
      previousValue: existing.value,
      updatedValue: serializedValue,
      changedBy: adminUser,
      reason: reason || `Updated ${existing.label}`,
    });

    logAudit({
      actor: adminUser,
      action: 'UPDATE_SETTING',
      targetType: 'system_setting',
      targetId: key,
      details: `${existing.value} -> ${serializedValue} (${reason || 'No reason'})`,
    });

    emitAdminEvent('admin:settings_updated', { key, value: serializedValue });
  }

  return db.prepare('SELECT * FROM system_settings WHERE key = ?').get(key);
}

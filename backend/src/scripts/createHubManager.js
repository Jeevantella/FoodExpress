import bcrypt from 'bcryptjs';
import { db, initializeSchema } from '../config/db.js';

const DEV_EMAIL = 'hub.manager@foodexpress.local';
const DEV_PASSWORD = 'HubManager123!';

initializeSchema();

let hub = db
  .prepare('SELECT * FROM central_hubs WHERE is_active = 1 ORDER BY id ASC LIMIT 1')
  .get();

if (!hub) {
  db.prepare(
    `INSERT INTO central_hubs (name, city, latitude, longitude, is_active)
     VALUES (?, ?, ?, ?, 1)`
  ).run('FoodExpress Central Hub - Dev', 'Bengaluru', 12.9716, 77.5946);
  hub = db
    .prepare('SELECT * FROM central_hubs WHERE is_active = 1 ORDER BY id ASC LIMIT 1')
    .get();
}

const passwordHash = await bcrypt.hash(DEV_PASSWORD, 12);
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(DEV_EMAIL);
let userId;

if (existing) {
  userId = existing.id;
  db.prepare(
    `UPDATE users
     SET full_name = 'Development Hub Manager',
         mobile = '9999999999',
         password_hash = ?,
         role = 'hub_manager',
         status = 'active',
         is_verified = 1,
         is_active = 1,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(passwordHash, userId);
} else {
  const result = db
    .prepare(
      `INSERT INTO users
       (full_name, email, mobile, password_hash, role, status, is_verified, is_active)
       VALUES (?, ?, ?, ?, 'hub_manager', 'active', 1, 1)`
    )
    .run('Development Hub Manager', DEV_EMAIL, '9999999999', passwordHash);
  userId = Number(result.lastInsertRowid);
}

db.prepare(
  `INSERT INTO hub_managers (user_id, hub_id)
   VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET hub_id = excluded.hub_id`
).run(userId, hub.id);

const devInvite = db
  .prepare('SELECT id FROM hub_invites WHERE hub_id = ? AND invite_name = ?')
  .get(hub.id, 'development-manager');
if (!devInvite) {
  db.prepare(
    `INSERT INTO hub_invites
     (hub_id, invite_name, code_hash, expires_at, max_uses, uses_remaining)
     VALUES (?, 'development-manager', ?, datetime('now', '+365 days'), 100, 100)`
  ).run(hub.id, await bcrypt.hash('HUB-DEV-2026', 12));
}

console.log('Development hub manager ready.');
console.log(`Email: ${DEV_EMAIL}`);
console.log(`Password: ${DEV_PASSWORD}`);
console.log(`Central hub: ${hub.name} (ID ${hub.id})`);

db.close();

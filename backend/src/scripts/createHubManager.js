import bcrypt from 'bcryptjs';
import { db, initializeSchema } from '../config/db.js';

initializeSchema();

const HUB_MANAGERS = [
  { code: 'CBD_HUB', name: 'CBD Hub Manager', email: 'cbd.manager@foodexpress.local', password: 'CbdHub123!', latitude: 12.9716, longitude: 77.5946 },
  { code: 'SOUTH_HUB', name: 'South Hub Manager', email: 'south.manager@foodexpress.local', password: 'SouthHub123!', latitude: 12.9279, longitude: 77.6271 },
  { code: 'NORTH_HUB', name: 'North Hub Manager', email: 'north.manager@foodexpress.local', password: 'NorthHub123!', latitude: 13.0285, longitude: 77.5946 },
  { code: 'EAST_HUB', name: 'East Hub Manager', email: 'east.manager@foodexpress.local', password: 'EastHub123!', latitude: 12.9784, longitude: 77.6934 },
  { code: 'WEST_HUB', name: 'West Hub Manager', email: 'west.manager@foodexpress.local', password: 'WestHub123!', latitude: 12.9719, longitude: 77.5190 },
];

for (const account of HUB_MANAGERS) {
  const region = account.code.replace('_HUB', '').toLowerCase();
  const hubName = `FoodExpress Central Hub - ${region.charAt(0).toUpperCase()}${region.slice(1)}`;
  let hub = db.prepare('SELECT * FROM central_hubs WHERE code = ?').get(account.code)
    || db.prepare('SELECT * FROM central_hubs WHERE name = ?').get(hubName);
  if (!hub) {
    const result = db.prepare(
      `INSERT INTO central_hubs (code, name, city, latitude, longitude, is_active)
       VALUES (?, ?, 'Bengaluru', ?, ?, 1)`
    ).run(account.code, hubName, account.latitude, account.longitude);
    hub = db.prepare('SELECT * FROM central_hubs WHERE id = ?').get(Number(result.lastInsertRowid));
  } else {
    db.prepare('UPDATE central_hubs SET code = ?, is_active = 1 WHERE id = ?').run(account.code, hub.id);
  }

  const passwordHash = await bcrypt.hash(account.password, 12);
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(account.email);
  let userId;
  if (existing) {
    userId = existing.id;
    db.prepare(
      `UPDATE users
       SET full_name = ?, mobile = '9999999999', password_hash = ?, role = 'hub_manager',
           status = 'active', is_verified = 1, is_active = 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(account.name, passwordHash, userId);
  } else {
    const result = db.prepare(
      `INSERT INTO users
       (full_name, email, mobile, password_hash, role, status, is_verified, is_active)
       VALUES (?, ?, '9999999999', ?, 'hub_manager', 'active', 1, 1)`
    ).run(account.name, account.email, passwordHash);
    userId = Number(result.lastInsertRowid);
  }

  db.prepare(
    `INSERT INTO hub_managers (user_id, hub_id)
     VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET hub_id = excluded.hub_id`
  ).run(userId, hub.id);
}

console.log('\nDemo hub manager accounts');
console.log('Hub                              Hub ID  Email                                      Password');
for (const account of HUB_MANAGERS) {
  const hub = db.prepare('SELECT id, name FROM central_hubs WHERE code = ?').get(account.code);
  console.log(`${hub.name.padEnd(32)} ${String(hub.id).padEnd(7)} ${account.email.padEnd(42)} ${account.password}`);
}

db.close();

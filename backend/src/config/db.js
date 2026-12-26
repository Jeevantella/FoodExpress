import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { env } from './env.js';

const dbDir = path.dirname(env.dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(env.dbPath);

// Configure SQLite pragmas for integrity, performance, and concurrency
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

/**
 * Execute a callback inside an IMMEDIATE SQLite transaction.
 * Guarantees atomicity for order placement, delivery assignment, and capacity updates.
 */
export function runTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }
}

export function initializeSchema() {
  db.exec(`
    -- 1. Users & Role-based Accounts (Customers and Admins)
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      mobile TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
      is_verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 2. Admin Metadata Profile (tracks preconfigured / admin-created accounts)
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL DEFAULT 'Operations Admin',
      permissions TEXT NOT NULL DEFAULT 'full',
      created_by INTEGER,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    -- 3. OTP Verifications
    CREATE TABLE IF NOT EXISTS otp_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL COLLATE NOCASE,
      purpose TEXT NOT NULL CHECK(purpose IN ('signup', 'signin', 'admin_signin', 'password_reset')),
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      last_sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 4. Customer Addresses
    CREATE TABLE IF NOT EXISTS customer_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT 'Home',
      house_number TEXT DEFAULT '',
      street_area TEXT DEFAULT '',
      address_line TEXT NOT NULL,
      landmark TEXT DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      state TEXT DEFAULT '',
      pincode TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 5. Food Categories
    CREATE TABLE IF NOT EXISTS food_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 6. Restaurants
    CREATE TABLE IF NOT EXISTS restaurants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT DEFAULT '',
      address TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      service_radius_km REAL NOT NULL DEFAULT 15,
      rating REAL NOT NULL DEFAULT 4.2,
      review_count INTEGER NOT NULL DEFAULT 0,
      avg_prep_minutes INTEGER NOT NULL DEFAULT 22,
      max_active_orders INTEGER NOT NULL DEFAULT 15,
      active_order_count INTEGER NOT NULL DEFAULT 0,
      image_url TEXT NOT NULL,
      is_veg_only INTEGER NOT NULL DEFAULT 0,
      is_open INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 7. Food Items
    CREATE TABLE IF NOT EXISTS food_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      restaurant_id INTEGER NOT NULL,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL CHECK(price >= 0),
      is_veg INTEGER NOT NULL DEFAULT 1,
      is_available INTEGER NOT NULL DEFAULT 1,
      is_popular INTEGER NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 4.3,
      prep_minutes INTEGER NOT NULL DEFAULT 18,
      image_url TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES food_categories(id) ON DELETE RESTRICT
    );

    -- 8. Shopping Cart & Cart Items
    CREATE TABLE IF NOT EXISTS shopping_carts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      restaurant_id INTEGER,
      coupon_code TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cart_id INTEGER NOT NULL,
      food_item_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      special_instructions TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(cart_id, food_item_id),
      FOREIGN KEY (cart_id) REFERENCES shopping_carts(id) ON DELETE CASCADE,
      FOREIGN KEY (food_item_id) REFERENCES food_items(id) ON DELETE CASCADE
    );

    -- 9. Coupons
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'flat')),
      discount_value REAL NOT NULL CHECK(discount_value > 0),
      min_order_amount REAL NOT NULL DEFAULT 0,
      max_discount REAL NOT NULL DEFAULT 500,
      is_active INTEGER NOT NULL DEFAULT 1,
      valid_until TEXT,
      usage_limit INTEGER DEFAULT NULL,
      used_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 10. Delivery Partners
    CREATE TABLE IF NOT EXISTS delivery_partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      vehicle_type TEXT NOT NULL CHECK(vehicle_type IN ('Bike', 'Scooter', 'EV Scooter', 'Bicycle')),
      current_lat REAL NOT NULL,
      current_lng REAL NOT NULL,
      availability_status TEXT NOT NULL DEFAULT 'available' CHECK(availability_status IN ('available', 'busy', 'offline')),
      active_orders_count INTEGER NOT NULL DEFAULT 0,
      max_capacity INTEGER NOT NULL DEFAULT 3,
      completed_deliveries INTEGER NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 4.6,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 11. Orders
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      restaurant_id INTEGER NOT NULL,
      address_id INTEGER,
      delivery_address_snapshot TEXT NOT NULL,
      delivery_lat REAL NOT NULL,
      delivery_lng REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Order Placed' CHECK(status IN (
        'Order Placed',
        'Order Confirmed',
        'Preparing Food',
        'Ready for Pickup',
        'Delivery Partner Assigned',
        'Picked Up',
        'Out for Delivery',
        'Delivered',
        'Cancelled',
        'Rejected'
      )),
      queue_status TEXT NOT NULL DEFAULT 'queued' CHECK(queue_status IN ('queued', 'processing', 'assigned', 'completed', 'cancelled')),
      queue_position INTEGER DEFAULT NULL,
      subtotal REAL NOT NULL,
      delivery_charge REAL NOT NULL,
      peak_charge REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      locked_pricing_snapshot TEXT NOT NULL,
      coupon_code TEXT,
      special_instructions TEXT DEFAULT '',
      cancellation_reason TEXT,
      cancelled_by TEXT,
      estimated_delivery_minutes INTEGER NOT NULL DEFAULT 35,
      estimated_delivery_at TEXT,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('cod', 'online')),
      payment_status TEXT NOT NULL DEFAULT 'Pending Collection' CHECK(payment_status IN ('Pending Collection', 'SIMULATED_PAID', 'pending', 'paid', 'refunded', 'failed')),
      is_simulated INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT UNIQUE,
      modification_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT,
      FOREIGN KEY (address_id) REFERENCES customer_addresses(id) ON DELETE SET NULL
    );

    -- 12. Order Items
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      food_item_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      total_price REAL NOT NULL,
      special_instructions TEXT DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (food_item_id) REFERENCES food_items(id) ON DELETE RESTRICT
    );

    -- 13. Delivery Assignments
    CREATE TABLE IF NOT EXISTS delivery_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      partner_id INTEGER NOT NULL,
      assignment_mode TEXT NOT NULL DEFAULT 'auto' CHECK(assignment_mode IN ('auto', 'manual', 'reassigned')),
      assignment_score REAL DEFAULT 0,
      distance_km REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned', 'picked_up', 'delivered', 'reassigned', 'cancelled')),
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      notes TEXT DEFAULT '',
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (partner_id) REFERENCES delivery_partners(id) ON DELETE RESTRICT
    );

    -- 14. Order Tracking (Timeline + GPS coordinates)
    CREATE TABLE IF NOT EXISTS order_tracking (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      description TEXT NOT NULL,
      partner_lat REAL,
      partner_lng REAL,
      is_simulated_gps INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    -- 15. Payments
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL CHECK(method IN ('cod', 'online')),
      status TEXT NOT NULL DEFAULT 'Pending Collection' CHECK(status IN ('Pending Collection', 'SIMULATED_PAID', 'pending', 'paid', 'refunded', 'failed')),
      transaction_ref TEXT NOT NULL,
      paid_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- 16. Reviews & Complaints
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      restaurant_id INTEGER NOT NULL,
      partner_id INTEGER,
      food_rating INTEGER NOT NULL CHECK(food_rating BETWEEN 1 AND 5),
      delivery_rating INTEGER CHECK(delivery_rating BETWEEN 1 AND 5),
      comment TEXT DEFAULT '',
      is_complaint INTEGER NOT NULL DEFAULT 0,
      admin_response TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'resolved')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
      FOREIGN KEY (partner_id) REFERENCES delivery_partners(id) ON DELETE SET NULL
    );

    -- 17. Notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      order_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
    );

    -- 18. System Settings (Dynamic Changing Requirements Configuration)
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'string' CHECK(value_type IN ('string', 'number', 'boolean', 'json')),
      category TEXT NOT NULL DEFAULT 'general',
      label TEXT NOT NULL,
      description TEXT DEFAULT '',
      updated_by INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
    );

    -- 19. Requirement Change Logs
    CREATE TABLE IF NOT EXISTS requirement_change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      field_name TEXT NOT NULL,
      previous_value TEXT NOT NULL,
      updated_value TEXT NOT NULL,
      changed_by_id INTEGER,
      changed_by_name TEXT NOT NULL,
      changed_by_role TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (changed_by_id) REFERENCES users(id) ON DELETE SET NULL
    );

    -- 20. Admin Audit Logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
    );

    -- Indexes for Peak-Time Performance & Pagination
    CREATE INDEX IF NOT EXISTS idx_otp_email_purpose ON otp_verifications(email, purpose, created_at);
    CREATE INDEX IF NOT EXISTS idx_food_restaurant ON food_items(restaurant_id, is_available);
    CREATE INDEX IF NOT EXISTS idx_food_category ON food_items(category_id, is_veg);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, queue_status, created_at);
    CREATE INDEX IF NOT EXISTS idx_orders_restaurant ON orders(restaurant_id, status);
    CREATE INDEX IF NOT EXISTS idx_orders_simulated ON orders(is_simulated, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_tracking_order ON order_tracking(order_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_assignments_order ON delivery_assignments(order_id, status);
    CREATE INDEX IF NOT EXISTS idx_assignments_partner ON delivery_assignments(partner_id, status);
    CREATE INDEX IF NOT EXISTS idx_partners_avail ON delivery_partners(availability_status, active_orders_count);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_req_logs_created ON requirement_change_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  `);

  const restCols = db.prepare('PRAGMA table_info(restaurants)').all().map((c) => c.name);
  if (!restCols.includes('service_radius_km')) {
    db.exec(`ALTER TABLE restaurants ADD COLUMN service_radius_km REAL NOT NULL DEFAULT 15`);
  }
}

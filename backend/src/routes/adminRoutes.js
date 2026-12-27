import express from 'express';
import bcrypt from 'bcryptjs';
import { db, runTransaction } from '../config/db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { isStrongPassword, isValidEmail, isValidMobile, parsePagination, sanitizeText } from '../middleware/validate.js';
import { getAllSettingsRaw, logAudit, logRequirementChange, updateSystemSetting } from '../services/settingsService.js';
import {
  assignBestPartnerForOrder,
  reassignOrdersForUnavailablePartner,
  releasePartnerForOrder,
} from '../services/deliveryAssignmentService.js';
import {
  clearSimulatedTraffic,
  getPeakLoadSnapshot,
  processPendingQueue,
  simulatePeakTraffic,
} from '../services/peakLoadService.js';
import { emitAdminEvent, emitNotification, emitOrderUpdate } from '../services/socketService.js';
import { ORDER_STATUS_STEPS } from './trackingRoutes.js';

const router = express.Router();

// Every admin route requires JWT authentication + admin role
router.use(authenticate, requireRole('admin'));

router.get('/hubs', (_req, res) => {
  const hubs = db.prepare('SELECT id, name, city, latitude, longitude FROM central_hubs WHERE is_active = 1 ORDER BY id').all();
  res.json({ hubs });
});

router.post('/hub-managers', async (req, res, next) => {
  try {
    const fullName = sanitizeText(req.body.full_name ?? req.body.fullName, 100);
    const email = sanitizeText(req.body.email, 120).toLowerCase();
    const mobile = sanitizeText(req.body.mobile, 15);
    const password = String(req.body.password || '');
    const hubId = Number(req.body.hub_id ?? req.body.hubId);

    if (!fullName || fullName.length < 2 || !isValidEmail(email) || !isValidMobile(mobile)) {
      return res.status(400).json({ error: 'Valid name, email, and 10-digit mobile number are required.' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    const hub = db.prepare('SELECT id, name FROM central_hubs WHERE id = ? AND is_active = 1').get(hubId);
    if (!hub) return res.status(400).json({ error: 'Select an active Central Hub.' });
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = runTransaction(() => {
      const result = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile, password_hash, role, is_verified, is_active)
           VALUES (?, ?, ?, ?, 'hub_manager', 1, 1)`
        )
        .run(fullName, email, mobile, passwordHash);
      const userId = result.lastInsertRowid;
      db.prepare('INSERT INTO hub_managers (user_id, hub_id) VALUES (?, ?)').run(userId, hub.id);
      return db.prepare('SELECT id, full_name, email, mobile, role, is_verified FROM users WHERE id = ?').get(userId);
    });

    logAudit({
      actor: req.user,
      action: 'CREATE_HUB_MANAGER',
      targetType: 'hub_manager',
      targetId: user.id,
      details: `Assigned ${user.email} to ${hub.name}`,
    });
    res.status(201).json({ manager: { ...user, hub_id: hub.id, hub_name: hub.name } });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 1. MINIMAL DASHBOARD KPIs (Exact 7 Metrics)
// ============================================================================

router.get('/dashboard', (_req, res) => {
  const kpis = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM orders WHERE is_simulated = 0) AS totalOrders,
        (SELECT COUNT(*) FROM orders WHERE is_simulated = 0 AND status NOT IN ('Delivered', 'Cancelled', 'Rejected')) AS activeOrders,
        (SELECT COUNT(*) FROM orders WHERE is_simulated = 0 AND status = 'Delivered') AS completedOrders,
        (SELECT COUNT(*) FROM orders WHERE is_simulated = 0 AND status IN ('Cancelled', 'Rejected')) AS cancelledOrders,
        (SELECT COALESCE(ROUND(SUM(total_amount), 2), 0) FROM orders WHERE is_simulated = 0 AND status NOT IN ('Cancelled', 'Rejected')) AS totalRevenue,
        (SELECT COUNT(*) FROM users WHERE role = 'customer') AS registeredCustomers,
        (SELECT COUNT(*) FROM delivery_partners WHERE availability_status != 'offline' AND active_orders_count < max_capacity) AS availablePartners,
        (SELECT COUNT(*) FROM delivery_partners) AS totalPartners`
    )
    .get();

  res.json({ kpis });
});

// ============================================================================
// 2. RESTAURANTS, CATEGORIES & FOOD ITEMS
// ============================================================================

router.get('/restaurants', (_req, res) => {
  const restaurants = db.prepare('SELECT * FROM restaurants ORDER BY id DESC').all();
  const categories = db.prepare('SELECT * FROM food_categories ORDER BY sort_order ASC, id ASC').all();
  res.json({ restaurants, categories });
});

router.post('/restaurants', (req, res) => {
  const name = sanitizeText(req.body.name, 120);
  const cuisine = sanitizeText(req.body.cuisine, 120);
  const description = sanitizeText(req.body.description || '', 300);
  const address = sanitizeText(req.body.address, 250);
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  const serviceRadiusKm = req.body.service_radius_km != null && req.body.service_radius_km !== '' ? Number(req.body.service_radius_km) : 15;
  const avgPrep = Math.max(5, Number(req.body.avg_prep_minutes ?? 20));
  const maxActive = Math.max(1, Number(req.body.max_active_orders ?? 15));
  const imageUrl =
    sanitizeText(req.body.image_url || '', 400) ||
    'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80';
  const isVegOnly = req.body.is_veg_only ? 1 : 0;

  if (!name || !cuisine || !address) {
    return res.status(400).json({ error: 'Name, cuisine, and address are required.' });
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'Valid restaurant latitude (-90 to 90) and longitude (-180 to 180) are required.' });
  }
  if (!Number.isFinite(serviceRadiusKm) || serviceRadiusKm <= 0 || serviceRadiusKm > 200) {
    return res.status(400).json({ error: 'Service radius must be between 0.5 and 200 km.' });
  }

  const info = db
    .prepare(
      `INSERT INTO restaurants (name, cuisine, description, address, latitude, longitude, service_radius_km, avg_prep_minutes, max_active_orders, image_url, is_veg_only)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(name, cuisine, description, address, latitude, longitude, serviceRadiusKm, avgPrep, maxActive, imageUrl, isVegOnly);

  logRequirementChange({
    entityType: 'restaurant',
    entityId: info.lastInsertRowid,
    fieldName: 'new_restaurant',
    previousValue: 'none',
    updatedValue: `${name} (${latitude}, ${longitude}, ${serviceRadiusKm} km)`,
    changedBy: req.user,
    reason: req.body.reason || 'Added new restaurant with location & service radius',
  });
  logAudit({ actor: req.user, action: 'CREATE_RESTAURANT', targetType: 'restaurant', targetId: info.lastInsertRowid, details: name });

  res.status(201).json({ restaurant: db.prepare('SELECT * FROM restaurants WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/restaurants/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Restaurant not found.' });

  const name = sanitizeText(req.body.name ?? existing.name, 120);
  const cuisine = sanitizeText(req.body.cuisine ?? existing.cuisine, 120);
  const description = sanitizeText(req.body.description ?? existing.description, 300);
  const address = sanitizeText(req.body.address ?? existing.address, 250);
  const latitude = req.body.latitude !== undefined ? Number(req.body.latitude) : existing.latitude;
  const longitude = req.body.longitude !== undefined ? Number(req.body.longitude) : existing.longitude;
  const serviceRadiusKm =
    req.body.service_radius_km !== undefined ? Number(req.body.service_radius_km) : Number(existing.service_radius_km ?? 15);
  const avgPrep = Math.max(5, Number(req.body.avg_prep_minutes ?? existing.avg_prep_minutes));
  const maxActive = Math.max(1, Number(req.body.max_active_orders ?? existing.max_active_orders));
  const isOpen = req.body.is_open !== undefined ? (req.body.is_open ? 1 : 0) : existing.is_open;
  const isVegOnly = req.body.is_veg_only !== undefined ? (req.body.is_veg_only ? 1 : 0) : existing.is_veg_only;
  const imageUrl = sanitizeText(req.body.image_url ?? existing.image_url, 400) || existing.image_url;

  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'Valid latitude (-90 to 90) and longitude (-180 to 180) are required.' });
  }
  if (!Number.isFinite(serviceRadiusKm) || serviceRadiusKm <= 0 || serviceRadiusKm > 200) {
    return res.status(400).json({ error: 'Service radius must be between 0.5 and 200 km.' });
  }

  if (maxActive !== existing.max_active_orders) {
    logRequirementChange({
      entityType: 'restaurant',
      entityId: existing.name,
      fieldName: 'max_active_orders',
      previousValue: existing.max_active_orders,
      updatedValue: maxActive,
      changedBy: req.user,
      reason: req.body.reason || 'Updated restaurant order capacity',
    });
  }
  if (avgPrep !== existing.avg_prep_minutes) {
    logRequirementChange({
      entityType: 'restaurant',
      entityId: existing.name,
      fieldName: 'avg_prep_minutes',
      previousValue: existing.avg_prep_minutes,
      updatedValue: avgPrep,
      changedBy: req.user,
      reason: req.body.reason || 'Updated preparation time estimate',
    });
  }
  if (serviceRadiusKm !== Number(existing.service_radius_km ?? 15)) {
    logRequirementChange({
      entityType: 'restaurant',
      entityId: existing.name,
      fieldName: 'service_radius_km',
      previousValue: `${existing.service_radius_km ?? 15} km`,
      updatedValue: `${serviceRadiusKm} km`,
      changedBy: req.user,
      reason: req.body.reason || 'Updated restaurant delivery service radius',
    });
  }
  if (latitude !== existing.latitude || longitude !== existing.longitude) {
    logRequirementChange({
      entityType: 'restaurant',
      entityId: existing.name,
      fieldName: 'location_coordinates',
      previousValue: `${existing.latitude}, ${existing.longitude}`,
      updatedValue: `${latitude}, ${longitude}`,
      changedBy: req.user,
      reason: req.body.reason || 'Updated restaurant GPS coordinates',
    });
  }

  db.prepare(
    `UPDATE restaurants SET name = ?, cuisine = ?, description = ?, address = ?, latitude = ?, longitude = ?, service_radius_km = ?,
     avg_prep_minutes = ?, max_active_orders = ?, is_open = ?, is_veg_only = ?, image_url = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(name, cuisine, description, address, latitude, longitude, serviceRadiusKm, avgPrep, maxActive, isOpen, isVegOnly, imageUrl, id);

  logAudit({ actor: req.user, action: 'UPDATE_RESTAURANT', targetType: 'restaurant', targetId: id, details: `${name} (${serviceRadiusKm} km)` });
  res.json({ restaurant: db.prepare('SELECT * FROM restaurants WHERE id = ?').get(id) });
});

router.delete('/restaurants/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Restaurant not found.' });

  const hasOrders = db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE restaurant_id = ?').get(id).cnt;
  if (hasOrders > 0) {
    db.prepare('UPDATE restaurants SET is_open = 0 WHERE id = ?').run(id);
    return res.json({ message: 'Restaurant has historical orders so it was closed instead of deleted.', softDeleted: true });
  }

  db.prepare('DELETE FROM restaurants WHERE id = ?').run(id);
  logAudit({ actor: req.user, action: 'DELETE_RESTAURANT', targetType: 'restaurant', targetId: id, details: existing.name });
  res.json({ message: 'Restaurant deleted.' });
});

router.post('/categories', (req, res) => {
  const name = sanitizeText(req.body.name, 80);
  if (!name) return res.status(400).json({ error: 'Category name is required.' });
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const description = sanitizeText(req.body.description || '', 200);
  const imageUrl =
    sanitizeText(req.body.image_url || '', 400) ||
    'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80';

  const info = db
    .prepare('INSERT INTO food_categories (name, slug, description, image_url) VALUES (?, ?, ?, ?)')
    .run(name, slug, description, imageUrl);

  logRequirementChange({
    entityType: 'category',
    entityId: info.lastInsertRowid,
    fieldName: 'new_category',
    previousValue: 'none',
    updatedValue: name,
    changedBy: req.user,
    reason: req.body.reason || 'Added new food category',
  });
  res.status(201).json({ category: db.prepare('SELECT * FROM food_categories WHERE id = ?').get(info.lastInsertRowid) });
});

router.get('/food-items', (req, res) => {
  const restaurantId = req.query.restaurantId ? Number(req.query.restaurantId) : null;
  const items = restaurantId
    ? db
        .prepare(
          `SELECT fi.*, r.name AS restaurant_name, fc.name AS category_name
           FROM food_items fi JOIN restaurants r ON r.id = fi.restaurant_id JOIN food_categories fc ON fc.id = fi.category_id
           WHERE fi.restaurant_id = ? ORDER BY fi.id DESC`
        )
        .all(restaurantId)
    : db
        .prepare(
          `SELECT fi.*, r.name AS restaurant_name, fc.name AS category_name
           FROM food_items fi JOIN restaurants r ON r.id = fi.restaurant_id JOIN food_categories fc ON fc.id = fi.category_id
           ORDER BY fi.id DESC`
        )
        .all();
  res.json({ items });
});

router.post('/food-items', (req, res) => {
  const restaurantId = Number(req.body.restaurant_id);
  const categoryId = Number(req.body.category_id);
  const name = sanitizeText(req.body.name, 120);
  const description = sanitizeText(req.body.description || '', 300);
  const price = Number(req.body.price);
  const isVeg = req.body.is_veg !== undefined ? (req.body.is_veg ? 1 : 0) : 1;
  const isPopular = req.body.is_popular ? 1 : 0;
  const prepMinutes = Math.max(5, Number(req.body.prep_minutes ?? 18));
  const imageUrl =
    sanitizeText(req.body.image_url || '', 400) ||
    'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80';

  if (!restaurantId || !categoryId || !name || Number.isNaN(price) || price < 0) {
    return res.status(400).json({ error: 'Valid restaurant, category, name, and price are required.' });
  }

  const info = db
    .prepare(
      `INSERT INTO food_items (restaurant_id, category_id, name, description, price, is_veg, is_popular, prep_minutes, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(restaurantId, categoryId, name, description, price, isVeg, isPopular, prepMinutes, imageUrl);

  logAudit({ actor: req.user, action: 'CREATE_FOOD_ITEM', targetType: 'food_item', targetId: info.lastInsertRowid, details: `${name} (₹${price})` });
  res.status(201).json({ item: db.prepare('SELECT * FROM food_items WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/food-items/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM food_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Food item not found.' });

  const name = sanitizeText(req.body.name ?? existing.name, 120);
  const description = sanitizeText(req.body.description ?? existing.description, 300);
  const price = req.body.price !== undefined ? Number(req.body.price) : existing.price;
  const categoryId = req.body.category_id ? Number(req.body.category_id) : existing.category_id;
  const isVeg = req.body.is_veg !== undefined ? (req.body.is_veg ? 1 : 0) : existing.is_veg;
  const isAvailable = req.body.is_available !== undefined ? (req.body.is_available ? 1 : 0) : existing.is_available;
  const isPopular = req.body.is_popular !== undefined ? (req.body.is_popular ? 1 : 0) : existing.is_popular;
  const imageUrl = sanitizeText(req.body.image_url ?? existing.image_url, 400) || existing.image_url;

  if (price !== existing.price) {
    logRequirementChange({
      entityType: 'food_item',
      entityId: existing.name,
      fieldName: 'price',
      previousValue: `₹${existing.price}`,
      updatedValue: `₹${price}`,
      changedBy: req.user,
      reason: req.body.reason || 'Menu price updated (existing confirmed orders retain locked prices)',
    });
  }
  if (isAvailable !== existing.is_available) {
    logRequirementChange({
      entityType: 'food_item',
      entityId: existing.name,
      fieldName: 'availability',
      previousValue: existing.is_available ? 'Available' : 'Unavailable',
      updatedValue: isAvailable ? 'Available' : 'Unavailable',
      changedBy: req.user,
      reason: req.body.reason || 'Menu item availability updated',
    });
  }

  db.prepare(
    `UPDATE food_items SET name = ?, description = ?, price = ?, category_id = ?, is_veg = ?, is_available = ?, is_popular = ?, image_url = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(name, description, price, categoryId, isVeg, isAvailable, isPopular, imageUrl, id);

  logAudit({ actor: req.user, action: 'UPDATE_FOOD_ITEM', targetType: 'food_item', targetId: id, details: `${name} (₹${price}, avail=${isAvailable})` });
  res.json({ item: db.prepare('SELECT * FROM food_items WHERE id = ?').get(id) });
});

router.delete('/food-items/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM food_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Food item not found.' });

  const inOrders = db.prepare('SELECT COUNT(*) AS cnt FROM order_items WHERE food_item_id = ?').get(id).cnt;
  if (inOrders > 0) {
    db.prepare('UPDATE food_items SET is_available = 0 WHERE id = ?').run(id);
    return res.json({ message: 'Item appears in historical orders so it was marked unavailable instead of deleted.', softDeleted: true });
  }
  db.prepare('DELETE FROM food_items WHERE id = ?').run(id);
  logAudit({ actor: req.user, action: 'DELETE_FOOD_ITEM', targetType: 'food_item', targetId: id, details: existing.name });
  res.json({ message: 'Food item deleted.' });
});

// ============================================================================
// 3. CUSTOMER MANAGEMENT
// ============================================================================

router.get('/customers', (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 20, 100);
  const customers = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.mobile, u.is_verified, u.is_active, u.created_at,
              (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.is_simulated = 0) AS order_count,
              (SELECT COALESCE(ROUND(SUM(o.total_amount), 2), 0) FROM orders o WHERE o.user_id = u.id AND o.is_simulated = 0 AND o.status NOT IN ('Cancelled', 'Rejected')) AS total_spent
       FROM users u
       WHERE u.role = 'customer'
       ORDER BY u.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'customer'`).get().cnt;
  res.json({ customers, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

router.put('/customers/:id/toggle-active', (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'customer'`).get(id);
  if (!user) return res.status(404).json({ error: 'Customer not found.' });
  const nextActive = user.is_active ? 0 : 1;
  db.prepare(`UPDATE users SET is_active = ?, token_version = token_version + 1 WHERE id = ?`).run(nextActive, id);
  logAudit({ actor: req.user, action: nextActive ? 'ACTIVATE_CUSTOMER' : 'SUSPEND_CUSTOMER', targetType: 'user', targetId: id, details: user.email });
  res.json({ message: `Customer ${nextActive ? 'activated' : 'suspended'}.`, is_active: Boolean(nextActive) });
});

// ============================================================================
// 4. DELIVERY PARTNERS & SIMULATION PANEL
// ============================================================================

router.get('/delivery-partners', (_req, res) => {
  const partners = db.prepare('SELECT * FROM delivery_partners ORDER BY id ASC').all();
  res.json({ partners });
});

router.post('/delivery-partners', (req, res) => {
  const name = sanitizeText(req.body.name, 100);
  const mobile = sanitizeText(req.body.mobile, 15);
  const vehicleType = ['Bike', 'Scooter', 'EV Scooter', 'Bicycle'].includes(req.body.vehicle_type)
    ? req.body.vehicle_type
    : 'Bike';
  const maxCapacity = Math.max(1, Math.min(10, Number(req.body.max_capacity ?? 3)));
  const currentLat = Number(req.body.current_lat ?? 12.9716);
  const currentLng = Number(req.body.current_lng ?? 77.5946);
  const partnerCode = `DP-${String(Date.now()).slice(-4)}`;

  if (!name || !isValidMobile(mobile)) {
    return res.status(400).json({ error: 'Valid name and 10-digit mobile number are required.' });
  }

  const info = db
    .prepare(
      `INSERT INTO delivery_partners (partner_code, name, mobile, vehicle_type, current_lat, current_lng, max_capacity)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(partnerCode, name, mobile, vehicleType, currentLat, currentLng, maxCapacity);

  logAudit({ actor: req.user, action: 'CREATE_PARTNER', targetType: 'delivery_partner', targetId: info.lastInsertRowid, details: name });
  processPendingQueue();
  res.status(201).json({ partner: db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/delivery-partners/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Delivery partner not found.' });

  const name = sanitizeText(req.body.name ?? existing.name, 100);
  const mobile = sanitizeText(req.body.mobile ?? existing.mobile, 15);
  const vehicleType = req.body.vehicle_type ?? existing.vehicle_type;
  const maxCapacity = Math.max(1, Math.min(10, Number(req.body.max_capacity ?? existing.max_capacity)));
  const availability = ['available', 'busy', 'offline'].includes(req.body.availability_status)
    ? req.body.availability_status
    : existing.availability_status;
  const lat = Number(req.body.current_lat ?? existing.current_lat);
  const lng = Number(req.body.current_lng ?? existing.current_lng);

  db.prepare(
    `UPDATE delivery_partners
     SET name = ?, mobile = ?, vehicle_type = ?, max_capacity = ?, availability_status = ?, current_lat = ?, current_lng = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(name, mobile, vehicleType, maxCapacity, availability, lat, lng, id);

  let reassigned = [];
  if (availability === 'offline' && existing.availability_status !== 'offline') {
    reassigned = reassignOrdersForUnavailablePartner(id, req.user);
  } else if (availability === 'available') {
    processPendingQueue();
  }

  logAudit({
    actor: req.user,
    action: 'UPDATE_PARTNER',
    targetType: 'delivery_partner',
    targetId: id,
    details: `${name} status=${availability}, cap=${maxCapacity}`,
  });

  emitAdminEvent('admin:partners_updated', { partnerId: id });
  res.json({
    partner: db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(id),
    reassigned,
  });
});

router.post('/delivery-partners/:id/simulate-move', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Delivery partner not found.' });

  const lat = req.body.current_lat != null ? Number(req.body.current_lat) : existing.current_lat + (Math.random() - 0.5) * 0.01;
  const lng = req.body.current_lng != null ? Number(req.body.current_lng) : existing.current_lng + (Math.random() - 0.5) * 0.01;
  const availability = ['available', 'busy', 'offline'].includes(req.body.availability_status)
    ? req.body.availability_status
    : existing.availability_status;

  db.prepare(
    `UPDATE delivery_partners SET current_lat = ?, current_lng = ?, availability_status = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(Math.round(lat * 100000) / 100000, Math.round(lng * 100000) / 100000, availability, id);

  if (availability === 'offline') {
    reassignOrdersForUnavailablePartner(id, req.user);
  } else if (availability === 'available') {
    processPendingQueue();
  }

  emitAdminEvent('admin:partners_updated', { partnerId: id });
  res.json({ partner: db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(id) });
});

router.delete('/delivery-partners/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Delivery partner not found.' });
  if (existing.active_orders_count > 0) {
    return res.status(400).json({ error: 'Reassign active orders or set partner offline before deleting.' });
  }
  db.prepare('DELETE FROM delivery_partners WHERE id = ?').run(id);
  res.json({ message: 'Delivery partner deleted.' });
});

// ============================================================================
// 5. INCOMING ORDERS, STATUS UPDATES & ASSIGNMENT
// ============================================================================

router.get('/orders', (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 25, 100);
  const status = req.query.status || '';
  const type = req.query.type || 'real'; // Default to real customer orders in Incoming Orders
  const q = sanitizeText(req.query.q || '', 80);

  const conditions = ['1 = 1'];
  const params = [];

  if (type === 'real') conditions.push('o.is_simulated = 0');
  else if (type === 'simulated') conditions.push('o.is_simulated = 1');

  if (status) {
    conditions.push('o.status = ?');
    params.push(status);
  }
  if (q) {
    conditions.push('(o.order_number LIKE ? OR u.full_name LIKE ? OR r.name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  const where = conditions.join(' AND ');
  const orders = db
    .prepare(
      `SELECT o.*, u.full_name AS customer_name, u.mobile AS customer_mobile, u.email AS customer_email,
              r.name AS restaurant_name, r.address AS restaurant_address
       FROM orders o
       JOIN users u ON u.id = o.user_id
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE ${where}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  const enriched = orders.map((o) => {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
    const assignment = db
      .prepare(
        `SELECT da.*, dp.name AS partner_name, dp.mobile AS partner_mobile, dp.vehicle_type, dp.partner_code
         FROM delivery_assignments da JOIN delivery_partners dp ON dp.id = da.partner_id
         WHERE da.order_id = ? AND da.status IN ('assigned', 'picked_up', 'delivered')
         ORDER BY da.id DESC LIMIT 1`
      )
      .get(o.id);
    return { ...o, items, assignment: assignment || null };
  });

  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM orders o JOIN users u ON u.id = o.user_id JOIN restaurants r ON r.id = o.restaurant_id WHERE ${where}`
    )
    .get(...params).cnt;

  res.json({
    orders: enriched,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

router.post('/orders/:id/accept', (req, res) => {
  const orderId = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status !== 'Order Placed') {
    return res.status(400).json({ error: `Order cannot be accepted from status "${order.status}".` });
  }

  db.prepare(`UPDATE orders SET status = 'Order Confirmed', queue_status = 'processing', updated_at = datetime('now') WHERE id = ?`).run(orderId);
  db.prepare(
    `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
     VALUES (?, 'Order Confirmed', 'Restaurant accepted and confirmed the order', 1)`
  ).run(orderId);

  if (!order.is_simulated) {
    const n = db
      .prepare(`INSERT INTO notifications (user_id, title, message, type, order_id) VALUES (?, 'Order Confirmed', ?, 'success', ?)`)
      .run(order.user_id, `Your order #${order.order_number} has been confirmed by the restaurant!`, orderId);
    emitNotification(order.user_id, db.prepare('SELECT * FROM notifications WHERE id = ?').get(n.lastInsertRowid));
  }

  emitOrderUpdate(orderId, order.user_id, { orderId, orderNumber: order.order_number, status: 'Order Confirmed' });
  logAudit({ actor: req.user, action: 'ACCEPT_ORDER', targetType: 'order', targetId: order.order_number });
  res.json({ message: 'Order confirmed.' });
});

router.post('/orders/:id/reject', (req, res) => {
  const orderId = Number(req.params.id);
  const reason = sanitizeText(req.body.reason || 'Rejected by restaurant/admin due to item unavailability', 200);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) {
    return res.status(400).json({ error: `Order is already ${order.status}.` });
  }

  runTransaction(() => {
    db.prepare(
      `UPDATE orders SET status = 'Rejected', queue_status = 'cancelled', cancellation_reason = ?, cancelled_by = 'admin',
       payment_status = CASE WHEN payment_status IN ('paid', 'SIMULATED_PAID') THEN 'refunded' ELSE payment_status END,
       updated_at = datetime('now') WHERE id = ?`
    ).run(reason, orderId);
    db.prepare(`UPDATE payments SET status = CASE WHEN status IN ('paid', 'SIMULATED_PAID') THEN 'refunded' ELSE 'failed' END WHERE order_id = ?`).run(orderId);
    const restaurantIds = db
      .prepare('SELECT restaurant_id FROM order_suborders WHERE parent_order_id = ?')
      .all(orderId)
      .map((row) => row.restaurant_id);
    for (const restaurantId of restaurantIds.length ? restaurantIds : [order.restaurant_id]) {
      db.prepare(`UPDATE restaurants SET active_order_count = MAX(0, active_order_count - 1) WHERE id = ?`).run(
        restaurantId
      );
    }
    db.prepare(`UPDATE order_suborders SET status = 'Rejected' WHERE parent_order_id = ?`).run(orderId);
    db.prepare(`UPDATE multi_restaurant_orders SET consolidation_status = 'Rejected' WHERE order_id = ?`).run(orderId);
    db.prepare(
      `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
       VALUES (?, 'Rejected', ?, 1)`
    ).run(orderId, `Order rejected: ${reason}`);
  });

  releasePartnerForOrder(orderId, { markDelivered: false });
  processPendingQueue();

  if (!order.is_simulated) {
    const n = db
      .prepare(`INSERT INTO notifications (user_id, title, message, type, order_id) VALUES (?, 'Order Rejected', ?, 'error', ?)`)
      .run(order.user_id, `Order #${order.order_number} was rejected: ${reason}.`, orderId);
    emitNotification(order.user_id, db.prepare('SELECT * FROM notifications WHERE id = ?').get(n.lastInsertRowid));
  }

  emitOrderUpdate(orderId, order.user_id, { orderId, orderNumber: order.order_number, status: 'Rejected' });
  logAudit({ actor: req.user, action: 'REJECT_ORDER', targetType: 'order', targetId: order.order_number, details: reason });
  res.json({ message: 'Order rejected.' });
});

router.put('/orders/:id/status', (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const nextStatus = req.body.status;
    if (!ORDER_STATUS_STEPS.includes(nextStatus)) {
      return res.status(400).json({ error: `Invalid order status: ${nextStatus}` });
    }

    const order = db
      .prepare(
        `SELECT o.*, COALESCE(h.latitude, r.latitude) AS rest_lat,
          COALESCE(h.longitude, r.longitude) AS rest_lng
         FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
         LEFT JOIN multi_restaurant_orders mo ON mo.order_id = o.id
         LEFT JOIN central_hubs h ON h.id = mo.hub_id
         WHERE o.id = ?`
      )
      .get(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (['Cancelled', 'Rejected', 'Delivered'].includes(order.status)) {
      return res.status(400).json({ error: `Cannot update a ${order.status} order.` });
    }

    // Enforce strict sequential forward progression without skipping or reversing stages
    const currentIdx = ORDER_STATUS_STEPS.indexOf(order.status);
    const nextIdx = ORDER_STATUS_STEPS.indexOf(nextStatus);
    if (currentIdx === -1 || nextIdx !== currentIdx + 1) {
      const expectedNext = currentIdx >= 0 && currentIdx + 1 < ORDER_STATUS_STEPS.length
        ? ORDER_STATUS_STEPS[currentIdx + 1]
        : null;
      return res.status(400).json({
        error: expectedNext
          ? `Invalid status transition from "${order.status}" to "${nextStatus}". Next valid stage is "${expectedNext}".`
          : `Invalid status transition from "${order.status}" to "${nextStatus}".`,
      });
    }

    let existingAssignment = db
      .prepare(
        `SELECT da.*, dp.name AS partner_name, dp.mobile AS partner_mobile, dp.vehicle_type,
                dp.rating AS partner_rating, dp.partner_code, dp.current_lat, dp.current_lng
         FROM delivery_assignments da JOIN delivery_partners dp ON dp.id = da.partner_id
         WHERE da.order_id = ? AND da.status IN ('assigned', 'picked_up')
         ORDER BY da.id DESC LIMIT 1`
      )
      .get(orderId);

    if (nextStatus === 'Delivery Partner Assigned' && !existingAssignment) {
      const assigned = assignBestPartnerForOrder(orderId, { mode: 'auto', notifyCustomer: !order.is_simulated, adminUser: req.user });
      if (!assigned) {
        return res.status(409).json({
          error: 'No delivery partner currently has free capacity. Order placed in pending assignment queue.',
        });
      }
      // assignBestPartnerForOrder already updated status, tracking, Socket.IO & notifications
      const finalOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      logAudit({ actor: req.user, action: 'UPDATE_ORDER_STATUS', targetType: 'order', targetId: order.order_number, details: finalOrder.status });
      return res.json({ message: `Order updated to ${finalOrder.status}`, order: finalOrder });
    }

    if (['Picked Up', 'Out for Delivery'].includes(nextStatus) && !existingAssignment) {
      return res.status(409).json({ error: 'A delivery partner must be assigned before pickup or dispatch.' });
    }

    // Internally reserve partner at Ready for Pickup without revealing details or skipping stage
    if (nextStatus === 'Ready for Pickup' && !existingAssignment) {
      assignBestPartnerForOrder(orderId, {
        mode: 'auto',
        notifyCustomer: false,
        adminUser: req.user,
        keepOrderStatus: true,
      });
    }

    const revealPartnerCoords = ['Delivery Partner Assigned', 'Picked Up', 'Out for Delivery'].includes(nextStatus);
    let partnerLat = revealPartnerCoords ? (existingAssignment?.current_lat || order.rest_lat) : null;
    let partnerLng = revealPartnerCoords ? (existingAssignment?.current_lng || order.rest_lng) : null;

    if (nextStatus === 'Out for Delivery') {
      partnerLat = Math.round(((order.rest_lat + order.delivery_lat) / 2) * 100000) / 100000;
      partnerLng = Math.round(((order.rest_lng + order.delivery_lng) / 2) * 100000) / 100000;
      if (existingAssignment) {
        db.prepare(`UPDATE delivery_partners SET current_lat = ?, current_lng = ? WHERE id = ?`).run(
          partnerLat,
          partnerLng,
          existingAssignment.partner_id
        );
        db.prepare(`UPDATE delivery_assignments SET status = 'picked_up' WHERE id = ?`).run(existingAssignment.id);
      }
    } else if (nextStatus === 'Picked Up' && existingAssignment) {
      db.prepare(`UPDATE delivery_assignments SET status = 'picked_up' WHERE id = ?`).run(existingAssignment.id);
      partnerLat = order.rest_lat;
      partnerLng = order.rest_lng;
    } else if (nextStatus === 'Delivered') {
      partnerLat = null;
      partnerLng = null;
    }

    const queueStatus =
      nextStatus === 'Delivered'
        ? 'completed'
        : existingAssignment || nextStatus === 'Delivery Partner Assigned'
        ? 'assigned'
        : 'processing';

    const trackingDescription =
      nextStatus === 'Delivery Partner Assigned' && existingAssignment
        ? `${existingAssignment.partner_name} (${existingAssignment.vehicle_type}) assigned to order`
        : req.body.note || `Order status updated to ${nextStatus}`;

    runTransaction(() => {
      db.prepare(
        `UPDATE orders SET status = ?, queue_status = ?,
         payment_status = CASE WHEN ? = 'Delivered' AND payment_status IN ('Pending Collection', 'pending') THEN 'paid' ELSE payment_status END,
         updated_at = datetime('now') WHERE id = ?`
      ).run(nextStatus, queueStatus, nextStatus, orderId);

      if (nextStatus === 'Delivered') {
        db.prepare(
          `UPDATE payments SET status = CASE WHEN status IN ('Pending Collection', 'pending') THEN 'paid' ELSE status END, paid_at = COALESCE(paid_at, datetime('now')) WHERE order_id = ?`
        ).run(orderId);
        const restaurantIds = db
          .prepare('SELECT restaurant_id FROM order_suborders WHERE parent_order_id = ?')
          .all(orderId)
          .map((row) => row.restaurant_id);
        for (const restaurantId of restaurantIds.length ? restaurantIds : [order.restaurant_id]) {
          db.prepare(`UPDATE restaurants SET active_order_count = MAX(0, active_order_count - 1) WHERE id = ?`).run(
            restaurantId
          );
        }
      }

      if (nextStatus === 'Ready for Pickup') {
        db.prepare(
          `UPDATE multi_restaurant_orders SET consolidation_status = 'At Hub' WHERE order_id = ?`
        ).run(orderId);
        db.prepare(`UPDATE order_suborders SET status = 'At Hub' WHERE parent_order_id = ?`).run(orderId);
      } else if (nextStatus === 'Out for Delivery') {
        db.prepare(
          `UPDATE multi_restaurant_orders SET consolidation_status = 'Out for Delivery' WHERE order_id = ?`
        ).run(orderId);
        db.prepare(`UPDATE order_suborders SET status = 'Out for Delivery' WHERE parent_order_id = ?`).run(orderId);
      } else if (nextStatus === 'Delivered') {
        db.prepare(
          `UPDATE multi_restaurant_orders SET consolidation_status = 'Delivered' WHERE order_id = ?`
        ).run(orderId);
        db.prepare(`UPDATE order_suborders SET status = 'Delivered' WHERE parent_order_id = ?`).run(orderId);
      }

      db.prepare(
        `INSERT INTO order_tracking (order_id, status, description, partner_lat, partner_lng, is_simulated_gps)
         VALUES (?, ?, ?, ?, ?, 1)`
      ).run(orderId, nextStatus, trackingDescription, partnerLat, partnerLng);
    });

    if (nextStatus === 'Delivered') {
      releasePartnerForOrder(orderId, { markDelivered: true });
      processPendingQueue();
    }

    if (!order.is_simulated) {
      const notifMsg =
        nextStatus === 'Delivery Partner Assigned' && existingAssignment
          ? `${existingAssignment.partner_name} (${existingAssignment.vehicle_type}) has been assigned to your order #${order.order_number}.`
          : `Your order #${order.order_number} is now: ${nextStatus}.`;
      const n = db
        .prepare(`INSERT INTO notifications (user_id, title, message, type, order_id) VALUES (?, ?, ?, 'order', ?)`)
        .run(order.user_id, `Order ${nextStatus}`, notifMsg, orderId);
      emitNotification(order.user_id, db.prepare('SELECT * FROM notifications WHERE id = ?').get(n.lastInsertRowid));
    }

    const finalOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    emitOrderUpdate(orderId, order.user_id, {
      orderId,
      orderNumber: order.order_number,
      status: finalOrder.status,
      ...(revealPartnerCoords && existingAssignment
        ? {
            partner: {
              id: existingAssignment.partner_id,
              name: existingAssignment.partner_name,
              vehicle_type: existingAssignment.vehicle_type,
              rating: existingAssignment.partner_rating,
              current_lat: partnerLat,
              current_lng: partnerLng,
            },
            partnerLat,
            partnerLng,
          }
        : {}),
    });
    logAudit({ actor: req.user, action: 'UPDATE_ORDER_STATUS', targetType: 'order', targetId: order.order_number, details: finalOrder.status });
    res.json({ message: `Order updated to ${finalOrder.status}`, order: finalOrder });
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/assign', (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const partnerId = req.body.partnerId ? Number(req.body.partnerId) : null;
    const mode = partnerId ? 'manual' : 'auto';
    const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    const prePickupStages = ['Order Placed', 'Order Confirmed', 'Preparing Food'];
    const keepOrderStatus = prePickupStages.includes(order.status);

    const result = assignBestPartnerForOrder(orderId, {
      mode,
      forcedPartnerId: partnerId,
      notifyCustomer: !keepOrderStatus,
      adminUser: req.user,
      keepOrderStatus,
    });

    if (!result) {
      return res.status(409).json({
        error: 'No delivery partner available within capacity limits. Order remains in FCFS pending assignment queue.',
      });
    }

    logAudit({
      actor: req.user,
      action: mode === 'manual' ? 'MANUAL_ASSIGN_PARTNER' : 'AUTO_ASSIGN_PARTNER',
      targetType: 'order',
      targetId: result.orderNumber,
      details: `Assigned to ${result.partner.name}`,
    });

    res.json({ message: `Assigned to ${result.partner.name} (${result.distanceKm} km away).`, assignment: result });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 6. DYNAMIC REQUIREMENTS & CHANGE HISTORY
// ============================================================================

router.get('/settings', (_req, res) => {
  res.json({ settings: getAllSettingsRaw().filter((s) => s.key !== 'promos_enabled') });
});

router.put('/settings', (req, res, next) => {
  try {
    const updates = Array.isArray(req.body.updates)
      ? req.body.updates
      : [{ key: req.body.key, value: req.body.value }];
    const reason = sanitizeText(req.body.reason || 'Updated dynamic requirement configuration', 250);

    const updatedRows = [];
    for (const u of updates) {
      if (!u.key) continue;
      updatedRows.push(updateSystemSetting({ key: u.key, value: u.value, adminUser: req.user, reason }));
    }

    res.json({
      message: 'Requirements updated and logged successfully.',
      settings: getAllSettingsRaw().filter((s) => s.key !== 'promos_enabled'),
      updatedRows,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/requirement-logs', (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 30, 100);
  const logs = db
    .prepare('SELECT * FROM requirement_change_logs ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, offset);
  const total = db.prepare('SELECT COUNT(*) AS cnt FROM requirement_change_logs').get().cnt;
  res.json({ logs, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

// ============================================================================
// 7. PEAK-TIME MONITOR & TRAFFIC SIMULATION
// ============================================================================

router.get('/peak-monitor', (_req, res) => {
  const metrics = getPeakLoadSnapshot();
  const queuedOrders = db
    .prepare(
      `SELECT o.id, o.order_number, o.status, o.queue_status, o.queue_position, o.total_amount,
              o.estimated_delivery_minutes, o.is_simulated, o.created_at,
              r.name AS restaurant_name, u.full_name AS customer_name
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       JOIN users u ON u.id = o.user_id
       WHERE o.status NOT IN ('Delivered', 'Cancelled', 'Rejected')
       ORDER BY CASE WHEN o.queue_status = 'queued' THEN 0 ELSE 1 END, o.queue_position ASC, o.id DESC
       LIMIT 60`
    )
    .all();

  res.json({ metrics, queuedOrders });
});

router.post('/peak-monitor/simulate', (req, res, next) => {
  try {
    const count = Number(req.body.count || 10);
    const result = simulatePeakTraffic({ count, adminUser: req.user });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/peak-monitor/process-queue', (_req, res) => {
  const processed = processPendingQueue();
  res.json({ processed, metrics: getPeakLoadSnapshot() });
});

router.delete('/peak-monitor/simulated', (req, res) => {
  const metrics = clearSimulatedTraffic(req.user);
  res.json({ message: 'All simulated traffic cleared.', metrics });
});

export default router;

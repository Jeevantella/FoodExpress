import crypto from 'crypto';
import express from 'express';
import { db, runTransaction } from '../config/db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { orderPlacementLimiter } from '../middleware/rateLimiter.js';
import { haversineDistanceKm, isValidMobile, parsePagination, sanitizeText } from '../middleware/validate.js';
import { getSettingsMap, logRequirementChange } from '../services/settingsService.js';
import { computeOrderQuote } from '../services/orderPricingService.js';
import { resolveCentralHub } from '../services/centralHubService.js';
import {
  getNextQueuePosition,
  getPeakLoadSnapshot,
  notifyCustomerAboutPeakDelay,
  processPendingQueue,
} from '../services/peakLoadService.js';
import { assignBestPartnerForOrder, releasePartnerForOrder } from '../services/deliveryAssignmentService.js';
import { emitAdminEvent, emitHubMessage, emitHubNewOrder, emitHubOrderMessage, emitNotification, emitOrderUpdate } from '../services/socketService.js';
import { publishHubStream } from '../services/hubStreamService.js';

const router = express.Router();

function enrichRestaurantWithLocation(rest, lat, lng, settings, peak) {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return rest;
  }
  const distanceKm = haversineDistanceKm(rest.latitude, rest.longitude, lat, lng);
  const serviceRadiusKm = Number(rest.service_radius_km ?? settings.max_service_radius_km ?? 15);
  const baseDelivery = Number(settings.base_delivery_charge || 30);
  const perKm = Number(settings.per_km_delivery_charge || 6);
  const extraKm = Math.max(0, distanceKm - 3);
  const estimatedDeliveryCharge = Math.round((baseDelivery + extraKm * perKm) * 100) / 100;
  const peakExtra = peak.peakModeActive ? Number(settings.peak_extra_eta_minutes || 15) : 0;
  const estimatedDeliveryMinutes =
    Number(rest.avg_prep_minutes || 20) + Math.max(8, Math.round(distanceKm * 3.5)) + peakExtra;

  return {
    ...rest,
    distanceKm,
    serviceRadiusKm,
    withinServiceArea: distanceKm <= serviceRadiusKm,
    maxServiceRadiusKm: serviceRadiusKm,
    estimatedDeliveryCharge,
    estimatedDeliveryMinutes,
  };
}

// ============================================================================
// PUBLIC CATALOG (Strictly Location-Based Restaurant Recommendations)
// ============================================================================

router.get('/catalog/home', (req, res) => {
  const lat = req.query.lat != null && req.query.lat !== '' ? Number(req.query.lat) : null;
  const lng = req.query.lng != null && req.query.lng !== '' ? Number(req.query.lng) : null;
  const hasLocation = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);

  const categories = db
    .prepare('SELECT * FROM food_categories WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
    .all();

  const settings = getSettingsMap();
  const peak = getPeakLoadSnapshot();

  if (!hasLocation) {
    return res.json({
      locationRequired: true,
      categories,
      restaurants: [],
      popularDishes: [],
      maxServiceRadiusKm: Number(settings.max_service_radius_km || 15),
      peakStatus: {
        peakModeActive: peak.peakModeActive,
        peakSurcharge: peak.peakSurcharge,
        dynamicEtaMinutes: peak.dynamicEtaMinutes,
      },
    });
  }

  const rawRestaurants = db.prepare('SELECT * FROM restaurants ORDER BY is_open DESC, rating DESC').all();

  // Only include restaurants delivering within their configured service radius, sorted nearest first
  const restaurants = rawRestaurants
    .map((r) => enrichRestaurantWithLocation(r, lat, lng, settings, peak))
    .filter((r) => r.withinServiceArea === true)
    .sort((a, b) => a.distanceKm - b.distanceKm || b.is_open - a.is_open || b.rating - a.rating);

  const eligibleMap = new Map(restaurants.map((r) => [r.id, r]));

  const allPopular = db
    .prepare(
      `SELECT fi.*, r.name AS restaurant_name, r.is_open AS restaurant_open,
              r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, fc.name AS category_name
       FROM food_items fi
       JOIN restaurants r ON r.id = fi.restaurant_id
       JOIN food_categories fc ON fc.id = fi.category_id
       WHERE fi.is_available = 1 AND fi.is_popular = 1
       ORDER BY fi.rating DESC`
    )
    .all();

  const popularDishes = allPopular
    .filter((item) => eligibleMap.has(item.restaurant_id))
    .map((item) => {
      const rest = eligibleMap.get(item.restaurant_id);
      return {
        ...item,
        distanceKm: rest.distanceKm,
        estimatedDeliveryMinutes: rest.estimatedDeliveryMinutes,
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm || b.rating - a.rating)
    .slice(0, 12);

  res.json({
    locationRequired: false,
    categories,
    restaurants,
    popularDishes,
    maxServiceRadiusKm: Number(settings.max_service_radius_km || 15),
    peakStatus: {
      peakModeActive: peak.peakModeActive,
      peakSurcharge: peak.peakSurcharge,
      dynamicEtaMinutes: peak.dynamicEtaMinutes,
    },
  });
});

router.get('/catalog/search', (req, res) => {
  const q = sanitizeText(req.query.q || '', 100);
  const category = sanitizeText(req.query.category || '', 60);
  const isVeg = req.query.isVeg;
  const lat = req.query.lat != null && req.query.lat !== '' ? Number(req.query.lat) : null;
  const lng = req.query.lng != null && req.query.lng !== '' ? Number(req.query.lng) : null;
  const hasLocation = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
  const { page, limit, offset } = parsePagination(req.query, 24, 60);

  if (!hasLocation) {
    return res.json({
      locationRequired: true,
      items: [],
      restaurants: [],
      pagination: { page, limit, total: 0 },
    });
  }

  const settings = getSettingsMap();
  const peak = getPeakLoadSnapshot();

  const restConditions = ['1 = 1'];
  const restParams = [];
  if (q) {
    restConditions.push('(name LIKE ? OR cuisine LIKE ? OR address LIKE ?)');
    restParams.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (isVeg === 'true' || isVeg === '1') {
    restConditions.push('is_veg_only = 1');
  }

  const restaurants = db
    .prepare(`SELECT * FROM restaurants WHERE ${restConditions.join(' AND ')} ORDER BY rating DESC`)
    .all(...restParams)
    .map((r) => enrichRestaurantWithLocation(r, lat, lng, settings, peak))
    .filter((r) => r.withinServiceArea === true)
    .sort((a, b) => a.distanceKm - b.distanceKm || b.is_open - a.is_open || b.rating - a.rating);

  // Build map of ALL restaurants delivering to this location (so category/dish searches still match dishes even if q matched dish name, not restaurant name)
  const allInRangeMap = new Map(
    db
      .prepare('SELECT * FROM restaurants')
      .all()
      .map((r) => enrichRestaurantWithLocation(r, lat, lng, settings, peak))
      .filter((r) => r.withinServiceArea === true)
      .map((r) => [r.id, r])
  );

  const conditions = ['1 = 1'];
  const params = [];

  if (q) {
    conditions.push('(fi.name LIKE ? OR fi.description LIKE ? OR r.name LIKE ? OR r.cuisine LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (category) {
    conditions.push('(fc.slug = ? OR fc.name LIKE ?)');
    params.push(category, `%${category}%`);
  }
  if (isVeg === 'true' || isVeg === '1') {
    conditions.push('fi.is_veg = 1');
  } else if (isVeg === 'false' || isVeg === '0') {
    conditions.push('fi.is_veg = 0');
  }

  const whereClause = conditions.join(' AND ');
  const rawItems = db
    .prepare(
      `SELECT fi.*, r.name AS restaurant_name, r.cuisine AS restaurant_cuisine,
              r.is_open AS restaurant_open, r.avg_prep_minutes, fc.name AS category_name, fc.slug AS category_slug
       FROM food_items fi
       JOIN restaurants r ON r.id = fi.restaurant_id
       JOIN food_categories fc ON fc.id = fi.category_id
       WHERE ${whereClause}
       ORDER BY fi.rating DESC, fi.is_popular DESC`
    )
    .all(...params);

  const filteredItems = rawItems
    .filter((it) => allInRangeMap.has(it.restaurant_id))
    .map((it) => {
      const rest = allInRangeMap.get(it.restaurant_id);
      return {
        ...it,
        distanceKm: rest.distanceKm,
        estimatedDeliveryMinutes: rest.estimatedDeliveryMinutes,
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm || b.rating - a.rating);

  const items = filteredItems.slice(offset, offset + limit);

  res.json({
    locationRequired: false,
    items,
    restaurants,
    pagination: { page, limit, total: filteredItems.length },
  });
});

router.get('/catalog/restaurants/:id', (req, res) => {
  const lat = req.query.lat != null && req.query.lat !== '' ? Number(req.query.lat) : null;
  const lng = req.query.lng != null && req.query.lng !== '' ? Number(req.query.lng) : null;
  const rawRestaurant = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(Number(req.params.id));
  if (!rawRestaurant) {
    return res.status(404).json({ error: 'Restaurant not found.' });
  }

  const settings = getSettingsMap();
  const peak = getPeakLoadSnapshot();
  const restaurant = enrichRestaurantWithLocation(rawRestaurant, lat, lng, settings, peak);

  const menu = db
    .prepare(
      `SELECT fi.*, fc.name AS category_name, fc.slug AS category_slug
       FROM food_items fi
       JOIN food_categories fc ON fc.id = fi.category_id
       WHERE fi.restaurant_id = ?
       ORDER BY fc.sort_order ASC, fi.is_popular DESC, fi.name ASC`
    )
    .all(restaurant.id);

  res.json({ restaurant, menu });
});

// ============================================================================
// CUSTOMER PROTECTED ROUTES
// ============================================================================

const customerOnly = [authenticate, requireRole('customer')];

router.get('/customer/profile', ...customerOnly, (req, res) => {
  const user = db
    .prepare('SELECT id, full_name, email, mobile, role, is_verified, created_at FROM users WHERE id = ?')
    .get(req.user.id);
  const addresses = db
    .prepare('SELECT * FROM customer_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC')
    .all(req.user.id);
  res.json({ user, addresses });
});

router.put('/customer/profile', ...customerOnly, (req, res) => {
  const fullName = sanitizeText(req.body.full_name || req.body.fullName, 100);
  const mobile = sanitizeText(req.body.mobile, 15);
  if (!fullName || fullName.length < 2) {
    return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
  }
  if (!isValidMobile(mobile)) {
    return res.status(400).json({ error: 'Please provide a valid 10-digit Indian mobile number.' });
  }
  db.prepare(`UPDATE users SET full_name = ?, mobile = ?, updated_at = datetime('now') WHERE id = ?`).run(
    fullName,
    mobile,
    req.user.id
  );
  const updated = db
    .prepare('SELECT id, full_name, email, mobile, role, is_verified, created_at FROM users WHERE id = ?')
    .get(req.user.id);
  res.json({ message: 'Profile updated successfully.', user: updated });
});

// Delivery Addresses (Structured fields: house_number, street_area, city, state, pincode, landmark, label)
router.get('/customer/addresses', ...customerOnly, (req, res) => {
  const addresses = db
    .prepare('SELECT * FROM customer_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC')
    .all(req.user.id);
  res.json({ addresses });
});

function validateAddressBody(body) {
  const label = ['Home', 'Work', 'Other'].includes(body.label) ? body.label : 'Home';
  const houseNumber = sanitizeText(body.house_number ?? body.houseNumber ?? '', 80);
  const streetArea = sanitizeText(body.street_area ?? body.streetArea ?? '', 180);
  const rawLine = sanitizeText(body.address_line ?? body.addressLine ?? '', 250);
  const addressLine =
    rawLine || [houseNumber, streetArea].filter(Boolean).join(', ');
  const landmark = sanitizeText(body.landmark || '', 120);
  const city = sanitizeText(body.city || '', 80);
  const state = sanitizeText(body.state || '', 80);
  const pincode = sanitizeText(body.pincode || '', 10);
  const latitude = body.latitude != null && body.latitude !== '' ? Number(body.latitude) : null;
  const longitude = body.longitude != null && body.longitude !== '' ? Number(body.longitude) : null;

  if (!houseNumber && !addressLine) {
    return { error: 'House/flat number and street/area are required.' };
  }
  if (!streetArea && !addressLine) {
    return { error: 'Street or area is required.' };
  }
  if (!city) {
    return { error: 'City is required.' };
  }
  if (!state) {
    return { error: 'State is required.' };
  }
  if (!/^\d{6}$/.test(pincode)) {
    return { error: 'Please enter a valid 6-digit PIN code.' };
  }
  if (latitude === null || longitude === null || Number.isNaN(latitude) || Number.isNaN(longitude)) {
    return { error: 'Please detect your GPS location or place the pin on the map.' };
  }

  return {
    label,
    houseNumber,
    streetArea,
    addressLine: [houseNumber, streetArea].filter(Boolean).join(', ') || addressLine,
    landmark,
    city,
    state,
    pincode,
    latitude,
    longitude,
  };
}

router.post('/customer/addresses', ...customerOnly, (req, res) => {
  const parsed = validateAddressBody(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const isDefault = req.body.is_default ? 1 : 0;

  const created = runTransaction(() => {
    const existingCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM customer_addresses WHERE user_id = ?')
      .get(req.user.id).cnt;
    const finalDefault = existingCount === 0 ? 1 : isDefault;
    if (finalDefault) {
      db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE user_id = ?').run(req.user.id);
    }
    const info = db
      .prepare(
        `INSERT INTO customer_addresses (user_id, label, house_number, street_area, address_line, landmark, city, state, pincode, latitude, longitude, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        parsed.label,
        parsed.houseNumber,
        parsed.streetArea,
        parsed.addressLine,
        parsed.landmark,
        parsed.city,
        parsed.state,
        parsed.pincode,
        parsed.latitude,
        parsed.longitude,
        finalDefault
      );
    return db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(info.lastInsertRowid);
  });

  res.status(201).json({ address: created });
});

router.put('/customer/addresses/:id', ...customerOnly, (req, res) => {
  const addrId = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?')
    .get(addrId, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Address not found.' });

  if (Object.keys(req.body).length === 1 && req.body.is_default !== undefined) {
    runTransaction(() => {
      if (req.body.is_default) {
        db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE user_id = ?').run(req.user.id);
      }
      db.prepare(`UPDATE customer_addresses SET is_default = ?, updated_at = datetime('now') WHERE id = ?`).run(
        req.body.is_default ? 1 : 0,
        addrId
      );
    });
    return res.json({ address: db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(addrId) });
  }

  const parsed = validateAddressBody({
    label: req.body.label ?? existing.label,
    house_number: req.body.house_number ?? existing.house_number,
    street_area: req.body.street_area ?? existing.street_area,
    address_line: req.body.address_line ?? existing.address_line,
    landmark: req.body.landmark ?? existing.landmark,
    city: req.body.city ?? existing.city,
    state: req.body.state ?? existing.state,
    pincode: req.body.pincode ?? existing.pincode,
    latitude: req.body.latitude ?? existing.latitude,
    longitude: req.body.longitude ?? existing.longitude,
  });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const isDefault = req.body.is_default ? 1 : existing.is_default;

  runTransaction(() => {
    if (req.body.is_default) {
      db.prepare('UPDATE customer_addresses SET is_default = 0 WHERE user_id = ?').run(req.user.id);
    }
    db.prepare(
      `UPDATE customer_addresses
       SET label = ?, house_number = ?, street_area = ?, address_line = ?, landmark = ?, city = ?, state = ?, pincode = ?, latitude = ?, longitude = ?, is_default = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(
      parsed.label,
      parsed.houseNumber,
      parsed.streetArea,
      parsed.addressLine,
      parsed.landmark,
      parsed.city,
      parsed.state,
      parsed.pincode,
      parsed.latitude,
      parsed.longitude,
      isDefault,
      addrId,
      req.user.id
    );
  });

  res.json({ address: db.prepare('SELECT * FROM customer_addresses WHERE id = ?').get(addrId) });
});

router.delete('/customer/addresses/:id', ...customerOnly, (req, res) => {
  const addrId = Number(req.params.id);
  const info = db
    .prepare('DELETE FROM customer_addresses WHERE id = ? AND user_id = ?')
    .run(addrId, req.user.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Address not found.' });
  res.json({ message: 'Address deleted.' });
});

// ============================================================================
// SHOPPING CART & QUOTE
// ============================================================================

function getOrCreateCart(userId) {
  let cart = db.prepare('SELECT * FROM shopping_carts WHERE user_id = ?').get(userId);
  if (!cart) {
    const info = db.prepare('INSERT INTO shopping_carts (user_id) VALUES (?)').run(userId);
    cart = db.prepare('SELECT * FROM shopping_carts WHERE id = ?').get(info.lastInsertRowid);
  }
  return cart;
}

function syncCartRestaurantId(cartId) {
  const restaurantIds = db
    .prepare(
      `SELECT DISTINCT fi.restaurant_id
       FROM cart_items ci JOIN food_items fi ON fi.id = ci.food_item_id
       WHERE ci.cart_id = ?`
    )
    .all(cartId);
  const restaurantId = restaurantIds.length === 1 ? restaurantIds[0].restaurant_id : null;
  db.prepare(`UPDATE shopping_carts SET restaurant_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
    restaurantId,
    cartId
  );
}

function buildCartResponse(userId, { addressId = null, lat = null, lng = null } = {}) {
  const cart = getOrCreateCart(userId);
  const items = db
    .prepare(
      `SELECT ci.id AS cart_item_id, ci.quantity, ci.special_instructions,
              fi.id AS food_item_id, fi.name, fi.price, fi.is_veg, fi.is_available, fi.image_url, fi.restaurant_id,
              r.name AS restaurant_name, r.latitude AS restaurant_latitude,
              r.longitude AS restaurant_longitude, r.service_radius_km
       FROM cart_items ci
       JOIN food_items fi ON fi.id = ci.food_item_id
            JOIN restaurants r ON r.id = fi.restaurant_id
       WHERE ci.cart_id = ?
       ORDER BY ci.id ASC`
    )
    .all(cart.id);

  const restaurant = cart.restaurant_id
    ? db.prepare('SELECT * FROM restaurants WHERE id = ?').get(cart.restaurant_id)
    : null;
  const restaurants = [...new Map(items.map((item) => [item.restaurant_id, {
    id: item.restaurant_id,
    name: item.restaurant_name,
    latitude: item.restaurant_latitude,
    longitude: item.restaurant_longitude,
    service_radius_km: item.service_radius_km,
  }])).values()];
  const hubSelection = restaurants.length > 1 ? resolveCentralHub(restaurants) : null;

  const selectedAddress = addressId
    ? db.prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?').get(Number(addressId), userId)
    : db.prepare('SELECT * FROM customer_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC LIMIT 1').get(userId);

  const effectiveLat = selectedAddress?.latitude ?? (lat != null && lat !== '' ? Number(lat) : null);
  const effectiveLng = selectedAddress?.longitude ?? (lng != null && lng !== '' ? Number(lng) : null);

  const quoteRestaurant = hubSelection
    ? {
        latitude: hubSelection.hub.latitude,
        longitude: hubSelection.hub.longitude,
        service_radius_km: Number(getSettingsMap().max_service_radius_km || 15),
      }
    : restaurant;
  const quote = computeOrderQuote({
    items,
    restaurant: quoteRestaurant,
    deliveryLat: effectiveLat,
    deliveryLng: effectiveLng,
  });
  if (hubSelection) {
    const restaurantsReachHub = restaurants.every(
      (item) =>
        haversineDistanceKm(item.latitude, item.longitude, hubSelection.hub.latitude, hubSelection.hub.longitude) <=
        Number(item.service_radius_km || getSettingsMap().max_service_radius_km || 15)
    );
    quote.withinServiceArea = quote.withinServiceArea && restaurantsReachHub;
    quote.hubDeliveryDistanceKm = quote.distanceKm;
  }

  const hubManager = hubSelection
    ? db
        .prepare(
          `SELECT u.full_name, u.mobile, u.email
           FROM hub_managers hm JOIN users u ON u.id = hm.user_id
           WHERE hm.hub_id = ? ORDER BY hm.created_at ASC LIMIT 1`
        )
        .get(hubSelection.hub.id)
    : null;

  return {
    cartId: cart.id,
    restaurant,
    restaurants,
    centralHub: hubSelection
      ? {
          ...hubSelection.hub,
          centroid: hubSelection.centroid,
          manager: hubManager
            ? { name: hubManager.full_name, mobile: hubManager.mobile, email: hubManager.email }
            : null,
        }
      : null,
    items,
    selectedAddress: selectedAddress || null,
    quote,
  };
}

router.get('/customer/cart', ...customerOnly, (req, res) => {
  res.json(
    buildCartResponse(req.user.id, {
      addressId: req.query.addressId,
      lat: req.query.lat,
      lng: req.query.lng,
    })
  );
});

router.post('/customer/cart/items', ...customerOnly, (req, res) => {
  const foodItemId = Number(req.body.foodItemId);
  const quantity = Math.max(1, Number(req.body.quantity || 1));
  const replaceCart = Boolean(req.body.replaceCart);
  const specialInstructions = sanitizeText(req.body.specialInstructions || '', 200);

  const foodItem = db
    .prepare(
      `SELECT fi.*, r.is_open AS restaurant_open, r.name AS restaurant_name
       FROM food_items fi JOIN restaurants r ON r.id = fi.restaurant_id
       WHERE fi.id = ?`
    )
    .get(foodItemId);

  if (!foodItem) return res.status(404).json({ error: 'Food item not found.' });
  if (!foodItem.is_available) return res.status(400).json({ error: `${foodItem.name} is currently unavailable.` });
  if (!foodItem.restaurant_open) return res.status(400).json({ error: `${foodItem.restaurant_name} is currently closed.` });

  const cart = getOrCreateCart(req.user.id);
  const currentItemsCount = db.prepare('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?').get(cart.id).cnt;

  if (currentItemsCount > 0 && replaceCart) {
    db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
    db.prepare('UPDATE shopping_carts SET coupon_code = NULL WHERE id = ?').run(cart.id);
  }

  const existingItem = db
    .prepare('SELECT * FROM cart_items WHERE cart_id = ? AND food_item_id = ?')
    .get(cart.id, foodItemId);

  if (existingItem) {
    db.prepare(
      'UPDATE cart_items SET quantity = quantity + ?, special_instructions = COALESCE(NULLIF(?, ""), special_instructions) WHERE id = ?'
    ).run(quantity, specialInstructions, existingItem.id);
  } else {
    db.prepare('INSERT INTO cart_items (cart_id, food_item_id, quantity, special_instructions) VALUES (?, ?, ?, ?)').run(
      cart.id,
      foodItemId,
      quantity,
      specialInstructions
    );
  }

  syncCartRestaurantId(cart.id);

  res.json(buildCartResponse(req.user.id));
});

router.put('/customer/cart/items/:foodItemId', ...customerOnly, (req, res) => {
  const foodItemId = Number(req.params.foodItemId);
  const quantity = Number(req.body.quantity);
  const cart = getOrCreateCart(req.user.id);

  if (Number.isNaN(quantity) || quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND food_item_id = ?').run(cart.id, foodItemId);
  } else {
    db.prepare('UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND food_item_id = ?').run(
      Math.min(50, Math.floor(quantity)),
      cart.id,
      foodItemId
    );
  }

  const remaining = db.prepare('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?').get(cart.id).cnt;
  if (remaining === 0) db.prepare('UPDATE shopping_carts SET coupon_code = NULL WHERE id = ?').run(cart.id);
  syncCartRestaurantId(cart.id);

  res.json(buildCartResponse(req.user.id));
});

router.delete('/customer/cart/items/:foodItemId', ...customerOnly, (req, res) => {
  const cart = getOrCreateCart(req.user.id);
  db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND food_item_id = ?').run(cart.id, Number(req.params.foodItemId));
  const remaining = db.prepare('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?').get(cart.id).cnt;
  if (remaining === 0) db.prepare('UPDATE shopping_carts SET coupon_code = NULL WHERE id = ?').run(cart.id);
  syncCartRestaurantId(cart.id);
  res.json(buildCartResponse(req.user.id));
});

router.delete('/customer/cart', ...customerOnly, (req, res) => {
  const cart = getOrCreateCart(req.user.id);
  db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
  db.prepare('UPDATE shopping_carts SET restaurant_id = NULL, coupon_code = NULL WHERE id = ?').run(cart.id);
  res.json(buildCartResponse(req.user.id));
});

// ============================================================================
// ORDER PLACEMENT (Cash on Delivery & Simulated Online Payment)
// ============================================================================

// Place Order for either Cash on Delivery ('cod') or Online Payment (Simulated) ('online')
router.post('/customer/orders', ...customerOnly, orderPlacementLimiter, (req, res, next) => {
  try {
    const addressId = Number(req.body.addressId);
    const paymentMethod = req.body.paymentMethod;
    if (!['cod', 'online'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Please select Cash on Delivery or Online Payment.' });
    }

    const specialInstructions = sanitizeText(req.body.specialInstructions || '', 300);
    const idempotencyKey = sanitizeText(req.body.idempotencyKey || '', 80) || null;

    if (idempotencyKey) {
      const duplicate = db
        .prepare('SELECT * FROM orders WHERE idempotency_key = ? AND user_id = ?')
        .get(idempotencyKey, req.user.id);
      if (duplicate) {
        const payRow = db.prepare('SELECT transaction_ref FROM payments WHERE order_id = ?').get(duplicate.id);
        return res.status(200).json({
          message: 'Duplicate order prevented. Returning your existing order.',
          duplicatePrevented: true,
          order: duplicate,
          transactionRef: payRow?.transaction_ref || null,
        });
      }
    }

    const { cart, cartItems, address, restaurant, restaurants, hubSelection, quote } = validateCheckoutPrerequisites(
      req.user.id,
      addressId
    );
    const isSimulatedOnline = paymentMethod === 'online';
    const orderNumber = `FE-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}-${crypto.randomInt(10, 99)}`;
    const transactionRef = isSimulatedOnline
      ? `TXN-SIM-${Date.now()}-${crypto.randomInt(1000, 9999)}`
      : `COD-${orderNumber}`;
    const paymentStatus = isSimulatedOnline ? 'SIMULATED_PAID' : 'Pending Collection';

    const createdOrder = runTransaction(() => {
      const queuePosition = getNextQueuePosition();
      const lockedPricing = JSON.stringify({
        subtotal: quote.subtotal,
        delivery_charge: quote.deliveryCharge,
        peak_charge: quote.peakCharge,
        tax_amount: quote.taxAmount,
        total_amount: quote.totalAmount,
        locked_at: new Date().toISOString(),
      });

      const info = db
        .prepare(
          `INSERT INTO orders (
            order_number, user_id, restaurant_id, address_id, delivery_address_snapshot,
            delivery_lat, delivery_lng, status, queue_status, queue_position,
            subtotal, delivery_charge, peak_charge, tax_amount, discount_amount, total_amount,
            locked_pricing_snapshot, coupon_code, special_instructions,
            estimated_delivery_minutes, estimated_delivery_at, payment_method, payment_status,
            is_simulated, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Order Placed', 'queued', ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, datetime('now', '+' || ? || ' minutes'), ?, ?, 0, ?)`
        )
        .run(
          orderNumber,
          req.user.id,
          restaurant.id,
          address.id,
          JSON.stringify(address),
          address.latitude,
          address.longitude,
          queuePosition,
          quote.subtotal,
          quote.deliveryCharge,
          quote.peakCharge,
          quote.taxAmount,
          quote.totalAmount,
          lockedPricing,
          specialInstructions,
          quote.estimatedDeliveryMinutes,
          quote.estimatedDeliveryMinutes,
          paymentMethod,
          paymentStatus,
          idempotencyKey
        );

      const orderId = info.lastInsertRowid;

      const insertOrderItem = db.prepare(
        `INSERT INTO order_items (order_id, food_item_id, item_name, unit_price, quantity, total_price, special_instructions)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ci of cartItems) {
        insertOrderItem.run(
          orderId,
          ci.food_item_id,
          ci.name,
          ci.price,
          ci.quantity,
          Math.round(ci.price * ci.quantity * 100) / 100,
          ci.special_instructions || ''
        );
      }

      if (hubSelection) {
        db.prepare(
          `INSERT INTO multi_restaurant_orders (order_id, hub_id, centroid_lat, centroid_lng)
           VALUES (?, ?, ?, ?)`
        ).run(orderId, hubSelection.hub.id, hubSelection.centroid.latitude, hubSelection.centroid.longitude);

        const insertSuborder = db.prepare(
          `INSERT INTO order_suborders (parent_order_id, restaurant_id, hub_id, order_number, subtotal)
           VALUES (?, ?, ?, ?, ?)`
        );
        const insertSuborderItem = db.prepare(
          `INSERT INTO order_suborder_items
           (suborder_id, food_item_id, item_name, unit_price, quantity, total_price, special_instructions)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const childRestaurant of restaurants) {
          const childItems = cartItems.filter((item) => item.restaurant_id === childRestaurant.id);
          const childSubtotal = Math.round(
            childItems.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0) * 100
          ) / 100;
          const childOrderNumber = `${orderNumber}-R${childRestaurant.id}`;
          const suborder = insertSuborder.run(
            orderId,
            childRestaurant.id,
            hubSelection.hub.id,
            childOrderNumber,
            childSubtotal
          );
          for (const item of childItems) {
            insertSuborderItem.run(
              suborder.lastInsertRowid,
              item.food_item_id,
              item.name,
              item.price,
              item.quantity,
              Math.round(item.price * item.quantity * 100) / 100,
              item.special_instructions || ''
            );
          }
        }
      }

      db.prepare(
        `INSERT INTO payments (order_id, user_id, amount, method, status, transaction_ref, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`
      ).run(orderId, req.user.id, quote.totalAmount, paymentMethod, paymentStatus, transactionRef, isSimulatedOnline ? 1 : 0);

      db.prepare(
        `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
         VALUES (?, 'Order Placed', ?, 1)`
      ).run(
        orderId,
        isSimulatedOnline
          ? `Order placed with Simulated Online Payment (${transactionRef}) in FCFS queue (#${queuePosition}).`
          : `Order placed (Cash on Delivery — Pending Collection) in FCFS queue (#${queuePosition}).`
      );

      for (const childRestaurant of restaurants) {
        db.prepare('UPDATE restaurants SET active_order_count = active_order_count + 1 WHERE id = ?').run(
          childRestaurant.id
        );
      }

      // Clear cart only after successful order placement
      db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
      db.prepare('UPDATE shopping_carts SET restaurant_id = NULL, coupon_code = NULL WHERE id = ?').run(cart.id);

      return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    });

    // Initiate internal automatic delivery partner reservation (keeps status at 'Order Placed' and hides partner details until assignment stage)
    assignBestPartnerForOrder(createdOrder.id, {
      mode: 'auto',
      notifyCustomer: false,
      keepOrderStatus: true,
    });

    finalizeOrderNotificationsAndEvents(createdOrder, restaurant, quote);

    if (hubSelection) {
      const hubPayload = {
        hubId: hubSelection.hub.id,
        orderId: createdOrder.id,
        orderNumber: createdOrder.order_number,
        status: createdOrder.status,
      };
      emitHubNewOrder(hubSelection.hub.id, hubPayload);
      publishHubStream(hubSelection.hub.id, 'hub:new_order', hubPayload);
    }

    res.status(201).json({
      message: isSimulatedOnline
        ? 'Payment Successful (Simulated) and Order Placed Successfully!'
        : 'Order Placed Successfully (Cash on Delivery — Pending Collection).',
      order: createdOrder,
      centralHub: hubSelection ? { ...hubSelection.hub, centroid: hubSelection.centroid } : null,
      subOrders: hubSelection
        ? restaurants.map((childRestaurant) => ({ restaurantId: childRestaurant.id, restaurantName: childRestaurant.name }))
        : [],
      transactionRef,
    });
  } catch (err) {
    next(err);
  }
});

function validateCheckoutPrerequisites(userId, addressId) {
  const cart = getOrCreateCart(userId);
  const cartItems = db
    .prepare(
      `SELECT ci.*, fi.name, fi.price, fi.is_available, fi.restaurant_id
       FROM cart_items ci JOIN food_items fi ON fi.id = ci.food_item_id
       WHERE ci.cart_id = ?`
    )
    .all(cart.id);

  if (!cartItems.length) {
    const err = new Error('Your cart is empty.');
    err.statusCode = 400;
    throw err;
  }

  const unavailable = cartItems.find((i) => !i.is_available);
  if (unavailable) {
    const err = new Error(`${unavailable.name} just became unavailable. Please remove it from cart.`);
    err.statusCode = 400;
    throw err;
  }

  const address = db
    .prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?')
    .get(Number(addressId), userId);
  if (!address) {
    const err = new Error('Please select or save a valid delivery address before placing your order.');
    err.statusCode = 400;
    throw err;
  }

  const restaurants = [...new Set(cartItems.map((item) => item.restaurant_id))].map((restaurantId) =>
    db.prepare('SELECT * FROM restaurants WHERE id = ?').get(restaurantId)
  );
  const restaurant = restaurants[0];
  const closedRestaurant = restaurants.find((item) => !item || !item.is_open);
  if (closedRestaurant) {
    const err = new Error(`${closedRestaurant?.name || 'A selected restaurant'} is currently closed.`);
    err.statusCode = 400;
    throw err;
  }

  const settings = getSettingsMap();
  const peakBefore = getPeakLoadSnapshot();

  if (peakBefore.totalActiveOrders >= Number(settings.max_system_active_orders || 120)) {
    const err = new Error(
      'Platform is currently at maximum order capacity due to peak load. Please retry in a few minutes.'
    );
    err.statusCode = 503;
    throw err;
  }

  const atCapacity = restaurants.find((item) => item.active_order_count >= item.max_active_orders);
  if (atCapacity) {
    const err = new Error(
      `${atCapacity.name} has reached its active order limit (${atCapacity.max_active_orders}). Please try again shortly.`
    );
    err.statusCode = 429;
    throw err;
  }

  const hubSelection = restaurants.length > 1 ? resolveCentralHub(restaurants) : null;
  if (restaurants.length > 1 && !hubSelection) {
    const err = new Error('No Central Hub is currently available for this order. Please try again shortly.');
    err.statusCode = 503;
    throw err;
  }
  const quoteRestaurant = hubSelection
    ? {
        latitude: hubSelection.hub.latitude,
        longitude: hubSelection.hub.longitude,
        service_radius_km: Number(settings.max_service_radius_km || 15),
      }
    : restaurant;
  const quote = computeOrderQuote({
    items: cartItems,
    restaurant: quoteRestaurant,
    deliveryLat: address.latitude,
    deliveryLng: address.longitude,
  });

  if (hubSelection) {
    const restaurantsReachHub = restaurants.every(
      (item) =>
        haversineDistanceKm(item.latitude, item.longitude, hubSelection.hub.latitude, hubSelection.hub.longitude) <=
        Number(item.service_radius_km || settings.max_service_radius_km || 15)
    );
    quote.withinServiceArea = quote.withinServiceArea && restaurantsReachHub;
  }

  if (!quote.withinServiceArea) {
    const err = new Error(
      `${restaurant.name} does not deliver to this address (${quote.distanceKm} km away, max delivery radius ${quote.maxServiceRadiusKm} km).`
    );
    err.statusCode = 400;
    throw err;
  }

  return { cart, cartItems, address, restaurant, restaurants, hubSelection, quote };
}

function finalizeOrderNotificationsAndEvents(order, restaurant, quote) {
  const notifInfo = db
    .prepare(
      `INSERT INTO notifications (user_id, title, message, type, order_id)
       VALUES (?, 'Order Placed Successfully', ?, 'success', ?)`
    )
    .run(
      order.user_id,
      `Your order #${order.order_number} from ${restaurant.name} (₹${order.total_amount}) has been placed!`,
      order.id
    );
  emitNotification(order.user_id, db.prepare('SELECT * FROM notifications WHERE id = ?').get(notifInfo.lastInsertRowid));

  if (quote.isPeakActive) {
    notifyCustomerAboutPeakDelay(order.id, order.user_id, order.estimated_delivery_minutes);
  }

  emitOrderUpdate(order.id, order.user_id, {
    orderId: order.id,
    orderNumber: order.order_number,
    status: order.status,
  });
  emitAdminEvent('admin:new_order', {
    orderId: order.id,
    orderNumber: order.order_number,
    restaurantName: restaurant.name,
    totalAmount: order.total_amount,
  });
  emitAdminEvent('admin:peak_metrics', getPeakLoadSnapshot());
}

// ============================================================================
// ORDER LISTING, MODIFICATION (CHANGING REQUIREMENTS), CANCELLATION
// ============================================================================

router.get('/customer/orders', ...customerOnly, (req, res) => {
  const { page, limit, offset } = parsePagination(req.query, 15, 50);
  const orders = db
    .prepare(
      `SELECT o.*, r.name AS restaurant_name, r.image_url AS restaurant_image, r.address AS restaurant_address
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(req.user.id, limit, offset);

  const enriched = orders.map((ord) => {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(ord.id);
    const partnerVisible = ['Delivery Partner Assigned', 'Picked Up', 'Out for Delivery'].includes(ord.status);
    let partner = null;
    if (partnerVisible) {
      const row = db
        .prepare(
          `SELECT dp.name, dp.mobile, dp.vehicle_type, dp.rating, dp.partner_code
           FROM delivery_assignments da
           JOIN delivery_partners dp ON dp.id = da.partner_id
           WHERE da.order_id = ? AND da.status IN ('assigned', 'picked_up')
           ORDER BY da.id DESC LIMIT 1`
        )
        .get(ord.id);
      if (row) {
        const isSimulatedPartner =
          String(row.name || '').includes('(Demo Rider)') || String(row.partner_code || '').startsWith('DP-');
        partner = {
          ...row,
          is_simulated_partner: isSimulatedPartner,
          allow_call: !isSimulatedPartner,
        };
      }
    }
    return { ...ord, items, partner };
  });

  const total = db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE user_id = ?').get(req.user.id).cnt;
  res.json({
    orders: enriched,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

router.get('/customer/orders/:id', ...customerOnly, (req, res) => {
  const order = db
    .prepare(
      `SELECT o.*, r.name AS restaurant_name, r.address AS restaurant_address, r.latitude AS restaurant_lat, r.longitude AS restaurant_lng
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ? AND o.user_id = ?`
    )
    .get(Number(req.params.id), req.user.id);

  if (!order) return res.status(404).json({ error: 'Order not found.' });

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const tracking = db.prepare('SELECT * FROM order_tracking WHERE order_id = ? ORDER BY id ASC').all(order.id);
  const settings = getSettingsMap();

  res.json({
    order,
    items,
    tracking,
    policy: {
      allowCancelBeforeStatus: settings.allow_cancel_before_status,
      cancellationFeeAfterConfirm: settings.cancellation_fee_after_confirm,
      maxServiceRadiusKm: settings.max_service_radius_km,
    },
  });
});

// Modify Eligible Order (Changing Requirements)
router.put('/customer/orders/:id/modify', ...customerOnly, (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, req.user.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) {
      return res.status(400).json({ error: `Cannot modify an order that is already ${order.status}.` });
    }

    const restaurant = db.prepare('SELECT * FROM restaurants WHERE id = ?').get(order.restaurant_id);
    const existingItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
    const { items: requestedItems, addressId, specialInstructions, approvePriceChange } = req.body;

    const prePreparation = ['Order Placed', 'Order Confirmed'].includes(order.status);
    const preDispatch = ['Order Placed', 'Order Confirmed', 'Preparing Food', 'Ready for Pickup'].includes(order.status);

    let nextItems = existingItems.map((it) => ({
      food_item_id: it.food_item_id,
      name: it.item_name,
      unit_price: it.unit_price,
      quantity: it.quantity,
      special_instructions: it.special_instructions,
    }));

    let itemsChanged = false;
    if (Array.isArray(requestedItems)) {
      if (!prePreparation) {
        return res.status(400).json({
          error: `Items and quantities cannot be modified once food preparation has started (current status: ${order.status}).`,
        });
      }
      if (requestedItems.length === 0) {
        return res.status(400).json({ error: 'Order must contain at least 1 item. Use cancel order instead.' });
      }

      const rebuilt = [];
      for (const reqItem of requestedItems) {
        const qty = Math.max(1, Math.min(50, Math.floor(Number(reqItem.quantity || 1))));
        const existingMatch = existingItems.find((e) => e.food_item_id === Number(reqItem.foodItemId));

        const dbFood = db
          .prepare('SELECT * FROM food_items WHERE id = ? AND restaurant_id = ? AND is_available = 1')
          .get(Number(reqItem.foodItemId), order.restaurant_id);
        if (!dbFood) {
          return res.status(400).json({ error: `Item #${reqItem.foodItemId} is unavailable for this restaurant.` });
        }

        // Preserve locked unit price on confirmed orders unless customer explicitly approves modification
        const unitPrice =
          order.status !== 'Order Placed' && existingMatch && !approvePriceChange ? existingMatch.unit_price : dbFood.price;
        rebuilt.push({
          food_item_id: dbFood.id,
          name: dbFood.name,
          unit_price: unitPrice,
          quantity: qty,
          special_instructions: sanitizeText(reqItem.specialInstructions || '', 150),
        });
      }
      nextItems = rebuilt;
      itemsChanged = true;
    }

    let nextAddress = JSON.parse(order.delivery_address_snapshot);
    let nextLat = order.delivery_lat;
    let nextLng = order.delivery_lng;
    let nextAddressId = order.address_id;
    let addressChanged = false;

    if (addressId && Number(addressId) !== order.address_id) {
      if (!preDispatch) {
        return res.status(400).json({
          error: `Delivery address cannot be changed after dispatch (current status: ${order.status}).`,
        });
      }
      const addrRow = db
        .prepare('SELECT * FROM customer_addresses WHERE id = ? AND user_id = ?')
        .get(Number(addressId), req.user.id);
      if (!addrRow) return res.status(404).json({ error: 'Selected delivery address not found.' });

      const settings = getSettingsMap();
      const allowedRadius = Number(restaurant.service_radius_km ?? settings.max_service_radius_km ?? 15);
      const dist = haversineDistanceKm(restaurant.latitude, restaurant.longitude, addrRow.latitude, addrRow.longitude);
      if (dist > allowedRadius) {
        return res.status(400).json({
          error: `New address is ${dist} km away, exceeding ${restaurant.name}'s ${allowedRadius} km delivery radius.`,
        });
      }
      nextAddress = addrRow;
      nextLat = addrRow.latitude;
      nextLng = addrRow.longitude;
      nextAddressId = addrRow.id;
      addressChanged = true;
    }

    const nextInstructions =
      specialInstructions !== undefined ? sanitizeText(specialInstructions, 300) : order.special_instructions;
    const instructionsChanged = nextInstructions !== order.special_instructions;

    if (!itemsChanged && !addressChanged && !instructionsChanged) {
      return res.status(400).json({ error: 'No changes detected.' });
    }

    const quote = computeOrderQuote({
      items: nextItems,
      restaurant,
      deliveryLat: nextLat,
      deliveryLng: nextLng,
    });

    const isAlreadyPaid = ['paid', 'SIMULATED_PAID'].includes(order.payment_status);
    const priceDiff = Math.round((quote.totalAmount - order.total_amount) * 100) / 100;
    if ((itemsChanged || addressChanged) && priceDiff !== 0 && !approvePriceChange) {
      return res.status(409).json({
        requiresApproval: true,
        message: isAlreadyPaid
          ? priceDiff > 0
            ? `Order total increases by ₹${priceDiff}. The balance ₹${priceDiff} will be collected on delivery upon your approval.`
            : `Order total decreases by ₹${Math.abs(priceDiff)}. ₹${Math.abs(priceDiff)} will be refunded to your original payment method.`
          : 'Confirming this modification will update your order total.',
        previousTotal: order.total_amount,
        newTotal: quote.totalAmount,
        priceDifference: priceDiff,
        alreadyPaid: isAlreadyPaid,
        newEstimatedMinutes: quote.estimatedDeliveryMinutes,
      });
    }

    const finalTotal = itemsChanged || addressChanged ? quote.totalAmount : order.total_amount;
    const finalEta = itemsChanged || addressChanged ? quote.estimatedDeliveryMinutes : order.estimated_delivery_minutes;

    let paymentAdjustmentMsg = '';
    if (isAlreadyPaid && priceDiff !== 0) {
      paymentAdjustmentMsg =
        priceDiff > 0
          ? ` (Additional ₹${priceDiff} payable on delivery)`
          : ` (Refund of ₹${Math.abs(priceDiff)} initiated)`;
    }

    runTransaction(() => {
      if (itemsChanged) {
        db.prepare('DELETE FROM order_items WHERE order_id = ?').run(orderId);
        const ins = db.prepare(
          `INSERT INTO order_items (order_id, food_item_id, item_name, unit_price, quantity, total_price, special_instructions)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of nextItems) {
          ins.run(
            orderId,
            it.food_item_id,
            it.name,
            it.unit_price,
            it.quantity,
            Math.round(it.unit_price * it.quantity * 100) / 100,
            it.special_instructions
          );
        }
        logRequirementChange({
          entityType: 'order',
          entityId: order.order_number,
          fieldName: 'order_items & total',
          previousValue: `₹${order.total_amount} (${existingItems.length} items)`,
          updatedValue: `₹${finalTotal} (${nextItems.length} items)`,
          changedBy: req.user,
          reason: `Customer modified order items/quantities${paymentAdjustmentMsg}`,
        });
      }

      if (addressChanged) {
        logRequirementChange({
          entityType: 'order',
          entityId: order.order_number,
          fieldName: 'delivery_address',
          previousValue: JSON.parse(order.delivery_address_snapshot).address_line || 'Previous address',
          updatedValue: nextAddress.address_line,
          changedBy: req.user,
          reason: 'Customer updated delivery address before dispatch',
        });
      }

      if (instructionsChanged) {
        logRequirementChange({
          entityType: 'order',
          entityId: order.order_number,
          fieldName: 'special_instructions',
          previousValue: order.special_instructions || '(none)',
          updatedValue: nextInstructions || '(none)',
          changedBy: req.user,
          reason: 'Customer updated preparation instructions',
        });
      }

      db.prepare(
        `UPDATE orders SET
          address_id = ?, delivery_address_snapshot = ?, delivery_lat = ?, delivery_lng = ?,
          subtotal = ?, delivery_charge = ?, peak_charge = ?, tax_amount = ?, discount_amount = 0, total_amount = ?,
          special_instructions = ?, estimated_delivery_minutes = ?,
          estimated_delivery_at = datetime('now', '+' || ? || ' minutes'),
          modification_count = modification_count + 1, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextAddressId,
        JSON.stringify(nextAddress),
        nextLat,
        nextLng,
        itemsChanged || addressChanged ? quote.subtotal : order.subtotal,
        itemsChanged || addressChanged ? quote.deliveryCharge : order.delivery_charge,
        itemsChanged || addressChanged ? quote.peakCharge : order.peak_charge,
        itemsChanged || addressChanged ? quote.taxAmount : order.tax_amount,
        finalTotal,
        nextInstructions,
        finalEta,
        finalEta,
        orderId
      );

      db.prepare(`UPDATE payments SET amount = ? WHERE order_id = ?`).run(finalTotal, orderId);

      db.prepare(
        `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
         VALUES (?, ?, ?, 1)`
      ).run(
        orderId,
        order.status,
        `Order modified by customer (Total: ₹${finalTotal}, ETA: ~${finalEta}m)${paymentAdjustmentMsg}`
      );
    });

    const updatedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    emitOrderUpdate(orderId, req.user.id, {
      orderId,
      orderNumber: order.order_number,
      status: updatedOrder.status,
      modified: true,
    });
    res.json({ message: `Order modified successfully.${paymentAdjustmentMsg}`, order: updatedOrder });
  } catch (err) {
    next(err);
  }
});

// Cancel Order according to dynamic Cancellation Policy
router.post('/customer/orders/:id/cancel', ...customerOnly, (req, res) => {
  const orderId = Number(req.params.id);
  const reason = sanitizeText(req.body.reason || 'Cancelled by customer', 200);
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, req.user.id);

  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) {
    return res.status(400).json({ error: `Order is already ${order.status}.` });
  }

  const settings = getSettingsMap();
  const statusFlow = [
    'Order Placed',
    'Order Confirmed',
    'Preparing Food',
    'Ready for Pickup',
    'Delivery Partner Assigned',
    'Picked Up',
    'Out for Delivery',
    'Delivered',
  ];
  const cutoffStatus = settings.allow_cancel_before_status || 'Preparing Food';
  const currentIdx = statusFlow.indexOf(order.status);
  const cutoffIdx = statusFlow.indexOf(cutoffStatus);

  if (cutoffIdx >= 0 && currentIdx >= cutoffIdx) {
    return res.status(400).json({
      error: `Cancellation policy does not permit cancelling once status reaches "${cutoffStatus}" (current: "${order.status}").`,
    });
  }

  const fee = order.status === 'Order Placed' ? 0 : Number(settings.cancellation_fee_after_confirm || 0);

  runTransaction(() => {
    db.prepare(
      `UPDATE orders SET status = 'Cancelled', queue_status = 'cancelled', cancellation_reason = ?, cancelled_by = 'customer',
       payment_status = CASE WHEN payment_status IN ('paid', 'SIMULATED_PAID') THEN 'refunded' ELSE payment_status END,
       updated_at = datetime('now') WHERE id = ?`
    ).run(reason, orderId);

    db.prepare(
      `UPDATE payments SET status = CASE WHEN status IN ('paid', 'SIMULATED_PAID') THEN 'refunded' ELSE 'failed' END WHERE order_id = ?`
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
    db.prepare(`UPDATE order_suborders SET status = 'Cancelled' WHERE parent_order_id = ?`).run(orderId);
    db.prepare(`UPDATE multi_restaurant_orders SET consolidation_status = 'Cancelled' WHERE order_id = ?`).run(orderId);

    db.prepare(
      `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
       VALUES (?, 'Cancelled', ?, 1)`
    ).run(orderId, `Order cancelled by customer. ${fee > 0 ? `Cancellation fee: ₹${fee}.` : 'Full refund initiated if paid.'}`);
  });

  releasePartnerForOrder(orderId, { markDelivered: false });
  processPendingQueue();

  emitOrderUpdate(orderId, req.user.id, { orderId, orderNumber: order.order_number, status: 'Cancelled' });
  res.json({
    message:
      fee > 0
        ? `Order cancelled. Cancellation fee of ₹${fee} applies per policy.`
        : 'Order cancelled successfully.',
    cancellationFee: fee,
  });
});

router.get('/customer/orders/:id/messages', ...customerOnly, (req, res) => {
  const orderId = Number(req.params.id);
  const order = db
    .prepare(
      `SELECT o.id, o.order_number, o.user_id, mo.hub_id
       FROM orders o JOIN multi_restaurant_orders mo ON mo.order_id = o.id
       WHERE o.id = ? AND o.user_id = ?`
    )
    .get(orderId, req.user.id);
  if (!order) {
    const exists = db.prepare('SELECT 1 FROM orders WHERE id = ?').get(orderId);
    return res.status(exists ? 403 : 404).json({ error: exists ? 'Access denied.' : 'Order not found.' });
  }

  db.prepare(
    `UPDATE hub_messages SET is_read = 1
     WHERE hub_id = ? AND order_id = ? AND recipient_user_id = ? AND recipient_partner_id IS NULL`
  ).run(order.hub_id, orderId, req.user.id);
  const messages = db
    .prepare(
      `SELECT m.*, sender.full_name AS sender_name, recipient.full_name AS recipient_name
       FROM hub_messages m
       JOIN users sender ON sender.id = m.sender_user_id
       LEFT JOIN users recipient ON recipient.id = m.recipient_user_id
       WHERE m.hub_id = ? AND m.order_id = ? AND m.recipient_partner_id IS NULL
         AND (m.sender_user_id = ? OR m.recipient_user_id = ?)
       ORDER BY m.created_at ASC, m.id ASC`
    )
    .all(order.hub_id, orderId, req.user.id, req.user.id);
  res.json({ messages });
});

router.post('/customer/orders/:id/messages', ...customerOnly, (req, res) => {
  const orderId = Number(req.params.id);
  const order = db
    .prepare(
      `SELECT o.id, o.order_number, o.user_id, mo.hub_id
       FROM orders o JOIN multi_restaurant_orders mo ON mo.order_id = o.id
       WHERE o.id = ? AND o.user_id = ?`
    )
    .get(orderId, req.user.id);
  if (!order) {
    const exists = db.prepare('SELECT 1 FROM orders WHERE id = ?').get(orderId);
    return res.status(exists ? 403 : 404).json({ error: exists ? 'Access denied.' : 'Order not found.' });
  }

  const message = sanitizeText(req.body.message, 1000);
  if (!message) return res.status(400).json({ error: 'Message is required.' });
  const manager = db
    .prepare('SELECT user_id FROM hub_managers WHERE hub_id = ? ORDER BY created_at ASC LIMIT 1')
    .get(order.hub_id);
  if (!manager) return res.status(409).json({ error: 'No manager is assigned to this Central Hub.' });

  const result = db
    .prepare(
      `INSERT INTO hub_messages
       (hub_id, order_id, sender_user_id, recipient_user_id, message, message_type)
       VALUES (?, ?, ?, ?, ?, 'text')`
    )
    .run(order.hub_id, orderId, req.user.id, manager.user_id, message);
  const savedMessage = db.prepare('SELECT * FROM hub_messages WHERE id = ?').get(result.lastInsertRowid);
  const notificationResult = db
    .prepare(
      `INSERT INTO notifications (user_id, title, message, type, order_id, hub_id, tracking_code, preview)
       VALUES (?, 'Customer Message', ?, 'order', ?, ?, ?, ?)`
    )
    .run(
      manager.user_id,
      `New message for order #${order.order_number}: ${message.slice(0, 80)}`,
      orderId,
      order.hub_id,
      order.order_number,
      message.slice(0, 160)
    );
  const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(notificationResult.lastInsertRowid);
  emitNotification(
    manager.user_id,
    notification
  );
  emitHubOrderMessage(order.hub_id, manager.user_id, {
    message: savedMessage,
    notification,
    orderId,
    trackingCode: order.order_number,
  });
  emitHubMessage(order.hub_id, manager.user_id, null, { ...savedMessage, orderNumber: order.order_number });
  res.status(201).json({ message: savedMessage });
});

// Customer Notifications
router.get('/customer/notifications', ...customerOnly, (req, res) => {
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.user.id);
  const unreadCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user.id).cnt;
  res.json({ notifications, unreadCount });
});

router.put('/customer/notifications/read-all', ...customerOnly, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ message: 'All notifications marked as read.' });
});

router.put('/customer/notifications/:id/read', ...customerOnly, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json({ message: 'Notification marked as read.' });
});

export default router;

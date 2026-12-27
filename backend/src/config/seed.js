import { db, initializeSchema, runTransaction } from './db.js';
import { haversineDistanceKm } from '../middleware/validate.js';
import bcrypt from 'bcryptjs';

export const DEFAULT_SYSTEM_SETTINGS = [
  {
    key: 'base_delivery_charge',
    value: '30',
    value_type: 'number',
    category: 'delivery',
    label: 'Base Delivery Charge (₹)',
    description: 'Standard flat delivery fee applied to orders below the free delivery threshold.',
  },
  {
    key: 'per_km_delivery_charge',
    value: '6',
    value_type: 'number',
    category: 'delivery',
    label: 'Extra Per-KM Charge (₹)',
    description: 'Additional charge per km beyond the first 3 km.',
  },
  {
    key: 'free_delivery_threshold',
    value: '499',
    value_type: 'number',
    category: 'delivery',
    label: 'Free Delivery Order Threshold (₹)',
    description: 'Subtotal above which standard delivery fee is waived (excluding peak surcharge).',
  },
  {
    key: 'tax_rate_percent',
    value: '5',
    value_type: 'number',
    category: 'pricing',
    label: 'GST Tax Rate (%)',
    description: 'Tax percentage applied to order subtotal.',
  },
  {
    key: 'peak_mode_enabled',
    value: 'false',
    value_type: 'boolean',
    category: 'peak',
    label: 'Manual Peak Mode Override',
    description: 'Force peak-time load management mode ON or OFF manually.',
  },
  {
    key: 'peak_auto_detect_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'peak',
    label: 'Automatic Peak-Load Detection',
    description: 'Automatically activate peak mode during configured peak hours or high incoming order rate.',
  },
  {
    key: 'peak_order_threshold_5min',
    value: '8',
    value_type: 'number',
    category: 'peak',
    label: 'Auto-Peak Order Threshold (per 5 min)',
    description: 'Number of incoming orders within 5 minutes that triggers automatic peak mode.',
  },
  {
    key: 'peak_time_surcharge',
    value: '25',
    value_type: 'number',
    category: 'peak',
    label: 'Peak-Time Surcharge (₹)',
    description: 'Extra fee disclosed before checkout during peak-time demand.',
  },
  {
    key: 'peak_hours_windows',
    value: JSON.stringify([
      { label: 'Lunch Rush', start: '12:00', end: '14:30' },
      { label: 'Dinner Rush', start: '19:00', end: '22:30' },
    ]),
    value_type: 'json',
    category: 'peak',
    label: 'Configured Peak-Hour Windows',
    description: 'Daily time windows treated as scheduled peak-demand periods.',
  },
  {
    key: 'weekend_peak_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'peak',
    label: 'Weekend Peak Multiplier',
    description: 'Enable peak-load readiness automatically on Saturday and Sunday evenings.',
  },
  {
    key: 'base_delivery_eta_minutes',
    value: '30',
    value_type: 'number',
    category: 'delivery',
    label: 'Base Delivery Time Estimate (mins)',
    description: 'Baseline delivery duration used in ETA calculations.',
  },
  {
    key: 'peak_extra_eta_minutes',
    value: '15',
    value_type: 'number',
    category: 'peak',
    label: 'Peak-Time Extra ETA (mins)',
    description: 'Additional buffer added to estimated delivery times during peak load.',
  },
  {
    key: 'max_system_active_orders',
    value: '120',
    value_type: 'number',
    category: 'capacity',
    label: 'Maximum Concurrent Active Orders',
    description: 'Global active order capacity across the platform queue.',
  },
  {
    key: 'max_service_radius_km',
    value: '15',
    value_type: 'number',
    category: 'delivery',
    label: 'Maximum Delivery Radius (km)',
    description: 'Maximum allowed distance between restaurant and customer delivery address.',
  },
  {
    key: 'allow_cancel_before_status',
    value: 'Preparing Food',
    value_type: 'string',
    category: 'policy',
    label: 'Cancellation Allowed Before Status',
    description: 'Customers may cancel orders only prior to this stage.',
  },
  {
    key: 'cancellation_fee_after_confirm',
    value: '25',
    value_type: 'number',
    category: 'policy',
    label: 'Post-Confirmation Cancellation Fee (₹)',
    description: 'Cancellation fee applied if an order is cancelled after confirmation.',
  },
];

export function ensureDefaultSettings() {
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO system_settings (key, value, value_type, category, label, description)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const s of DEFAULT_SYSTEM_SETTINGS) {
    insertSetting.run(s.key, s.value, s.value_type, s.category, s.label, s.description);
  }
}

function ensureCentralHubs() {
  const insertHub = db.prepare(
    `INSERT OR IGNORE INTO central_hubs (code, name, city, latitude, longitude)
     VALUES (?, ?, 'Bengaluru', ?, ?)`
  );
  insertHub.run('CBD_HUB', 'FoodExpress Central Hub - CBD', 12.9716, 77.5946);
  insertHub.run('SOUTH_HUB', 'FoodExpress Central Hub - South', 12.9279, 77.6271);
  insertHub.run('NORTH_HUB', 'FoodExpress Central Hub - North', 13.0285, 77.5946);
  insertHub.run('EAST_HUB', 'FoodExpress Central Hub - East', 12.9784, 77.6934);
  insertHub.run('WEST_HUB', 'FoodExpress Central Hub - West', 12.9719, 77.5190);
  db.prepare(
    `UPDATE central_hubs SET code = 'CBD_HUB' WHERE name = 'FoodExpress Central Hub - CBD'`
  ).run();
  db.prepare(
    `UPDATE central_hubs SET code = 'SOUTH_HUB' WHERE name = 'FoodExpress Central Hub - South'`
  ).run();
  db.prepare(
    `UPDATE central_hubs SET code = 'NORTH_HUB' WHERE name = 'FoodExpress Central Hub - North'`
  ).run();
  db.prepare(
    `UPDATE central_hubs SET code = 'EAST_HUB' WHERE name = 'FoodExpress Central Hub - East'`
  ).run();
  db.prepare(
    `UPDATE central_hubs SET code = 'WEST_HUB' WHERE name = 'FoodExpress Central Hub - West'`
  ).run();
  db.prepare(
    `UPDATE central_hubs SET is_active = 1
     WHERE code IN ('CBD_HUB', 'SOUTH_HUB', 'NORTH_HUB', 'EAST_HUB', 'WEST_HUB')`
  ).run();
}

const DEV_HUB_MANAGER_EMAIL = 'hub.manager@foodexpress.local';
const DEV_HUB_MANAGER_PASSWORD = 'HubManager123!';

function ensureDevHubManager() {
  const hub = db.prepare(
    `SELECT id FROM central_hubs WHERE is_active = 1 ORDER BY id ASC LIMIT 1`
  ).get();
  if (!hub) return null;

  const passwordHash = bcrypt.hashSync(DEV_HUB_MANAGER_PASSWORD, 12);
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(DEV_HUB_MANAGER_EMAIL);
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
    const result = db.prepare(
      `INSERT INTO users
       (full_name, email, mobile, password_hash, role, status, is_verified, is_active)
       VALUES (?, ?, '9999999999', ?, 'hub_manager', 'active', 1, 1)`
    ).run('Development Hub Manager', DEV_HUB_MANAGER_EMAIL, passwordHash);
    userId = Number(result.lastInsertRowid);
  }

  db.prepare(
    `INSERT INTO hub_managers (user_id, hub_id)
     VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET hub_id = excluded.hub_id`
  ).run(userId, hub.id);

  return { email: DEV_HUB_MANAGER_EMAIL, password: DEV_HUB_MANAGER_PASSWORD, hubId: hub.id };
}

export function ensureDevHubInvite() {
  if (process.env.NODE_ENV === 'production') return;
  const hub = db.prepare('SELECT id FROM central_hubs WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get();
  if (!hub) return;
  const existing = db
    .prepare('SELECT id FROM hub_invites WHERE hub_id = ? AND invite_name = ?')
    .get(hub.id, 'development-manager');
  if (existing) return;
  const code = process.env.HUB_MANAGER_INVITE_CODE || 'HUB-DEV-2026';
  const codeHash = bcrypt.hashSync(code, 12);
  db.prepare(
    `INSERT INTO hub_invites
     (hub_id, invite_name, code_hash, expires_at, max_uses, uses_remaining)
     VALUES (?, 'development-manager', ?, datetime('now', '+365 days'), 100, 100)`
  ).run(hub.id, codeHash);
}

function ensureHubRiders() {
  const hubs = db.prepare('SELECT id, latitude, longitude FROM central_hubs WHERE is_active = 1').all();
  const demoRiders = db
    .prepare("SELECT id, current_lat, current_lng FROM delivery_partners WHERE name LIKE '%(Demo Rider)%'")
    .all();
  const assignRider = db.prepare('INSERT OR IGNORE INTO hub_riders (hub_id, partner_id) VALUES (?, ?)');

  for (const rider of demoRiders) {
    const nearestHub = hubs
      .map((hub) => ({
        ...hub,
        distanceKm: haversineDistanceKm(rider.current_lat, rider.current_lng, hub.latitude, hub.longitude),
      }))
      .sort((left, right) => left.distanceKm - right.distanceKm || left.id - right.id)[0];
    if (nearestHub) assignRider.run(nearestHub.id, rider.id);
  }
}

/**
 * Populates ONLY catalog data (categories, restaurants, menus), system settings,
 * and demonstration delivery partners when empty.
 * Never seeds fake customers, fake orders, fake payments, or fake reviews.
 */
export function seedDatabase() {
  initializeSchema();
  ensureDefaultSettings();
  ensureCentralHubs();
  const devHubManager = ensureDevHubManager();
  ensureDevHubInvite();
  ensureHubRiders();

  const restaurantCount = db.prepare('SELECT COUNT(*) AS count FROM restaurants').get().count;
  if (restaurantCount > 0) {
    return {
      seeded: false,
      message: `Catalog already initialized. Test hub manager email=${devHubManager.email} password=${devHubManager.password}`,
    };
  }

  runTransaction(() => {
    const categories = [
      {
        name: 'Biryani & Rice',
        slug: 'biryani-rice',
        description: 'Aromatic Hyderabadi, Lucknowi & Donne biryanis',
        image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=600&q=80',
        sort_order: 1,
      },
      {
        name: 'North Indian',
        slug: 'north-indian',
        description: 'Rich curries, tandoori breads & paneer classics',
        image_url: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=600&q=80',
        sort_order: 2,
      },
      {
        name: 'South Indian',
        slug: 'south-indian',
        description: 'Crispy dosas, idlis, filter coffee & coastal specials',
        image_url: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=600&q=80',
        sort_order: 3,
      },
      {
        name: 'Pizza & Burgers',
        slug: 'pizza-burgers',
        description: 'Wood-fired pizzas, smash burgers & loaded fries',
        image_url: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=600&q=80',
        sort_order: 4,
      },
      {
        name: 'Chinese & Asian',
        slug: 'chinese-asian',
        description: 'Wok-tossed noodles, dimsums, momos & ramen',
        image_url: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=600&q=80',
        sort_order: 5,
      },
      {
        name: 'Healthy Bowls',
        slug: 'healthy-bowls',
        description: 'High-protein grain bowls, fresh salads & wraps',
        image_url: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80',
        sort_order: 6,
      },
      {
        name: 'Desserts & Shakes',
        slug: 'desserts-shakes',
        description: 'Artisanal cakes, gulab jamun, brownies & thick shakes',
        image_url: 'https://images.unsplash.com/photo-1551024601-bec78aea704b?auto=format&fit=crop&w=600&q=80',
        sort_order: 7,
      },
    ];

    const insertCat = db.prepare(`
      INSERT INTO food_categories (name, slug, description, image_url, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const c of categories) {
      insertCat.run(c.name, c.slug, c.description, c.image_url, c.sort_order);
    }

    const catMap = {};
    for (const row of db.prepare('SELECT id, slug FROM food_categories').all()) {
      catMap[row.slug] = row.id;
    }

    const restaurants = [
      {
        name: 'Spice Route Royal Kitchen',
        cuisine: 'North Indian, Mughlai',
        description: 'Slow-cooked royal gravies, charcoal tandoor kebabs and flaky naans.',
        address: '100 Feet Road, Indiranagar, Bengaluru',
        latitude: 12.9719,
        longitude: 77.6412,
        rating: 4.6,
        review_count: 0,
        avg_prep_minutes: 24,
        max_active_orders: 18,
        image_url: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 0,
      },
      {
        name: 'Nizam Dum Biryani House',
        cuisine: 'Hyderabadi, Biryani',
        description: 'Authentic saffron dum biryani sealed in clay handis with mirchi ka salan.',
        address: '80 Feet Road, Koramangala, Bengaluru',
        latitude: 12.9345,
        longitude: 77.6266,
        rating: 4.7,
        review_count: 0,
        avg_prep_minutes: 20,
        max_active_orders: 20,
        image_url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 0,
      },
      {
        name: 'Dakshin Express Tiffins',
        cuisine: 'South Indian, Coastal',
        description: 'Ghee roast dosas, mallige idlis and estate filter coffee.',
        address: 'Jayanagar 4th Block, Bengaluru',
        latitude: 12.9250,
        longitude: 77.5838,
        rating: 4.8,
        review_count: 0,
        avg_prep_minutes: 15,
        max_active_orders: 22,
        image_url: 'https://images.unsplash.com/photo-1552566626-52f8b828add9?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 1,
      },
      {
        name: 'Crust & Ember Woodfire',
        cuisine: 'Italian, Pizza, Burgers',
        description: '72-hour fermented sourdough pizzas & gourmet brioche burgers.',
        address: 'Church Street, MG Road, Bengaluru',
        latitude: 12.9746,
        longitude: 77.6062,
        rating: 4.5,
        review_count: 0,
        avg_prep_minutes: 22,
        max_active_orders: 16,
        image_url: 'https://images.unsplash.com/photo-1555992336-03a23c7b20ee?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 0,
      },
      {
        name: 'Wok & Lantern Asian',
        cuisine: 'Chinese, Pan-Asian, Momos',
        description: 'Smoky street-style noodles, steamed dimsums and fiery Sichuan bowls.',
        address: 'HSR Layout Sector 2, Bengaluru',
        latitude: 12.9121,
        longitude: 77.6446,
        rating: 4.4,
        review_count: 0,
        avg_prep_minutes: 19,
        max_active_orders: 16,
        image_url: 'https://images.unsplash.com/photo-1552566626-2d907dab0dff?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 0,
      },
      {
        name: 'GreenBowl Nutrition Lab',
        cuisine: 'Healthy, Salads, Continental',
        description: 'Macro-balanced protein bowls, cold-pressed smoothies & artisanal wraps.',
        address: 'Ulsoor Lake Road, Bengaluru',
        latitude: 12.9817,
        longitude: 77.6285,
        rating: 4.7,
        review_count: 0,
        avg_prep_minutes: 14,
        max_active_orders: 15,
        image_url: 'https://images.unsplash.com/photo-1466978913421-dad2ebd01d17?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 1,
      },
      {
        name: 'Velvet Oven Patisserie',
        cuisine: 'Desserts, Bakery, Shakes',
        description: 'Belgian chocolate cakes, warm gulab jamun jars and thick shakes.',
        address: 'Residency Road, Bengaluru',
        latitude: 12.9682,
        longitude: 77.6011,
        rating: 4.9,
        review_count: 0,
        avg_prep_minutes: 12,
        max_active_orders: 20,
        image_url: 'https://images.unsplash.com/photo-1559925393-8be0ec4767c8?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 1,
      },
      {
        name: 'Punjab Grill Dhaba',
        cuisine: 'Punjabi, Tandoor, North Indian',
        description: 'Hearty Punjabi comfort meals, dal makhani & stuffed parathas.',
        address: 'Whitefield Main Road, Bengaluru',
        latitude: 12.9698,
        longitude: 77.7499,
        rating: 4.3,
        review_count: 0,
        avg_prep_minutes: 25,
        max_active_orders: 14,
        image_url: 'https://images.unsplash.com/photo-1514933651103-005eec06c04b?auto=format&fit=crop&w=800&q=80',
        is_veg_only: 0,
      },
    ];

    const insertRest = db.prepare(`
      INSERT INTO restaurants (name, cuisine, description, address, latitude, longitude, rating, review_count, avg_prep_minutes, max_active_orders, image_url, is_veg_only)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of restaurants) {
      insertRest.run(
        r.name,
        r.cuisine,
        r.description,
        r.address,
        r.latitude,
        r.longitude,
        r.rating,
        r.review_count,
        r.avg_prep_minutes,
        r.max_active_orders,
        r.image_url,
        r.is_veg_only
      );
    }

    const restRows = db.prepare('SELECT id, name FROM restaurants').all();
    const restMap = {};
    for (const r of restRows) restMap[r.name] = r.id;

    const items = [
      [restMap['Spice Route Royal Kitchen'], catMap['north-indian'], 'Butter Chicken Masala', 'Charcoal-grilled chicken simmered in rich tomato-cashew makhani gravy.', 349, 0, 1, 4.8, 22, 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=600&q=80'],
      [restMap['Spice Route Royal Kitchen'], catMap['north-indian'], 'Paneer Tikka Lababdar', 'Smoked cottage cheese cubes in spiced onion-tomato gravy.', 299, 1, 1, 4.7, 20, 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=600&q=80'],
      [restMap['Spice Route Royal Kitchen'], catMap['north-indian'], 'Garlic Butter Naan (2 pcs)', 'Tandoor-baked flatbread brushed with roasted garlic butter.', 99, 1, 0, 4.6, 10, 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=600&q=80'],
      [restMap['Spice Route Royal Kitchen'], catMap['north-indian'], 'Dal Makhani Overnight', 'Slow-simmered black lentils finished with cream and white butter.', 269, 1, 1, 4.8, 18, 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=600&q=80'],
      [restMap['Spice Route Royal Kitchen'], catMap['biryani-rice'], 'Kashmiri Pulao', 'Fragrant basmati rice tossed with saffron, cashews and raisins.', 229, 1, 0, 4.4, 15, 'https://images.unsplash.com/photo-1596797038530-2c107229654b?auto=format&fit=crop&w=600&q=80'],

      [restMap['Nizam Dum Biryani House'], catMap['biryani-rice'], 'Hyderabadi Chicken Dum Biryani', 'Long-grain basmati rice layered with marinated chicken & saffron, served with raita.', 329, 0, 1, 4.9, 20, 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=600&q=80'],
      [restMap['Nizam Dum Biryani House'], catMap['biryani-rice'], 'Royal Mutton Dum Biryani', 'Tender spiced goat pieces slow-cooked on dum with caramelized onions.', 419, 0, 1, 4.8, 25, 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=600&q=80'],
      [restMap['Nizam Dum Biryani House'], catMap['biryani-rice'], 'Subz Nizami Veg Biryani', 'Garden vegetables & paneer cooked with royal spices and mint.', 259, 1, 0, 4.5, 18, 'https://images.unsplash.com/photo-1642821373181-696a54913e93?auto=format&fit=crop&w=600&q=80'],
      [restMap['Nizam Dum Biryani House'], catMap['biryani-rice'], 'Chicken 65 Biryani Combo', 'Spicy crispy Chicken 65 topped over aromatic biryani rice.', 359, 0, 1, 4.7, 20, 'https://images.unsplash.com/photo-1633945274405-b6c8069047b0?auto=format&fit=crop&w=600&q=80'],
      [restMap['Nizam Dum Biryani House'], catMap['desserts-shakes'], 'Double Ka Meetha', 'Traditional Hyderabadi saffron bread pudding topped with pistachios.', 139, 1, 0, 4.6, 8, 'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?auto=format&fit=crop&w=600&q=80'],

      [restMap['Dakshin Express Tiffins'], catMap['south-indian'], 'Mysore Ghee Roast Masala Dosa', 'Crispy golden crepe slathered with red garlic chutney and spiced potato.', 149, 1, 1, 4.9, 12, 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=600&q=80'],
      [restMap['Dakshin Express Tiffins'], catMap['south-indian'], 'Thatte Idli & Medu Vada Combo', 'Steamed soft rice cakes with crispy lentil donut, sambar & 3 chutneys.', 129, 1, 1, 4.7, 10, 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=600&q=80'],
      [restMap['Dakshin Express Tiffins'], catMap['south-indian'], 'Bisi Bele Bath Bowl', 'Karnataka spiced lentil rice tempered with ghee, cashews and boondi.', 169, 1, 0, 4.6, 14, 'https://images.unsplash.com/photo-1610192244261-3f33de3f55e4?auto=format&fit=crop&w=600&q=80'],
      [restMap['Dakshin Express Tiffins'], catMap['south-indian'], 'Rava Onion Podi Dosa', 'Crunchy semolina crepe with caramelized onions and gun-powder spice.', 159, 1, 0, 4.5, 13, 'https://images.unsplash.com/photo-1630383249896-424e482df921?auto=format&fit=crop&w=600&q=80'],
      [restMap['Dakshin Express Tiffins'], catMap['desserts-shakes'], 'Chikmagalur Filter Coffee Flask', 'Strong decoction coffee frothed with farm milk (serves 2).', 119, 1, 1, 4.8, 8, 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=600&q=80'],

      [restMap['Crust & Ember Woodfire'], catMap['pizza-burgers'], 'Margherita Burrata Woodfire Pizza', 'San Marzano tomato sauce, fresh basil and creamy burrata cheese.', 399, 1, 1, 4.7, 20, 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=600&q=80'],
      [restMap['Crust & Ember Woodfire'], catMap['pizza-burgers'], 'Smoked Pepperoni & Jalapeno Pizza', 'Woodfired crust loaded with mozzarella, pepperoni and pickled jalapenos.', 469, 0, 1, 4.6, 22, 'https://images.unsplash.com/photo-1628840042765-356cda07504e?auto=format&fit=crop&w=600&q=80'],
      [restMap['Crust & Ember Woodfire'], catMap['pizza-burgers'], 'Double Smash Lamb Burger', 'Juicy seared patties, cheddar melt, caramelized onions & house chipotle.', 329, 0, 1, 4.6, 18, 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=600&q=80'],
      [restMap['Crust & Ember Woodfire'], catMap['pizza-burgers'], 'Crispy Peri-Peri Paneer Burger', 'Crunchy spiced paneer fillet with slaw & garlic aioli.', 249, 1, 0, 4.5, 16, 'https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=600&q=80'],
      [restMap['Crust & Ember Woodfire'], catMap['pizza-burgers'], 'Truffle Parmesan Fries', 'Hand-cut crispy fries tossed in truffle oil and aged parmesan.', 179, 1, 0, 4.4, 12, 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=600&q=80'],

      [restMap['Wok & Lantern Asian'], catMap['chinese-asian'], 'Burnt Garlic Hakka Noodles', 'Wok-tossed noodles with crisp veggies, soy glaze & crispy garlic.', 219, 1, 1, 4.5, 16, 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=600&q=80'],
      [restMap['Wok & Lantern Asian'], catMap['chinese-asian'], 'Chilli Chicken & Fried Rice Bowl', 'Crispy wok-tossed chilli chicken paired with aromatic veg fried rice.', 289, 0, 1, 4.6, 18, 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=600&q=80'],
      [restMap['Wok & Lantern Asian'], catMap['chinese-asian'], 'Steamed Tibetan Chicken Momos (8 pcs)', 'Juicy minced chicken dumplings served with fiery red chilli chutney.', 189, 0, 1, 4.7, 15, 'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=600&q=80'],
      [restMap['Wok & Lantern Asian'], catMap['chinese-asian'], 'Crispy Veg Manchurian Gravy', 'Golden vegetable dumplings simmered in ginger-garlic soy sauce.', 209, 1, 0, 4.4, 16, 'https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=600&q=80'],
      [restMap['Wok & Lantern Asian'], catMap['chinese-asian'], 'Spicy Miso Ramen Bowl', 'Rich umami broth, springy ramen, bok choy, corn & marinated tofu.', 319, 1, 0, 4.6, 20, 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=600&q=80'],

      [restMap['GreenBowl Nutrition Lab'], catMap['healthy-bowls'], 'Mediterranean Quinoa Falafel Bowl', 'Tri-color quinoa, crispy herb falafel, hummus, olives & tahini drizzle.', 289, 1, 1, 4.8, 14, 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80'],
      [restMap['GreenBowl Nutrition Lab'], catMap['healthy-bowls'], 'Avocado & Grilled Paneer Power Salad', 'Baby spinach, roasted sweet potato, avocado and citrus vinaigrette.', 299, 1, 1, 4.7, 12, 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=600&q=80'],
      [restMap['GreenBowl Nutrition Lab'], catMap['healthy-bowls'], 'Chipotle Burrito Rice Bowl', 'Cilantro-lime brown rice, black beans, charred corn & guacamole.', 269, 1, 0, 4.6, 15, 'https://images.unsplash.com/photo-1543339308-43e59d6b73a6?auto=format&fit=crop&w=600&q=80'],
      [restMap['GreenBowl Nutrition Lab'], catMap['desserts-shakes'], 'Berry Chia Protein Smoothie', 'Mixed berries, almond milk, Greek yogurt and chia seeds.', 189, 1, 0, 4.7, 8, 'https://images.unsplash.com/photo-1553530666-ba11a7da3888?auto=format&fit=crop&w=600&q=80'],

      [restMap['Velvet Oven Patisserie'], catMap['desserts-shakes'], 'Belgian Dark Chocolate Truffle Cake', 'Decadent 3-layer dark chocolate ganache pastry.', 199, 1, 1, 4.9, 10, 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?auto=format&fit=crop&w=600&q=80'],
      [restMap['Velvet Oven Patisserie'], catMap['desserts-shakes'], 'Sizzling Walnut Brownie Box', 'Fudgy Belgian cocoa brownie with roasted walnuts and chocolate sauce.', 169, 1, 1, 4.8, 10, 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?auto=format&fit=crop&w=600&q=80'],
      [restMap['Velvet Oven Patisserie'], catMap['desserts-shakes'], 'Biscoff Caramel Thick Shake', 'Creamy Lotus Biscoff milkshake topped with crushed biscuit.', 219, 1, 0, 4.8, 8, 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?auto=format&fit=crop&w=600&q=80'],
      [restMap['Velvet Oven Patisserie'], catMap['desserts-shakes'], 'Warm Gulab Jamun (4 pcs)', 'Soft khoya dumplings steeped in cardamom-rose sugar syrup.', 129, 1, 1, 4.7, 8, 'https://images.unsplash.com/photo-1666190092159-3171cf0fbb12?auto=format&fit=crop&w=600&q=80'],

      [restMap['Punjab Grill Dhaba'], catMap['north-indian'], 'Amritsari Chole & Kulcha Thali', 'Spiced chickpeas with two flaky stuffed potato kulchas and lassi.', 239, 1, 1, 4.6, 18, 'https://images.unsplash.com/photo-1626132647523-66f5bf380027?auto=format&fit=crop&w=600&q=80'],
      [restMap['Punjab Grill Dhaba'], catMap['north-indian'], 'Tandoori Chicken Half', 'Yogurt & Kashmiri chilli marinated chicken roasted in clay oven.', 339, 0, 1, 4.7, 22, 'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?auto=format&fit=crop&w=600&q=80'],
      [restMap['Punjab Grill Dhaba'], catMap['biryani-rice'], 'Rajma Chawal Comfort Bowl', 'Homestyle kidney bean curry over steamed jeera basmati rice.', 199, 1, 0, 4.5, 15, 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=600&q=80'],
    ];

    const insertItem = db.prepare(`
      INSERT INTO food_items (restaurant_id, category_id, name, description, price, is_veg, is_popular, rating, prep_minutes, image_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      insertItem.run(...item);
    }

    // Clearly labelled demonstration delivery partners
    const partners = [
      ['DP-101', 'Karthik Rao (Demo Rider)', '9800112201', 'EV Scooter', 12.9718, 77.6400, 'available', 0, 3, 0, 4.9],
      ['DP-102', 'Suresh Kumar (Demo Rider)', '9800112202', 'Bike', 12.9355, 77.6250, 'available', 0, 3, 0, 4.8],
      ['DP-103', 'Imran Pasha (Demo Rider)', '9800112203', 'Scooter', 12.9740, 77.6080, 'available', 0, 3, 0, 4.7],
      ['DP-104', 'Manjunath Gowda (Demo Rider)', '9800112204', 'Bike', 12.9260, 77.5850, 'available', 0, 3, 0, 4.9],
      ['DP-105', 'Deepak Verma (Demo Rider)', '9800112205', 'EV Scooter', 12.9150, 77.6430, 'available', 0, 4, 0, 4.8],
      ['DP-106', 'Rakesh Nair (Demo Rider)', '9800112206', 'Bike', 12.9800, 77.6290, 'available', 0, 3, 0, 4.6],
      ['DP-107', 'Vikas Shetty (Demo Rider)', '9800112207', 'Scooter', 12.9670, 77.6020, 'available', 0, 3, 0, 4.7],
      ['DP-108', 'Anil Reddy (Demo Rider)', '9800112208', 'Bike', 12.9685, 77.7420, 'available', 0, 3, 0, 4.6],
      ['DP-109', 'Salman Khan (Demo Rider)', '9800112209', 'Bicycle', 12.9730, 77.6380, 'available', 0, 2, 0, 4.5],
      ['DP-110', 'Prakash Joshi (Demo Rider)', '9800112210', 'EV Scooter', 12.9390, 77.6210, 'available', 0, 3, 0, 4.9],
    ];

    const insertPartner = db.prepare(`
      INSERT INTO delivery_partners (partner_code, name, mobile, vehicle_type, current_lat, current_lng, availability_status, active_orders_count, max_capacity, completed_deliveries, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of partners) {
      insertPartner.run(...p);
    }
  });

  ensureHubRiders();

  return {
    seeded: true,
    message: `Catalog, settings, and demo delivery partners initialized (0 dummy customers/orders). Test hub manager email=${devHubManager.email} password=${devHubManager.password}`,
  };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isDirectRun) {
  const res = seedDatabase();
  console.log(res.message);
}

import { db, runTransaction } from '../config/db.js';
import { getSettingsMap } from './settingsService.js';
import { emitAdminEvent, emitNotification } from './socketService.js';
import { assignBestPartnerForOrder } from './deliveryAssignmentService.js';

function isWithinPeakWindow(windows) {
  if (!Array.isArray(windows)) return false;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return windows.some((w) => w.start && w.end && hhmm >= w.start && hhmm <= w.end);
}

function isWeekendEvening() {
  const now = new Date();
  const day = now.getDay(); // 0 = Sun, 6 = Sat
  const hour = now.getHours();
  return (day === 0 || day === 6) && hour >= 18 && hour <= 23;
}

export function getPeakLoadSnapshot() {
  const settings = getSettingsMap();

  const recent5MinCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM orders WHERE created_at >= datetime('now', '-5 minutes')`)
    .get().cnt;

  const recent1MinCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM orders WHERE created_at >= datetime('now', '-1 minutes')`)
    .get().cnt;

  const pendingOrders = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE status NOT IN ('Delivered', 'Cancelled', 'Rejected') AND queue_status = 'queued'`
    )
    .get().cnt;

  const processingOrders = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE status NOT IN ('Delivered', 'Cancelled', 'Rejected') AND queue_status IN ('processing', 'assigned')`
    )
    .get().cnt;

  const totalActiveOrders = pendingOrders + processingOrders;

  const partnerStats = db
    .prepare(
      `SELECT
        COUNT(*) AS total_partners,
        SUM(CASE WHEN availability_status != 'offline' AND active_orders_count < max_capacity THEN 1 ELSE 0 END) AS available_partners,
        COALESCE(SUM(max_capacity - active_orders_count), 0) AS free_slots
       FROM delivery_partners
       WHERE availability_status != 'offline'`
    )
    .get();

  const avgDeliveryRow = db
    .prepare(
      `SELECT ROUND(AVG((julianday(updated_at) - julianday(created_at)) * 1440), 1) AS avg_mins
       FROM orders WHERE status = 'Delivered' AND is_simulated = 0`
    )
    .get();

  const avgWaitRow = db
    .prepare(
      `SELECT ROUND(AVG(estimated_delivery_minutes), 1) AS avg_eta
       FROM orders WHERE status NOT IN ('Delivered', 'Cancelled', 'Rejected')`
    )
    .get();

  const threshold5Min = Number(settings.peak_order_threshold_5min || 8);
  const maxCapacity = Math.max(1, Number(settings.max_system_active_orders || 120));
  const systemLoadPercent = Math.min(100, Math.round((totalActiveOrders / maxCapacity) * 100));

  const manualPeak = Boolean(settings.peak_mode_enabled);
  const autoDetectEnabled = Boolean(settings.peak_auto_detect_enabled);
  const windowActive = isWithinPeakWindow(settings.peak_hours_windows);
  const weekendActive = Boolean(settings.weekend_peak_enabled) && isWeekendEvening();
  const trafficSpike = recent5MinCount >= threshold5Min || systemLoadPercent >= 70;

  const isPeakActive = manualPeak || (autoDetectEnabled && (windowActive || weekendActive || trafficSpike));

  const reasons = [];
  if (manualPeak) reasons.push('Manual Admin Override');
  if (autoDetectEnabled && windowActive) reasons.push('Scheduled Peak Hours');
  if (autoDetectEnabled && weekendActive) reasons.push('Weekend Evening Rush');
  if (autoDetectEnabled && trafficSpike) reasons.push('High Incoming Order Rate');

  const baseEta = Number(settings.base_delivery_eta_minutes || 30);
  const peakExtraEta = Number(settings.peak_extra_eta_minutes || 15);
  const queueBuffer = Math.min(20, Math.floor(pendingOrders / 3) * 2);
  const dynamicEtaMinutes = baseEta + (isPeakActive ? peakExtraEta : 0) + queueBuffer;

  const simulatedActive = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE is_simulated = 1 AND status NOT IN ('Delivered', 'Cancelled', 'Rejected')`
    )
    .get().cnt;

  return {
    peakModeActive: isPeakActive,
    manualOverride: manualPeak,
    autoDetectEnabled,
    peakReasons: reasons,
    peakSurcharge: isPeakActive ? Number(settings.peak_time_surcharge || 0) : 0,
    configuredSurcharge: Number(settings.peak_time_surcharge || 0),
    incomingRatePerMin: recent1MinCount,
    ordersLast5Min: recent5MinCount,
    threshold5Min,
    pendingOrders,
    processingOrders,
    totalActiveOrders,
    simulatedActiveOrders: simulatedActive,
    maxSystemActiveOrders: maxCapacity,
    systemLoadPercent,
    availableDeliveryPartners: Number(partnerStats?.available_partners || 0),
    freeDeliverySlots: Number(partnerStats?.free_slots || 0),
    averageWaitingTimeMinutes: Number(avgWaitRow?.avg_eta || dynamicEtaMinutes),
    averageDeliveryTimeMinutes: Number(avgDeliveryRow?.avg_mins || 31),
    dynamicEtaMinutes,
    peakWindows: settings.peak_hours_windows || [],
  };
}

/**
 * Assigns next FCFS queue position and processes queued orders when capacity allows.
 */
export function getNextQueuePosition() {
  const row = db
    .prepare(`SELECT COALESCE(MAX(queue_position), 0) AS max_pos FROM orders WHERE queue_status = 'queued'`)
    .get();
  return Number(row?.max_pos || 0) + 1;
}

export function processPendingQueue() {
  const queuedOrders = db
    .prepare(
      `SELECT id, user_id, order_number, status, is_simulated
       FROM orders
       WHERE queue_status = 'queued'
         AND status NOT IN ('Delivered', 'Cancelled', 'Rejected')
       ORDER BY queue_position ASC, id ASC
       LIMIT 30`
    )
    .all();

  let assignedCount = 0;
  for (const ord of queuedOrders) {
    const keepOrderStatus = !ord.is_simulated && ['Order Placed', 'Order Confirmed', 'Preparing Food'].includes(ord.status);
    const assignment = assignBestPartnerForOrder(ord.id, {
      mode: 'auto',
      notifyCustomer: !ord.is_simulated && !keepOrderStatus,
      keepOrderStatus,
    });
    if (assignment) {
      assignedCount++;
    }
  }

  if (assignedCount > 0) {
    emitAdminEvent('admin:peak_metrics', getPeakLoadSnapshot());
  }
  return assignedCount;
}

/**
 * Generates 10, 50, or 100 simulated orders to demonstrate peak-time load handling,
 * FCFS queueing, automatic delivery assignment, and capacity limits.
 */
export function simulatePeakTraffic({ count = 10, adminUser }) {
  const allowedCounts = [10, 50, 100];
  const batchSize = allowedCounts.includes(Number(count)) ? Number(count) : 10;

  const restaurants = db.prepare('SELECT * FROM restaurants WHERE is_open = 1').all();
  const customers = db.prepare(`SELECT id, full_name FROM users WHERE role = 'customer'`).all();
  const simUsers = customers.length
    ? customers
    : adminUser
    ? [{ id: adminUser.id, full_name: 'Simulation Runner' }]
    : db.prepare('SELECT id, full_name FROM users LIMIT 1').all();
  const itemsByRest = {};
  for (const r of restaurants) {
    itemsByRest[r.id] = db.prepare('SELECT * FROM food_items WHERE restaurant_id = ?').all(r.id);
  }

  if (!restaurants.length || !simUsers.length) {
    const err = new Error('At least one open restaurant and user account must exist before simulating traffic.');
    err.statusCode = 400;
    throw err;
  }

  const peakSnapshotBefore = getPeakLoadSnapshot();
  const createdOrderIds = [];
  let assignedNow = 0;
  let queuedDueToCapacity = 0;

  const timestampTag = Date.now().toString().slice(-6);

  runTransaction(() => {
    let nextQueuePos = getNextQueuePosition();

    for (let i = 0; i < batchSize; i++) {
      const rest = restaurants[i % restaurants.length];
      const menu = itemsByRest[rest.id];
      if (!menu || !menu.length) continue;

      const item = menu[i % menu.length];
      const cust = simUsers[i % simUsers.length];
      const qty = (i % 3) + 1;
      const subtotal = Math.round(item.price * qty * 100) / 100;
      const deliveryCharge = subtotal >= 499 ? 0 : 30;
      const peakCharge = peakSnapshotBefore.configuredSurcharge || 25;
      const taxAmount = Math.round(subtotal * 0.05 * 100) / 100;
      const totalAmount = Math.round((subtotal + deliveryCharge + peakCharge + taxAmount) * 100) / 100;

      // Slight coordinate jitter around restaurant within 4km
      const dLat = ((i % 7) - 3) * 0.008;
      const dLng = (((i * 3) % 7) - 3) * 0.008;
      const destLat = Math.round((rest.latitude + dLat) * 10000) / 10000;
      const destLng = Math.round((rest.longitude + dLng) * 10000) / 10000;

      const orderNumber = `SIM-${timestampTag}-${String(i + 1).padStart(3, '0')}`;
      const idempotencyKey = `sim-${timestampTag}-${i}-${Math.random().toString(36).slice(2, 8)}`;

      const info = db
        .prepare(
          `INSERT INTO orders (
            order_number, user_id, restaurant_id, delivery_address_snapshot, delivery_lat, delivery_lng,
            status, queue_status, queue_position, subtotal, delivery_charge, peak_charge, tax_amount,
            discount_amount, total_amount, locked_pricing_snapshot, special_instructions,
            estimated_delivery_minutes, estimated_delivery_at, payment_method, payment_status,
            is_simulated, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, 'Order Confirmed', 'queued', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, datetime('now', '+' || ? || ' minutes'), 'online', 'paid', 1, ?)`
        )
        .run(
          orderNumber,
          cust.id,
          rest.id,
          JSON.stringify({
            label: 'Simulated Zone',
            address_line: `Simulated Sector ${i + 1}, Near ${rest.address}`,
            city: 'Bengaluru',
            pincode: '560038',
          }),
          destLat,
          destLng,
          nextQueuePos++,
          subtotal,
          deliveryCharge,
          peakCharge,
          taxAmount,
          totalAmount,
          JSON.stringify({ subtotal, delivery_charge: deliveryCharge, peak_charge: peakCharge, tax_amount: taxAmount, total_amount: totalAmount }),
          'Simulated peak-time stress test order',
          peakSnapshotBefore.dynamicEtaMinutes + 10,
          peakSnapshotBefore.dynamicEtaMinutes + 10,
          idempotencyKey
        );

      const orderId = info.lastInsertRowid;
      createdOrderIds.push(orderId);

      db.prepare(
        `INSERT INTO order_items (order_id, food_item_id, item_name, unit_price, quantity, total_price)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(orderId, item.id, item.name, item.price, qty, subtotal);

      db.prepare(
        `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
         VALUES (?, 'Order Confirmed', 'Simulated peak-load order entered FCFS queue', 1)`
      ).run(orderId);

      db.prepare(`UPDATE restaurants SET active_order_count = active_order_count + 1 WHERE id = ?`).run(rest.id);
    }
  });

  // Attempt FCFS automatic delivery assignment for the newly queued simulated orders
  for (const orderId of createdOrderIds) {
    const res = assignBestPartnerForOrder(orderId, { mode: 'auto', notifyCustomer: false });
    if (res) {
      assignedNow++;
    } else {
      queuedDueToCapacity++;
    }
  }

  db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_email, action, target_type, target_id, details)
     VALUES (?, ?, 'SIMULATE_PEAK_TRAFFIC', 'peak_load', ?, ?)`
  ).run(
    adminUser?.id || null,
    adminUser?.email || 'admin',
    String(batchSize),
    `Generated ${createdOrderIds.length} simulated orders: ${assignedNow} assigned immediately, ${queuedDueToCapacity} queued in FCFS awaiting partner capacity.`
  );

  const snapshotAfter = getPeakLoadSnapshot();
  emitAdminEvent('admin:peak_metrics', snapshotAfter);

  return {
    simulatedCount: createdOrderIds.length,
    assignedImmediately: assignedNow,
    queuedInFcfs: queuedDueToCapacity,
    peakMetrics: snapshotAfter,
  };
}

export function clearSimulatedTraffic(adminUser) {
  runTransaction(() => {
    // Decrement partner active counts for simulated orders
    const activeSimAssignments = db
      .prepare(
        `SELECT da.partner_id, COUNT(*) AS cnt
         FROM delivery_assignments da
         JOIN orders o ON o.id = da.order_id
         WHERE o.is_simulated = 1 AND da.status IN ('assigned', 'picked_up')
         GROUP BY da.partner_id`
      )
      .all();

    for (const row of activeSimAssignments) {
      db.prepare(
        `UPDATE delivery_partners
         SET active_orders_count = MAX(0, active_orders_count - ?),
             availability_status = CASE WHEN availability_status = 'busy' AND (active_orders_count - ?) < max_capacity THEN 'available' ELSE availability_status END
         WHERE id = ?`
      ).run(row.cnt, row.cnt, row.partner_id);
    }

    // Recalculate restaurant active counts cleanly
    db.prepare(`DELETE FROM orders WHERE is_simulated = 1`).run();
    db.exec(`
      UPDATE restaurants
      SET active_order_count = (
        SELECT COUNT(*) FROM orders
        WHERE orders.restaurant_id = restaurants.id
          AND orders.status NOT IN ('Delivered', 'Cancelled', 'Rejected')
      )
    `);
  });

  if (adminUser) {
    db.prepare(
      `INSERT INTO audit_logs (actor_id, actor_email, action, target_type, target_id, details)
       VALUES (?, ?, 'CLEAR_SIMULATED_TRAFFIC', 'peak_load', 'all', 'Cleared all simulated peak-time orders and restored capacities')`
    ).run(adminUser.id, adminUser.email);
  }

  // Re-run queue for real customer orders
  processPendingQueue();
  const snapshot = getPeakLoadSnapshot();
  emitAdminEvent('admin:peak_metrics', snapshot);
  return snapshot;
}

export function notifyCustomerAboutPeakDelay(orderId, userId, etaMinutes) {
  const info = db
    .prepare(
      `INSERT INTO notifications (user_id, title, message, type, order_id)
       VALUES (?, 'High Demand Delay Notice', ?, 'warning', ?)`
    )
    .run(
      userId,
      `We are experiencing peak-hour demand right now. Your order is in our priority FCFS queue with an updated ETA of ~${etaMinutes} minutes.`,
      orderId
    );
  const notif = db.prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid);
  emitNotification(userId, notif);
}

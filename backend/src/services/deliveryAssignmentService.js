import { db, runTransaction } from '../config/db.js';
import { haversineDistanceKm } from '../middleware/validate.js';
import { emitAdminEvent, emitNotification, emitOrderUpdate, emitTrackingLocation } from './socketService.js';

/**
 * Scores and selects the optimal delivery partner based on:
 *  1. Availability != 'offline'
 *  2. active_orders_count < max_capacity
 *  3. Distance from restaurant
 *  4. Lower active workload ratio
 *  5. Higher partner rating as tie-breaker
 */
export function findBestAvailablePartner(restaurantLat, restaurantLng, excludePartnerId = null) {
  const candidates = db
    .prepare(
      `SELECT * FROM delivery_partners
       WHERE availability_status != 'offline'
         AND active_orders_count < max_capacity
         AND (? IS NULL OR id != ?)`
    )
    .all(excludePartnerId, excludePartnerId);

  if (!candidates.length) return null;

  let best = null;
  let bestScore = Infinity;

  for (const partner of candidates) {
    const distanceKm = haversineDistanceKm(
      restaurantLat,
      restaurantLng,
      partner.current_lat,
      partner.current_lng
    );
    const loadRatio = partner.active_orders_count / Math.max(1, partner.max_capacity);
    // Lower score is better: distance dominates, balanced with workload and rating bonus
    const score = distanceKm * 0.65 + loadRatio * 5.0 * 0.35 - (partner.rating - 4.0) * 0.25;

    if (score < bestScore) {
      bestScore = score;
      best = {
        ...partner,
        distanceKm,
        score: Math.round(score * 1000) / 1000,
      };
    }
  }

  return best;
}

export function assignBestPartnerForOrder(
  orderId,
  { mode = 'auto', forcedPartnerId = null, notifyCustomer = true, adminUser = null, keepOrderStatus = false } = {}
) {
  const order = db
    .prepare(
      `SELECT o.*, COALESCE(h.latitude, r.latitude) AS rest_lat,
          COALESCE(h.longitude, r.longitude) AS rest_lng, r.name AS restaurant_name
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN multi_restaurant_orders mo ON mo.order_id = o.id
       LEFT JOIN central_hubs h ON h.id = mo.hub_id
       WHERE o.id = ?`
    )
    .get(orderId);

  if (!order) return null;
  if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) return null;

  let chosenPartner = null;

  if (forcedPartnerId) {
    const p = db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(forcedPartnerId);
    if (!p) {
      const err = new Error('Selected delivery partner not found.');
      err.statusCode = 404;
      throw err;
    }
    if (p.availability_status === 'offline') {
      const err = new Error(`Delivery partner ${p.name} is currently offline.`);
      err.statusCode = 400;
      throw err;
    }
    if (p.active_orders_count >= p.max_capacity) {
      const err = new Error(
        `Delivery partner ${p.name} has reached maximum delivery capacity (${p.active_orders_count}/${p.max_capacity}).`
      );
      err.statusCode = 400;
      throw err;
    }
    chosenPartner = {
      ...p,
      distanceKm: haversineDistanceKm(order.rest_lat, order.rest_lng, p.current_lat, p.current_lng),
      score: 0,
    };
  } else {
    chosenPartner = findBestAvailablePartner(order.rest_lat, order.rest_lng);
  }

  if (!chosenPartner) {
    // Keep order in FCFS pending assignment queue
    db.prepare(`UPDATE orders SET queue_status = 'queued', updated_at = datetime('now') WHERE id = ?`).run(orderId);
    return null;
  }

  const result = runTransaction(() => {
    // Re-check capacity atomically inside transaction
    const freshPartner = db.prepare('SELECT * FROM delivery_partners WHERE id = ?').get(chosenPartner.id);
    if (!freshPartner || freshPartner.availability_status === 'offline' || freshPartner.active_orders_count >= freshPartner.max_capacity) {
      return null;
    }

    // Mark any prior active assignment as reassigned
    const existingActive = db
      .prepare(`SELECT id, partner_id FROM delivery_assignments WHERE order_id = ? AND status IN ('assigned', 'picked_up')`)
      .all(orderId);

    for (const prev of existingActive) {
      db.prepare(`UPDATE delivery_assignments SET status = 'reassigned', completed_at = datetime('now') WHERE id = ?`).run(prev.id);
      db.prepare(
        `UPDATE delivery_partners
         SET active_orders_count = MAX(0, active_orders_count - 1),
             availability_status = CASE WHEN availability_status = 'busy' AND (active_orders_count - 1) < max_capacity THEN 'available' ELSE availability_status END
         WHERE id = ?`
      ).run(prev.partner_id);
    }

    const newActiveCount = freshPartner.active_orders_count + 1;
    const nextAvail = newActiveCount >= freshPartner.max_capacity ? 'busy' : 'available';

    db.prepare(
      `UPDATE delivery_partners
       SET active_orders_count = ?, availability_status = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(newActiveCount, nextAvail, freshPartner.id);

    db.prepare(
      `INSERT INTO delivery_assignments (order_id, partner_id, assignment_mode, assignment_score, distance_km, status, notes)
       VALUES (?, ?, ?, ?, ?, 'assigned', ?)`
    ).run(
      orderId,
      freshPartner.id,
      existingActive.length ? 'reassigned' : mode,
      chosenPartner.score || 0,
      chosenPartner.distanceKm || 0,
      adminUser ? `Assigned by ${adminUser.full_name}` : 'Auto-assigned by distance & workload engine'
    );

    // Advance status if earlier than Delivery Partner Assigned, unless keepOrderStatus is set on initial placement
    const preDispatchStatuses = ['Order Placed', 'Order Confirmed', 'Preparing Food', 'Ready for Pickup'];
    const nextOrderStatus =
      !keepOrderStatus && preDispatchStatuses.includes(order.status)
        ? 'Delivery Partner Assigned'
        : order.status;

    db.prepare(
      `UPDATE orders
       SET status = ?, queue_status = 'assigned', queue_position = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextOrderStatus, orderId);

    db.prepare(
      `INSERT INTO order_tracking (order_id, status, description, partner_lat, partner_lng, is_simulated_gps)
       VALUES (?, ?, ?, ?, ?, 1)`
    ).run(
      orderId,
      nextOrderStatus,
      keepOrderStatus
        ? 'Order queued for delivery partner allocation (partner details hidden until dispatch stage)'
        : `${freshPartner.name} (${freshPartner.vehicle_type}, ${chosenPartner.distanceKm} km away) assigned to order`,
      keepOrderStatus ? null : freshPartner.current_lat,
      keepOrderStatus ? null : freshPartner.current_lng
    );

    return {
      orderId,
      orderNumber: order.order_number,
      nextOrderStatus,
      partner: freshPartner,
      distanceKm: chosenPartner.distanceKm,
    };
  });

  if (!result) return null;

  if (!keepOrderStatus) {
    emitOrderUpdate(orderId, order.user_id, {
      orderId,
      orderNumber: order.order_number,
      status: result.nextOrderStatus,
      partner: {
        id: result.partner.id,
        name: result.partner.name,
        mobile: result.partner.mobile,
        vehicle_type: result.partner.vehicle_type,
        rating: result.partner.rating,
        current_lat: result.partner.current_lat,
        current_lng: result.partner.current_lng,
      },
    });

    if (notifyCustomer && !order.is_simulated) {
      const notifInfo = db
        .prepare(
          `INSERT INTO notifications (user_id, title, message, type, order_id)
           VALUES (?, 'Delivery Partner Assigned', ?, 'order', ?)`
        )
        .run(
          order.user_id,
          `${result.partner.name} (${result.partner.vehicle_type}) has been assigned to your order #${order.order_number}.`,
          orderId
        );
      const notif = db.prepare('SELECT * FROM notifications WHERE id = ?').get(notifInfo.lastInsertRowid);
      emitNotification(order.user_id, notif);
    }
  }

  emitAdminEvent('admin:partners_updated', { partnerId: result.partner.id });
  return result;
}

/**
 * Automatically reassigns active orders when a delivery partner goes offline/unavailable.
 */
export function reassignOrdersForUnavailablePartner(partnerId, adminUser = null) {
  const activeAssignments = db
    .prepare(
      `SELECT da.id, da.order_id, o.order_number, o.user_id, o.is_simulated
       FROM delivery_assignments da
       JOIN orders o ON o.id = da.order_id
       WHERE da.partner_id = ?
         AND da.status IN ('assigned', 'picked_up')
         AND o.status NOT IN ('Delivered', 'Cancelled', 'Rejected')`
    )
    .all(partnerId);

  const results = [];
  for (const row of activeAssignments) {
    // Exclude the unavailable partner
    const order = db
      .prepare(
        `SELECT o.*, r.latitude AS rest_lat, r.longitude AS rest_lng
         FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ?`
      )
      .get(row.order_id);

    const replacement = findBestAvailablePartner(order.rest_lat, order.rest_lng, partnerId);

    runTransaction(() => {
      db.prepare(`UPDATE delivery_assignments SET status = 'reassigned', completed_at = datetime('now'), notes = 'Original partner became unavailable' WHERE id = ?`).run(row.id);
      db.prepare(`UPDATE delivery_partners SET active_orders_count = MAX(0, active_orders_count - 1) WHERE id = ?`).run(partnerId);

      if (!replacement) {
        db.prepare(`UPDATE orders SET queue_status = 'queued', updated_at = datetime('now') WHERE id = ?`).run(row.order_id);
        db.prepare(
          `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
           VALUES (?, ?, 'Previous delivery partner became unavailable; re-queued for priority reassignment', 1)`
        ).run(row.order_id, order.status);
      }
    });

    if (replacement) {
      const prePartnerRevealStatuses = ['Order Placed', 'Order Confirmed', 'Preparing Food', 'Ready for Pickup'];
      const assigned = assignBestPartnerForOrder(row.order_id, {
        mode: 'reassigned',
        forcedPartnerId: replacement.id,
        notifyCustomer: !row.is_simulated,
        adminUser,
        keepOrderStatus: prePartnerRevealStatuses.includes(order.status),
      });
      results.push({ orderId: row.order_id, reassignedTo: assigned?.partner?.name || null });
    } else {
      results.push({ orderId: row.order_id, reassignedTo: null, queued: true });
    }
  }

  return results;
}

/**
 * Releases a delivery partner slot when an order is delivered, cancelled, or rejected.
 */
export function releasePartnerForOrder(orderId, { markDelivered = false } = {}) {
  const active = db
    .prepare(`SELECT * FROM delivery_assignments WHERE order_id = ? AND status IN ('assigned', 'picked_up')`)
    .all(orderId);

  if (!active.length) return;

  runTransaction(() => {
    for (const assignment of active) {
      db.prepare(
        `UPDATE delivery_assignments
         SET status = ?, completed_at = datetime('now')
         WHERE id = ?`
      ).run(markDelivered ? 'delivered' : 'cancelled', assignment.id);

      db.prepare(
        `UPDATE delivery_partners
         SET active_orders_count = MAX(0, active_orders_count - 1),
             completed_deliveries = completed_deliveries + ?,
             availability_status = CASE
               WHEN availability_status = 'offline' THEN 'offline'
               WHEN (active_orders_count - 1) < max_capacity THEN 'available'
               ELSE availability_status
             END,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(markDelivered ? 1 : 0, assignment.partner_id);
    }
  });
}

/**
 * Simulated GPS progression for active orders in 'Delivery Partner Assigned', 'Picked Up', or 'Out for Delivery'.
 * Smoothly moves the partner marker toward the restaurant (before pickup) or customer (after pickup).
 */
export function stepSimulatedGpsForOrder(orderId) {
  const order = db
    .prepare(
            `SELECT o.id, o.user_id, o.status, o.delivery_lat, o.delivery_lng,
              COALESCE(h.latitude, r.latitude) AS rest_lat,
              COALESCE(h.longitude, r.longitude) AS rest_lng,
              da.partner_id, dp.name AS partner_name, dp.current_lat, dp.current_lng
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
             LEFT JOIN multi_restaurant_orders mo ON mo.order_id = o.id
             LEFT JOIN central_hubs h ON h.id = mo.hub_id
       JOIN delivery_assignments da ON da.order_id = o.id AND da.status IN ('assigned', 'picked_up')
       JOIN delivery_partners dp ON dp.id = da.partner_id
       WHERE o.id = ?
         AND o.status IN ('Delivery Partner Assigned', 'Picked Up', 'Out for Delivery')`
    )
    .get(orderId);

  if (!order) return null;

  const targetLat = order.status === 'Delivery Partner Assigned' ? order.rest_lat : order.delivery_lat;
  const targetLng = order.status === 'Delivery Partner Assigned' ? order.rest_lng : order.delivery_lng;

  // Move 28% closer to target per simulation step
  const nextLat = Math.round((order.current_lat + (targetLat - order.current_lat) * 0.28) * 100000) / 100000;
  const nextLng = Math.round((order.current_lng + (targetLng - order.current_lng) * 0.28) * 100000) / 100000;

  db.prepare(`UPDATE delivery_partners SET current_lat = ?, current_lng = ?, updated_at = datetime('now') WHERE id = ?`).run(
    nextLat,
    nextLng,
    order.partner_id
  );

  const payload = {
    orderId: order.id,
    partnerId: order.partner_id,
    partnerName: order.partner_name,
    lat: nextLat,
    lng: nextLng,
    isSimulatedGps: true,
    timestamp: new Date().toISOString(),
  };

  emitTrackingLocation(order.id, order.user_id, payload);
  return payload;
}

export function stepAllActiveSimulatedGps() {
  const activeOrders = db
    .prepare(
      `SELECT o.id FROM orders o
       JOIN delivery_assignments da ON da.order_id = o.id AND da.status IN ('assigned', 'picked_up')
       WHERE o.status IN ('Delivery Partner Assigned', 'Picked Up', 'Out for Delivery')
         AND o.is_simulated = 0`
    )
    .all();

  const moved = [];
  for (const row of activeOrders) {
    const res = stepSimulatedGpsForOrder(row.id);
    if (res) moved.push(res);
  }
  return moved;
}

import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { db, runTransaction } from '../config/db.js';
import { authenticate, requireHubManager, requireHubScope, requireRole } from '../middleware/auth.js';
import { sanitizeText } from '../middleware/validate.js';
import { assignBestPartnerForOrder, releasePartnerForOrder } from '../services/deliveryAssignmentService.js';
import { emitHubLegArrived, emitHubMessage, emitOrderUpdate, emitNotification } from '../services/socketService.js';
import { addHubStream, publishHubStream } from '../services/hubStreamService.js';

const router = express.Router();

router.use(authenticate, requireRole('hub_manager'), requireHubManager, requireHubScope);

router.get('/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ hubId: req.hub.id, hubCode: req.hub.code })}\n\n`);
  addHubStream(req.hub.id, res);
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 25000);
  res.on('close', () => clearInterval(heartbeat));
});

function logHubAudit(req, action, entityType, entityId, reason, before = null, after = null) {
  db.prepare(
    `INSERT INTO audit_logs
     (hub_id, actor_id, actor_email, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    req.hub.id,
    req.user.id,
    req.user.email,
    action,
    entityType,
    String(entityId),
    JSON.stringify({ reason, before, after })
  );
}

router.post('/batches/release', async (req, res) => {
  const orderIds = Array.isArray(req.body.orderIds)
    ? [...new Set(req.body.orderIds.map(Number).filter(Number.isInteger))]
    : [];
  if (!orderIds.length) return res.status(400).json({ error: 'At least one orderId is required.' });
  const riderId = req.body.riderId == null ? null : Number(req.body.riderId);
  if (riderId != null) {
    const rider = db
      .prepare('SELECT 1 FROM hub_riders WHERE hub_id = ? AND partner_id = ? AND is_active = 1')
      .get(req.hub.id, riderId);
    if (!rider) return res.status(403).json({ error: 'Rider is not assigned to this hub.' });
  }
  for (const orderId of orderIds) {
    const order = db
      .prepare(
        `SELECT o.id FROM orders o JOIN multi_restaurant_orders mo ON mo.order_id = o.id
         WHERE o.id = ? AND mo.hub_id = ?`
      )
      .get(orderId, req.hub.id);
    if (!order) return res.status(403).json({ error: `Order ${orderId} is outside this hub.` });
  }

  const reason = sanitizeText(req.body.reason || 'Hub batch released', 400);
  const batchId = runTransaction(() => {
    const inserted = db
      .prepare('INSERT INTO hub_batches (hub_id, rider_id, released_by) VALUES (?, ?, ?)')
      .run(req.hub.id, riderId, req.user.id);
    const id = Number(inserted.lastInsertRowid);
    for (const orderId of orderIds) {
      db.prepare(
        `INSERT INTO hub_batch_orders (batch_id, order_id, hub_id)
         VALUES (?, ?, ?) ON CONFLICT(batch_id, order_id) DO UPDATE SET hub_id = excluded.hub_id`
      ).run(id, orderId, req.hub.id);
    }
    return id;
  });

  const devDeliveryOtps = {};
  for (const orderId of orderIds) {
    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 10);
    db.prepare(
      `INSERT INTO delivery_otps (hub_id, order_id, otp_hash, expires_at)
       VALUES (?, ?, ?, datetime('now', '+30 minutes'))
       ON CONFLICT(order_id) DO UPDATE SET hub_id = excluded.hub_id,
         otp_hash = excluded.otp_hash, expires_at = excluded.expires_at, verified_at = NULL`
    ).run(req.hub.id, orderId, otpHash);
    if (process.env.NODE_ENV !== 'production') devDeliveryOtps[orderId] = otp;
  }
  logHubAudit(req, 'BATCH_RELEASE', 'batch', batchId, reason, null, { orderIds, riderId });
  publishHubStream(req.hub.id, 'batch_released', { batchId, orderIds, riderId });
  res.status(201).json({
    batchId,
    orderIds,
    riderId,
    ...(process.env.NODE_ENV !== 'production' ? { devDeliveryOtps } : {}),
  });
});

router.post('/orders/:orderId/verify-delivery-otp', async (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;
  const otp = String(req.body.otp || '').trim();
  if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: 'A valid 6-digit delivery OTP is required.' });
  const record = db.prepare('SELECT * FROM delivery_otps WHERE hub_id = ? AND order_id = ?').get(req.hub.id, orderId);
  if (!record) return res.status(404).json({ error: 'No delivery OTP is active for this order.' });
  if (record.verified_at) return res.status(409).json({ error: 'Delivery OTP was already verified.' });
  if (new Date(record.expires_at + 'Z').getTime() < Date.now()) return res.status(400).json({ error: 'Delivery OTP has expired.' });
  if (!(await bcrypt.compare(otp, record.otp_hash))) return res.status(400).json({ error: 'Invalid delivery OTP.' });
  db.prepare("UPDATE delivery_otps SET verified_at = datetime('now') WHERE id = ?").run(record.id);
  logHubAudit(req, 'DELIVERY_OTP_VERIFIED', 'order', orderId, sanitizeText(req.body.reason || 'Delivery OTP verified', 400), null, { verifiedAt: new Date().toISOString() });
  publishHubStream(req.hub.id, 'delivery_verified', { orderId });
  res.json({ message: 'Delivery OTP verified.', orderId });
});

function findHubOrder(req, res, orderId) {
  const order = db
    .prepare(
      `SELECT o.*, mo.hub_id, mo.consolidation_status, mo.centroid_lat, mo.centroid_lng
       FROM orders o JOIN multi_restaurant_orders mo ON mo.order_id = o.id
       WHERE o.id = ? AND mo.hub_id = ?`
    )
    .get(orderId, req.hub.id);
  if (order) return order;

  const exists = db.prepare('SELECT 1 FROM orders WHERE id = ?').get(orderId);
  res.status(exists ? 403 : 404).json({
    error: exists ? 'Access denied. This order is assigned to another Central Hub.' : 'Order not found.',
  });
  return null;
}

function getOrderLegs(orderId, hubId) {
  return db
    .prepare(
      `SELECT so.id AS leg_id, so.order_number AS suborder_number, so.status AS suborder_status,
              so.restaurant_id, r.name AS restaurant_name, r.latitude AS restaurant_lat,
              r.longitude AS restaurant_lng, arrival.id AS arrival_id, arrival.arrived_at
       FROM order_suborders so
       JOIN restaurants r ON r.id = so.restaurant_id
       LEFT JOIN order_leg_arrivals arrival
         ON arrival.order_id = so.parent_order_id
        AND arrival.suborder_id = so.id
        AND arrival.hub_id = so.hub_id
        AND arrival.leg_type = 'restaurant_to_hub'
       WHERE so.parent_order_id = ? AND so.hub_id = ?
       ORDER BY so.id ASC`
    )
    .all(orderId, hubId)
    .map((leg) => ({
      ...leg,
      arrivalStatus: leg.arrival_id ? 'Arrived at Hub' : 'In Transit to Hub',
    }));
}

function notifyOrderCustomer(order, title, message) {
  const result = db
    .prepare(
      `INSERT INTO notifications (user_id, title, message, type, order_id)
       VALUES (?, ?, ?, 'order', ?)`
    )
    .run(order.user_id, title, message, order.id);
  emitNotification(order.user_id, db.prepare('SELECT * FROM notifications WHERE id = ?').get(result.lastInsertRowid));
}

router.get('/orders', (req, res) => {
  const orders = db
    .prepare(
      `SELECT o.id, o.user_id, o.order_number, o.status, o.total_amount, o.created_at,
              mo.consolidation_status, h.id AS hub_id, h.name AS hub_name,
              u.full_name AS customer_name
       FROM multi_restaurant_orders mo
       JOIN orders o ON o.id = mo.order_id
       JOIN central_hubs h ON h.id = mo.hub_id
       JOIN users u ON u.id = o.user_id
       WHERE mo.hub_id = ?
       ORDER BY o.created_at DESC, o.id DESC`
    )
    .all(req.hub.id);
  res.json({
    hub: req.hub,
    orders: orders.map((order) => ({ ...order, legs: getOrderLegs(order.id, req.hub.id) })),
  });
});

router.get('/orders/:orderId', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;
  const hub = db.prepare('SELECT id, name, latitude, longitude FROM central_hubs WHERE id = ?').get(req.hub.id);

  res.json({ hub, order, legs: getOrderLegs(orderId, req.hub.id) });
});

router.post('/orders/:orderId/legs/:legId/arrive', (req, res) => {
  const orderId = Number(req.params.orderId);
  const legId = Number(req.params.legId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;
  if (!Number.isInteger(legId) || legId < 1) {
    return res.status(400).json({ error: 'A valid restaurant leg ID is required.' });
  }

  const leg = db
    .prepare(
      `SELECT so.id, so.restaurant_id, so.order_number, r.name AS restaurant_name
       FROM order_suborders so JOIN restaurants r ON r.id = so.restaurant_id
       WHERE so.id = ? AND so.parent_order_id = ? AND so.hub_id = ?`
    )
    .get(legId, orderId, req.hub.id);
  if (!leg) {
    const exists = db
      .prepare('SELECT 1 FROM order_suborders WHERE id = ? AND parent_order_id = ?')
      .get(legId, orderId);
    return res.status(exists ? 403 : 404).json({
      error: exists ? 'Access denied. This restaurant leg is assigned to another Central Hub.' : 'Order leg not found.',
    });
  }

  const idempotencyKey = sanitizeText(req.body.idempotencyKey, 120);
  const existingArrival = db
    .prepare(
      `SELECT * FROM order_leg_arrivals
       WHERE order_id = ? AND suborder_id = ? AND hub_id = ? AND leg_type = 'restaurant_to_hub'`
    )
    .get(orderId, leg.id, req.hub.id);
  if (existingArrival) {
    if (idempotencyKey && existingArrival.idempotency_key !== idempotencyKey) {
      return res.status(409).json({ error: 'idempotencyKey conflicts with the existing leg arrival.' });
    }
    const payload = {
      hubId: req.hub.id,
      orderId,
      orderNumber: order.order_number,
      legId: leg.id,
      suborderNumber: leg.order_number,
      restaurantId: leg.restaurant_id,
      restaurantName: leg.restaurant_name,
      arrivedAt: existingArrival.arrived_at,
    };
    return res.status(200).json({ arrival: existingArrival, idempotentReplay: true, payload });
  }
  if (!idempotencyKey) return res.status(400).json({ error: 'idempotencyKey is required for the first arrival.' });

  const result = runTransaction(() => {
    const keyedArrival = db
      .prepare('SELECT * FROM order_leg_arrivals WHERE idempotency_key = ?')
      .get(idempotencyKey);
    if (keyedArrival) {
      const matchesRequest =
        keyedArrival.order_id === orderId &&
        keyedArrival.suborder_id === leg.id &&
        keyedArrival.hub_id === req.hub.id &&
        keyedArrival.leg_type === 'restaurant_to_hub';
      return { arrival: keyedArrival, created: false, keyConflict: !matchesRequest };
    }

    db.prepare(
      `INSERT INTO order_leg_arrivals (order_id, suborder_id, hub_id, leg_type, idempotency_key)
       VALUES (?, ?, ?, 'restaurant_to_hub', ?)`
    ).run(orderId, leg.id, req.hub.id, idempotencyKey);
    db.prepare("UPDATE order_suborders SET status = 'At Hub' WHERE id = ?").run(leg.id);
    const arrival = db.prepare('SELECT * FROM order_leg_arrivals WHERE idempotency_key = ?').get(idempotencyKey);
    return { arrival, created: true, keyConflict: false };
  });

  if (result.keyConflict) {
    return res.status(409).json({ error: 'idempotencyKey has already been used for a different leg arrival.' });
  }

  const payload = {
    hubId: req.hub.id,
    orderId,
    orderNumber: order.order_number,
    legId: leg.id,
    suborderNumber: leg.order_number,
    restaurantId: leg.restaurant_id,
    restaurantName: leg.restaurant_name,
    arrivedAt: result.arrival.arrived_at,
  };
  if (result.created) {
    emitHubLegArrived(req.hub.id, order.user_id, payload);
    publishHubStream(req.hub.id, 'hub:leg_arrived', payload);
  }
  res.status(result.created ? 201 : 200).json({
    arrival: result.arrival,
    idempotentReplay: !result.created,
  });
});

router.post('/orders/:orderId/assign-rider', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;

  const riderId = Number(req.body.riderId ?? req.body.partnerId);
  if (!Number.isInteger(riderId) || riderId < 1) {
    return res.status(400).json({ error: 'A valid riderId is required.' });
  }
  const rider = db
    .prepare('SELECT dp.id, dp.name, dp.availability_status FROM delivery_partners dp WHERE dp.id = ?')
    .get(riderId);
  if (!rider) {
    return res.status(404).json({ error: `Rider ${riderId} was not found.` });
  }

  if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) {
    return res.status(409).json({ error: `Order #${order.order_number} is terminal (${order.status}) and cannot be assigned.` });
  }

  let assignment;
  try {
    assignment = assignBestPartnerForOrder(orderId, {
      mode: 'manual',
      forcedPartnerId: rider.id,
      notifyCustomer: true,
      adminUser: req.user,
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    throw err;
  }
  if (!assignment) {
    return res.status(409).json({ error: 'Rider assignment transaction could not be completed. Please verify the rider is available and retry.' });
  }
  logHubAudit(
    req,
    'RIDER_REASSIGNMENT',
    'order',
    orderId,
    sanitizeText(req.body.reason || 'Hub manager rider assignment/reassignment', 400),
    null,
    { riderId: rider.id, riderName: rider.name }
  );
  res.json({ message: 'Rider assigned to order.', assignment });
});

router.post('/orders/:orderId/sla-escalate', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;
  const reason = sanitizeText(req.body.reason, 400);
  if (!reason) return res.status(400).json({ error: 'Override reason is required.' });
  logHubAudit(req, 'SLA_ESCALATION', 'order', orderId, reason, null, {
    severity: sanitizeText(req.body.severity || 'high', 20),
    targetMinutes: Number(req.body.targetMinutes) || null,
  });
  res.status(201).json({ message: 'SLA escalation recorded.' });
});

router.post('/orders/:orderId/reset-otp', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;
  const reason = sanitizeText(req.body.reason, 400);
  if (!reason) return res.status(400).json({ error: 'Override reason is required.' });
  logHubAudit(req, 'OTP_RESET', 'order', orderId, reason, null, { resetBy: req.user.id });
  res.status(201).json({ message: 'Delivery OTP reset override recorded.' });
});

router.post('/orders/:orderId/status', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;

  const requestedStatus = sanitizeText(req.body.status, 40);
  const statusAliases = {
    PREPARING: 'Preparing',
    AT_HUB: 'At Hub',
    OUT_FOR_DELIVERY: 'Out for Delivery',
    DELIVERED: 'Delivered',
  };
  const status =
    statusAliases[String(requestedStatus || '').toUpperCase()] ||
    (['Preparing', 'At Hub', 'Out for Delivery', 'Delivered'].includes(requestedStatus)
      ? requestedStatus
      : null);
  const description = sanitizeText(req.body.description || req.body.note || '', 400);
  if (!status) {
    return res.status(400).json({
      error: 'Status must be Preparing, At Hub, OUT_FOR_DELIVERY, or DELIVERED.',
    });
  }
  if (status === 'At Hub') {
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN arrival.id IS NOT NULL THEN 1 ELSE 0 END) AS arrived
         FROM order_suborders so
         LEFT JOIN order_leg_arrivals arrival
           ON arrival.order_id = so.parent_order_id AND arrival.suborder_id = so.id
          AND arrival.hub_id = so.hub_id AND arrival.leg_type = 'restaurant_to_hub'
         WHERE so.parent_order_id = ? AND so.hub_id = ?`
      )
      .get(orderId, req.hub.id);
    if (!counts.total || counts.arrived !== counts.total) {
      return res.status(409).json({ error: 'All restaurant legs must arrive before the order can be marked At Hub.' });
    }
  }
  if (status === 'Out for Delivery') {
    const activeAssignment = db
      .prepare("SELECT 1 FROM delivery_assignments WHERE order_id = ? AND status IN ('assigned', 'picked_up')")
      .get(orderId);
    if (!activeAssignment) return res.status(409).json({ error: 'Assign a rider before marking Out for Delivery.' });
  }

  const event = runTransaction(() => {
    db.prepare('UPDATE multi_restaurant_orders SET consolidation_status = ? WHERE order_id = ? AND hub_id = ?').run(
      status,
      orderId,
      req.hub.id
    );
    if (status === 'Out for Delivery') {
      db.prepare(
        `UPDATE orders SET status = 'Out for Delivery', updated_at = datetime('now') WHERE id = ?`
      ).run(orderId);
    }
    if (status === 'Delivered') {
      db.prepare(
        `UPDATE orders SET status = 'Delivered', updated_at = datetime('now') WHERE id = ?`
      ).run(orderId);
    }
    if (status === 'Out for Delivery' || status === 'Delivered') {
      db.prepare(
        `INSERT INTO order_tracking (order_id, status, description, is_simulated_gps)
         VALUES (?, ?, ?, 1)`
      ).run(orderId, status, description || `Order status updated to ${status}.`);
    }
    const result = db
      .prepare(
        `INSERT INTO order_status_events (order_id, hub_id, status, description, actor_user_id)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(orderId, req.hub.id, status, description, req.user.id);
    return db.prepare('SELECT * FROM order_status_events WHERE id = ?').get(result.lastInsertRowid);
  });

  if (status === 'Delivered') {
    releasePartnerForOrder(orderId, { markDelivered: true });
  }

  const message = description || `Your order is now ${status}.`;
  notifyOrderCustomer(order, 'Order Status Updated', message);
  emitOrderUpdate(orderId, order.user_id, {
    orderId,
    orderNumber: order.order_number,
    status,
    consolidationStatus: status,
    description: message,
  });
  res.status(201).json({ event });
});

router.get('/orders/:orderId/messages', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;

  db.prepare(
    'UPDATE hub_messages SET is_read = 1 WHERE hub_id = ? AND order_id = ? AND recipient_user_id = ?'
  ).run(req.hub.id, orderId, req.user.id);
  db.prepare(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND hub_id = ? AND order_id = ?'
  ).run(req.user.id, req.hub.id, orderId);
  const customerMessages = db
    .prepare(
      `SELECT m.*, sender.full_name AS sender_name, recipient.full_name AS recipient_name,
              rider.name AS recipient_rider_name
       FROM hub_messages m
       JOIN users sender ON sender.id = m.sender_user_id
       LEFT JOIN users recipient ON recipient.id = m.recipient_user_id
       LEFT JOIN delivery_partners rider ON rider.id = m.recipient_partner_id
       WHERE m.hub_id = ? AND m.order_id = ?
         AND m.recipient_partner_id IS NULL
         AND (m.sender_user_id = ? OR m.recipient_user_id = ?)
       ORDER BY m.created_at ASC, m.id ASC`
    )
    .all(req.hub.id, orderId, order.user_id, req.user.id);
  const riderMessages = db
    .prepare(
      `SELECT m.*, sender.full_name AS sender_name, recipient.full_name AS recipient_name,
              rider.name AS recipient_rider_name
       FROM hub_messages m
       JOIN users sender ON sender.id = m.sender_user_id
       LEFT JOIN users recipient ON recipient.id = m.recipient_user_id
       LEFT JOIN delivery_partners rider ON rider.id = m.recipient_partner_id
       WHERE m.hub_id = ? AND m.order_id = ? AND m.recipient_partner_id IS NOT NULL
       ORDER BY m.created_at ASC, m.id ASC`
    )
    .all(req.hub.id, orderId);
  res.json({ messages: customerMessages, customerMessages, riderMessages });
});

router.get('/notifications', (req, res) => {
  const notifications = db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ? AND hub_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 50`
    )
    .all(req.user.id, req.hub.id);
  const unreadCount = notifications.filter((item) => !item.is_read).length;
  res.json({ notifications, unreadCount });
});

router.put('/notifications/read/:orderId', (req, res) => {
  const orderId = Number(req.params.orderId);
  db.prepare(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND hub_id = ? AND order_id = ?'
  ).run(req.user.id, req.hub.id, orderId);
  res.json({ message: 'Order notifications marked as read.' });
});

router.post('/orders/:orderId/messages', (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = findHubOrder(req, res, orderId);
  if (!order) return;

  const command = sanitizeText(req.body.command, 40);
  const allowedCommands = ['PICKUP_AT_HUB', 'CALL_CUSTOMER', 'HOLD', 'REROUTE'];
  if (command && !allowedCommands.includes(command)) {
    return res.status(400).json({ error: 'Invalid dispatch command.' });
  }
  const detail = sanitizeText(req.body.message || req.body.detail || '', 1000);
  if (command && !req.body.recipientPartnerId) {
    return res.status(400).json({ error: 'Dispatch commands require recipientPartnerId.' });
  }
  const message = command ? `COMMAND:${command}${detail ? ` ${detail}` : ''}` : detail;
  if (!message) return res.status(400).json({ error: 'Message or command is required.' });

  const recipientPartnerId = req.body.recipientPartnerId == null ? null : Number(req.body.recipientPartnerId);
  let recipientUserId = order.user_id;
  let messageType = 'text';
  if (recipientPartnerId !== null) {
    const assignedRider = db
      .prepare(
        `SELECT 1 FROM hub_riders hr
         JOIN delivery_assignments da ON da.partner_id = hr.partner_id
         WHERE hr.hub_id = ? AND hr.partner_id = ? AND hr.is_active = 1 AND da.order_id = ?
           AND da.status IN ('assigned', 'picked_up')`
      )
      .get(req.hub.id, recipientPartnerId, orderId);
    if (!assignedRider) {
      return res.status(403).json({ error: 'Rider must be assigned to this order and your hub.' });
    }
    recipientUserId = null;
    messageType = 'system';
  } else if (req.body.recipientUserId != null && Number(req.body.recipientUserId) !== order.user_id) {
    return res.status(403).json({ error: 'Hub managers may message only the customer on this order.' });
  }

  const result = db
    .prepare(
      `INSERT INTO hub_messages
       (hub_id, order_id, sender_user_id, recipient_user_id, recipient_partner_id, message, message_type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(req.hub.id, orderId, req.user.id, recipientUserId, recipientPartnerId, message, messageType);
  const savedMessage = db.prepare('SELECT * FROM hub_messages WHERE id = ?').get(result.lastInsertRowid);
  if (recipientUserId) {
    notifyOrderCustomer(order, 'Message from Central Hub', message);
  }
  emitHubMessage(req.hub.id, recipientUserId, recipientPartnerId, {
    ...savedMessage,
    orderNumber: order.order_number,
  });
  res.status(201).json({ message: savedMessage });
});

router.get('/riders', (req, res) => {
  const riders = db
    .prepare(
      `SELECT dp.id, dp.partner_code, dp.name, dp.mobile, dp.vehicle_type,
              dp.current_lat, dp.current_lng, dp.availability_status, dp.active_orders_count,
              dp.rating,
              (SELECT o.id FROM delivery_assignments da
               JOIN orders o ON o.id = da.order_id
               JOIN multi_restaurant_orders mo ON mo.order_id = o.id
               WHERE da.partner_id = dp.id AND mo.hub_id = hr.hub_id
                 AND da.status IN ('assigned', 'picked_up') LIMIT 1) AS assigned_order_id
       FROM hub_riders hr JOIN delivery_partners dp ON dp.id = hr.partner_id
       WHERE hr.hub_id = ? AND hr.is_active = 1
       ORDER BY dp.name ASC`
    )
    .all(req.hub.id);
  res.json({ hub: req.hub, riders });
});

router.get('/riders/:riderId', (req, res) => {
  const riderId = Number(req.params.riderId);
  const rider = db
    .prepare(
      `SELECT dp.id, dp.partner_code, dp.name, dp.mobile, dp.vehicle_type,
              dp.current_lat, dp.current_lng, dp.availability_status, dp.active_orders_count,
              dp.rating,
              (SELECT o.id FROM delivery_assignments da
               JOIN orders o ON o.id = da.order_id
               JOIN multi_restaurant_orders mo ON mo.order_id = o.id
               WHERE da.partner_id = dp.id AND mo.hub_id = hr.hub_id
                 AND da.status IN ('assigned', 'picked_up') LIMIT 1) AS assigned_order_id
       FROM hub_riders hr JOIN delivery_partners dp ON dp.id = hr.partner_id
       WHERE dp.id = ? AND hr.hub_id = ? AND hr.is_active = 1`
    )
    .get(riderId, req.hub.id);
  if (!rider) {
    const exists = db.prepare('SELECT 1 FROM delivery_partners WHERE id = ?').get(riderId);
    return res.status(exists ? 403 : 404).json({
      error: exists ? 'Access denied. This rider is not assigned to your Central Hub.' : 'Rider not found.',
    });
  }
  res.json({ hub: req.hub, rider });
});

export default router;
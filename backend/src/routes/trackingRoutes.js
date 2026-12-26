import express from 'express';
import { db } from '../config/db.js';
import { authenticate } from '../middleware/auth.js';
import { stepSimulatedGpsForOrder } from '../services/deliveryAssignmentService.js';

const router = express.Router();

export const ORDER_STATUS_STEPS = [
  'Order Placed',
  'Order Confirmed',
  'Preparing Food',
  'Ready for Pickup',
  'Delivery Partner Assigned',
  'Picked Up',
  'Out for Delivery',
  'Delivered',
];

const PARTNER_ACTIVE_VISIBLE_STATUSES = ['Delivery Partner Assigned', 'Picked Up', 'Out for Delivery'];
const PRE_ASSIGNMENT_STATUSES = ['Order Placed', 'Order Confirmed', 'Preparing Food', 'Ready for Pickup'];

// Live Order Tracking Snapshot (Customer owns order OR Admin)
router.get('/:orderId', authenticate, (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = db
    .prepare(
      `SELECT o.*, r.name AS restaurant_name, r.address AS restaurant_address,
              r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.image_url AS restaurant_image
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ?`
    )
    .get(orderId);

  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (req.user.role !== 'admin' && order.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Unauthorized to track this order.' });
  }

  const isAdmin = req.user.role === 'admin';
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  const rawTimeline = db
    .prepare('SELECT * FROM order_tracking WHERE order_id = ? ORDER BY id ASC')
    .all(orderId);

  const assignment = db
    .prepare(
      `SELECT da.*, dp.name AS partner_name, dp.mobile AS partner_mobile,
              dp.vehicle_type, dp.current_lat, dp.current_lng, dp.rating AS partner_rating,
              dp.partner_code
       FROM delivery_assignments da
       JOIN delivery_partners dp ON dp.id = da.partner_id
       WHERE da.order_id = ? AND da.status IN ('assigned', 'picked_up', 'delivered')
       ORDER BY da.id DESC LIMIT 1`
    )
    .get(orderId);

  // Enforce partner visibility rules on backend API:
  // 1) Before 'Delivery Partner Assigned', customers never see partner details, coordinates, or marker.
  // 2) After 'Delivered', 'Cancelled', or 'Rejected', contact details & live location are hidden for customers.
  // 3) Simulated demo riders are clearly flagged so actual phone calls are never enabled.
  let visiblePartner = null;
  if (assignment) {
    const isActiveVisible = PARTNER_ACTIVE_VISIBLE_STATUSES.includes(order.status);
    if (isAdmin || isActiveVisible) {
      const isSimulatedPartner =
        String(assignment.partner_name || '').includes('(Demo Rider)') ||
        String(assignment.partner_code || '').startsWith('DP-');
      visiblePartner = {
        ...assignment,
        is_simulated_partner: isSimulatedPartner,
        allow_call: !isSimulatedPartner && isActiveVisible,
        partner_mobile: isActiveVisible || isAdmin ? assignment.partner_mobile : null,
      };
    }
  }

  const timeline = isAdmin
    ? rawTimeline
    : rawTimeline.map((ev) => {
        if (PRE_ASSIGNMENT_STATUSES.includes(order.status)) {
          return {
            ...ev,
            partner_lat: null,
            partner_lng: null,
            description: ev.description.includes('assigned to order')
              ? 'Order in restaurant workflow; awaiting delivery partner assignment'
              : ev.description,
          };
        }
        if (['Delivered', 'Cancelled', 'Rejected'].includes(order.status)) {
          return {
            ...ev,
            partner_lat: null,
            partner_lng: null,
          };
        }
        return ev;
      });

  let parsedAddress = {};
  try {
    parsedAddress = JSON.parse(order.delivery_address_snapshot);
  } catch {
    parsedAddress = { address_line: order.delivery_address_snapshot };
  }

  res.json({
    order: {
      ...order,
      delivery_address: parsedAddress,
    },
    items,
    timeline,
    steps: ORDER_STATUS_STEPS,
    partner: visiblePartner,
    awaitingAssignment: PRE_ASSIGNMENT_STATUSES.includes(order.status),
    isSimulatedGps: true,
  });
});

// Trigger one simulated GPS movement step for demonstration (only when partner is actively assigned & en route)
router.post('/:orderId/simulate-step', authenticate, (req, res) => {
  const orderId = Number(req.params.orderId);
  const order = db.prepare('SELECT id, user_id, status FROM orders WHERE id = ?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (req.user.role !== 'admin' && order.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Unauthorized.' });
  }
  if (!PARTNER_ACTIVE_VISIBLE_STATUSES.includes(order.status)) {
    return res.status(400).json({
      error: 'Delivery partner location is available only after the order reaches Delivery Partner Assigned and before completion.',
    });
  }

  const moved = stepSimulatedGpsForOrder(orderId);
  if (!moved) {
    return res.status(400).json({
      error: 'Simulated GPS movement is available once a delivery partner is assigned and active.',
    });
  }
  res.json(moved);
});

export default router;

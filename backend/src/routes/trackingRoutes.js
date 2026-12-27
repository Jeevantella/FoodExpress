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
              r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.image_url AS restaurant_image,
              h.id AS central_hub_id, h.name AS central_hub_name, h.city AS central_hub_city,
              h.latitude AS central_hub_lat, h.longitude AS central_hub_lng,
              mo.centroid_lat AS restaurants_centroid_lat, mo.centroid_lng AS restaurants_centroid_lng,
              mo.consolidation_status
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
             LEFT JOIN multi_restaurant_orders mo ON mo.order_id = o.id
             LEFT JOIN central_hubs h ON h.id = mo.hub_id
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
  const subOrders = db
    .prepare(
            `SELECT so.id, so.order_number, so.status, so.subtotal, so.restaurant_id,
              r.name AS restaurant_name, r.latitude AS restaurant_lat, r.longitude AS restaurant_lng
       FROM order_suborders so JOIN restaurants r ON r.id = so.restaurant_id
       WHERE so.parent_order_id = ? ORDER BY so.id ASC`
    )
    .all(orderId);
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
    const isOutForDelivery = order.status === 'Out for Delivery';
    if (isAdmin || isActiveVisible) {
      const isSimulatedPartner =
        String(assignment.partner_name || '').includes('(Demo Rider)') ||
        String(assignment.partner_code || '').startsWith('DP-');
      visiblePartner = {
        ...assignment,
        is_simulated_partner: isSimulatedPartner,
        allow_call: !isSimulatedPartner && isOutForDelivery,
        partner_mobile: isAdmin || isOutForDelivery ? assignment.partner_mobile : null,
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

  const hubManager = order.central_hub_id
    ? db
        .prepare(
          `SELECT u.full_name, u.mobile, u.email
           FROM hub_managers hm JOIN users u ON u.id = hm.user_id
           WHERE hm.hub_id = ? ORDER BY hm.created_at ASC LIMIT 1`
        )
        .get(order.central_hub_id)
    : null;

  res.json({
    order: {
      ...order,
      delivery_address: parsedAddress,
    },
    items,
    centralHub: order.central_hub_id
      ? {
          id: order.central_hub_id,
          name: order.central_hub_name,
          city: order.central_hub_city,
          latitude: order.central_hub_lat,
          longitude: order.central_hub_lng,
          centroid: {
            latitude: order.restaurants_centroid_lat,
            longitude: order.restaurants_centroid_lng,
          },
          manager: hubManager
            ? {
                name: hubManager.full_name,
                mobile: hubManager.mobile,
                email: hubManager.email,
              }
            : null,
        }
      : null,
    subOrders,
    consolidationStatus: order.consolidation_status || null,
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

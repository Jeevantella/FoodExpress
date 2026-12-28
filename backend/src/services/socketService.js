import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../config/db.js';

let ioInstance = null;

export function initSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || env.allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS'));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  ioInstance.on('connection', (socket) => {
    const token = socket.handshake.auth?.token;
    if (token) {
      try {
        const decoded = jwt.verify(token, env.jwtSecret);
        const user = db
          .prepare('SELECT id, role, status, token_version FROM users WHERE id = ? AND is_active = 1')
          .get(decoded.sub);
        if (user && user.token_version === decoded.tv) {
          socket.data.user = user;
          socket.join(`user:${user.id}`);
          if (user.role === 'admin') {
            socket.join('admin');
          }
          if (user.role === 'hub_manager') {
            if (user.status !== 'active') return;
            const assignment = db
              .prepare(
                `SELECT hm.hub_id FROM hub_managers hm
                 JOIN central_hubs h ON h.id = hm.hub_id
                 WHERE hm.user_id = ? AND h.is_active = 1`
              )
              .get(user.id);
            if (assignment) socket.join(`hub:${assignment.hub_id}`);
          }
        }
      } catch {
        // Allow anonymous tracking room subscriptions only if verified later
      }
    }

    socket.on('order:subscribe', (orderId) => {
      if (!orderId) return;
      const user = socket.data.user;
      if (!user) return;
      if (user.role === 'admin') {
        socket.join(`order:${orderId}`);
        return;
      }
      if (user.role === 'hub_manager') {
        const assignment = db
          .prepare(
            `SELECT hm.hub_id FROM hub_managers hm
             JOIN central_hubs h ON h.id = hm.hub_id
             JOIN multi_restaurant_orders mo ON mo.hub_id = hm.hub_id
             WHERE hm.user_id = ? AND h.is_active = 1 AND mo.order_id = ?`
          )
          .get(user.id, Number(orderId));
        if (assignment) socket.join(`order:${orderId}`);
        return;
      }
      const owned = db
        .prepare('SELECT 1 FROM orders WHERE id = ? AND user_id = ?')
        .get(Number(orderId), user.id);
      if (owned) socket.join(`order:${orderId}`);
    });

    socket.on('order:unsubscribe', (orderId) => {
      if (!orderId) return;
      socket.leave(`order:${orderId}`);
    });
  });

  return ioInstance;
}

export function getIO() {
  return ioInstance;
}

export function emitOrderUpdate(orderId, userId, payload) {
  if (!ioInstance) return;
  ioInstance.to(`order:${orderId}`).emit('order:updated', payload);
  if (userId) {
    ioInstance.to(`user:${userId}`).emit('order:updated', payload);
  }
  ioInstance.to('admin').emit('admin:order_updated', payload);
}

export function emitTrackingLocation(orderId, userId, locationPayload) {
  if (!ioInstance) return;
  ioInstance.to(`order:${orderId}`).emit('tracking:location', locationPayload);
  if (userId) {
    ioInstance.to(`user:${userId}`).emit('tracking:location', locationPayload);
  }
}

export function emitHubLegArrived(hubId, customerId, payload) {
  if (!ioInstance) return;
  ioInstance.to(`hub:${hubId}`).emit('hub:leg_arrived', payload);
  if (customerId) {
    ioInstance.to(`user:${customerId}`).emit('hub:leg_arrived', payload);
  }
}

export function emitHubNewOrder(hubId, payload) {
  if (!ioInstance) return;
  ioInstance.to(`hub:${hubId}`).emit('hub:new_order', payload);
}

export function emitHubMessage(hubId, recipientUserId, recipientPartnerId, payload) {
  if (!ioInstance) return;
  ioInstance.to(`hub:${hubId}`).emit('hub:message', payload);
  if (payload.order_id != null) {
    ioInstance.to(`order:${payload.order_id}`).emit('order-thread:message', payload);
  }
  if (recipientUserId) {
    ioInstance.to(`user:${recipientUserId}`).emit('hub:message', payload);
  }
  if (recipientPartnerId) {
    ioInstance.to(`rider:${recipientPartnerId}`).emit('hub:message', payload);
  }
}

export function emitHubOrderMessage(hubId, managerId, payload) {
  if (!ioInstance) return;
  ioInstance.to(`hub:${hubId}`).emit('hub:order_message', payload);
  if (managerId) {
    ioInstance.to(`user:${managerId}`).emit('hub:order_message', payload);
  }
  if (payload.orderId != null) {
    ioInstance.to(`order:${payload.orderId}`).emit('order-thread:message', payload.message);
  }
}

export function emitNotification(userId, notification) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId}`).emit('notification:new', notification);
}

export function emitAdminEvent(eventName, payload) {
  if (!ioInstance) return;
  ioInstance.to('admin').emit(eventName, payload);
}

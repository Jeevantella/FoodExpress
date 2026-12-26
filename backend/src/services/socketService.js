import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../config/db.js';

let ioInstance = null;

export function initSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: env.clientUrl,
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
          .prepare('SELECT id, role, token_version FROM users WHERE id = ? AND is_active = 1')
          .get(decoded.sub);
        if (user && user.token_version === decoded.tv) {
          socket.data.user = user;
          socket.join(`user:${user.id}`);
          if (user.role === 'admin') {
            socket.join('admin');
          }
        }
      } catch {
        // Allow anonymous tracking room subscriptions only if verified later
      }
    }

    socket.on('order:subscribe', (orderId) => {
      if (!orderId) return;
      socket.join(`order:${orderId}`);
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

export function emitNotification(userId, notification) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId}`).emit('notification:new', notification);
}

export function emitAdminEvent(eventName, payload) {
  if (!ioInstance) return;
  ioInstance.to('admin').emit(eventName, payload);
}

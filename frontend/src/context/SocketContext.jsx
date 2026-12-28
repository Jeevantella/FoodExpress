import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { apiRequest } from '../services/api';

const SocketContext = createContext();

export function SocketProvider({ children }) {
  const { customerToken, adminToken, hubToken } = useAuth();
  const [customerSocket, setCustomerSocket] = useState(null);
  const [adminSocket, setAdminSocket] = useState(null);
  const [hubSocket, setHubSocket] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const pushToast = useCallback((toast) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-4), { id, type: 'info', ...toast }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!customerToken) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    try {
      const data = await apiRequest('/customer/notifications', { scope: 'customer' });
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // ignore
    }
  }, [customerToken]);

  useEffect(() => {
    refreshNotifications();
  }, [refreshNotifications]);

  useEffect(() => {
    if (!customerToken) {
      setCustomerSocket(null);
      return;
    }
    const s = io('/', { auth: { token: customerToken }, transports: ['websocket', 'polling'] });
    s.on('notification:new', (notif) => {
      setNotifications((prev) => [notif, ...prev]);
      setUnreadCount((c) => c + 1);
      pushToast({ title: notif.title, message: notif.message, type: notif.type || 'info' });
    });
    s.on('order:updated', (payload) => {
      pushToast({
        title: `Order #${payload.orderNumber || payload.orderId}`,
        message: `Status updated: ${payload.status}`,
        type: 'success',
      });
    });
    s.on('hub:leg_arrived', (payload) => {
      pushToast({
        title: `Order #${payload.orderNumber || payload.orderId}`,
        message: `${payload.restaurantName || 'A restaurant'} has arrived at the Central Hub.`,
        type: 'success',
      });
    });
    setCustomerSocket(s);
    return () => s.disconnect();
  }, [customerToken, pushToast]);

  useEffect(() => {
    if (!adminToken) {
      setAdminSocket(null);
      return;
    }
    const s = io('/', { auth: { token: adminToken }, transports: ['websocket', 'polling'] });
    setAdminSocket(s);
    return () => s.disconnect();
  }, [adminToken]);

  useEffect(() => {
    if (!hubToken) {
      setHubSocket(null);
      return;
    }
    const s = io('/', { auth: { token: hubToken }, transports: ['websocket', 'polling'] });
    setHubSocket(s);
    return () => s.disconnect();
  }, [hubToken]);

  const markAllRead = async () => {
    if (!customerToken) return;
    await apiRequest('/customer/notifications/read-all', { method: 'PUT', scope: 'customer' });
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    setUnreadCount(0);
  };

  return (
    <SocketContext.Provider
      value={{
        customerSocket,
        adminSocket,
        hubSocket,
        toasts,
        pushToast,
        dismissToast,
        notifications,
        unreadCount,
        refreshNotifications,
        markAllRead,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  return useContext(SocketContext);
}

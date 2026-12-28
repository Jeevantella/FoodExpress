import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Building2, LogOut, MapPin, MessageSquare, RefreshCw, Send, Truck } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';

const COMMANDS = ['PICKUP_AT_HUB', 'CALL_CUSTOMER', 'HOLD', 'REROUTE'];

export function HubDashboardPage() {
  const { hubUser, logoutHub } = useAuth();
  const { hubSocket } = useSocket();
  const [orders, setOrders] = useState([]);
  const [riders, setRiders] = useState([]);
  const [hub, setHub] = useState(null);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [customerMessages, setCustomerMessages] = useState([]);
  const [riderMessages, setRiderMessages] = useState([]);
  const [chatThread, setChatThread] = useState('customer');
  const [message, setMessage] = useState('');
  const [command, setCommand] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [riderSelections, setRiderSelections] = useState({});
  const [streamStatus, setStreamStatus] = useState('disconnected');
  const [unreadByOrder, setUnreadByOrder] = useState({});
  const [incomingBanner, setIncomingBanner] = useState('');
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);

  const load = useCallback(async () => {
    try {
      const hubContext = await apiRequest('/hub/orders', { scope: 'hub' }).catch(() => null);
      const hubKey = hubContext?.hub?.code || hubContext?.hub?.id;
      if (!hubKey) throw new Error('Unable to resolve assigned hub.');
      const [orderData, riderData] = await Promise.all([
        apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders`, { scope: 'hub' }),
        apiRequest(`/hub/${encodeURIComponent(hubKey)}/riders`, { scope: 'hub' }),
      ]);
      setHub(orderData.hub || riderData.hub);
      setOrders(orderData.orders || []);
      setRiders(riderData.riders || []);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const hubKey = hub?.code || hub?.id;
      if (!hubKey) return;
      const data = await apiRequest(`/hub/${encodeURIComponent(hubKey)}/notifications`, { scope: 'hub' });
      const counts = {};
      (data.notifications || []).forEach((notification) => {
        if (!notification.is_read && notification.order_id) {
          counts[notification.order_id] = (counts[notification.order_id] || 0) + 1;
        }
      });
      setUnreadByOrder(counts);
    } catch {
      // Notifications are supplementary; order loading still works.
    }
  }, [hub?.code, hub?.id]);

  useEffect(() => {
    if (!hub?.code && !hub?.id) return;
    const hubKey = hub.code || hub.id;
    const token = localStorage.getItem('fx_hub_token');
    const stream = new EventSource(
      `/api/hub/${encodeURIComponent(hubKey)}/stream?access_token=${encodeURIComponent(token || '')}`
    );
    setStreamStatus('connecting');
    stream.onopen = () => setStreamStatus('connected');
    stream.onerror = () => {
      setStreamStatus('reconnecting');
      load();
    };
    const refresh = () => load();
    ['connected', 'batch_released', 'delivery_verified', 'hub:new_order', 'hub:leg_arrived', 'hub:message'].forEach((eventName) => {
      stream.addEventListener(eventName, refresh);
    });
    return () => stream.close();
  }, [hub?.code, hub?.id, load]);

  const loadMessages = useCallback(async (orderId) => {
    if (!orderId) return;
    try {
      const hubKey = hub?.code || hub?.id;
      if (!hubKey) return;
      const data = await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${orderId}/messages`, { scope: 'hub' });
      setMessages(data.messages || []);
      setCustomerMessages(data.customerMessages || data.messages || []);
      setRiderMessages(data.riderMessages || []);
    } catch (err) {
      setError(err.message);
    }
  }, [hub?.code, hub?.id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadNotifications(); }, [loadNotifications]);

  useEffect(() => {
    if (!hubSocket) return;
    const refresh = (payload) => {
      const orderId = payload?.orderId ?? payload?.order_id;
      if (orderId) {
        load();
        if (String(orderId) === String(selectedOrderId)) loadMessages(orderId);
      }
    };
    const handleOrderMessage = (payload) => {
      const orderId = payload.orderId ?? payload.notification?.order_id;
      if (!orderId) return;
      if (String(orderId) === String(selectedOrderId)) {
        setUnreadByOrder((current) => ({ ...current, [orderId]: 0 }));
        const hubKey = hub?.code || hub?.id;
        if (hubKey) apiRequest(`/hub/${encodeURIComponent(hubKey)}/notifications/read/${orderId}`, { method: 'PUT', scope: 'hub' }).catch(() => {});
      } else {
        setUnreadByOrder((current) => ({ ...current, [orderId]: (current[orderId] || 0) + 1 }));
      }
      setIncomingBanner(`New customer message for order #${payload.trackingCode || payload.notification?.tracking_code || orderId}`);
      if ('Notification' in window && Notification.permission === 'granted') {
        const alert = new Notification(`Order #${payload.trackingCode || orderId}`, {
          body: payload.notification?.preview || 'New customer message',
        });
        alert.onclick = () => {
          window.focus();
          setSelectedOrderId(Number(orderId));
          window.location.href = '/hub/dashboard';
        };
      }
      refresh(payload);
    };
    hubSocket.on('hub:leg_arrived', refresh);
    hubSocket.on('hub:new_order', refresh);
    hubSocket.on('hub:message', refresh);
    hubSocket.on('order-thread:message', refresh);
    hubSocket.on('hub:order_message', handleOrderMessage);
    return () => {
      hubSocket.off('hub:leg_arrived', refresh);
      hubSocket.off('hub:new_order', refresh);
      hubSocket.off('hub:message', refresh);
      hubSocket.off('order-thread:message', refresh);
      hubSocket.off('hub:order_message', handleOrderMessage);
    };
  }, [hubSocket, load, loadMessages, selectedOrderId, hub?.code, hub?.id]);

  useEffect(() => {
    if (selectedOrderId) {
      loadMessages(selectedOrderId);
      setUnreadByOrder((current) => ({ ...current, [selectedOrderId]: 0 }));
      const hubKey = hub?.code || hub?.id;
      if (hubKey) {
        apiRequest(`/hub/${encodeURIComponent(hubKey)}/notifications/read/${selectedOrderId}`, { method: 'PUT', scope: 'hub' }).catch(() => {});
      }
    }
  }, [selectedOrderId, loadMessages, hub?.code, hub?.id]);

  useEffect(() => {
    if (!hubSocket || !selectedOrderId) return;
    hubSocket.emit('order:subscribe', selectedOrderId);
    return () => hubSocket.emit('order:unsubscribe', selectedOrderId);
  }, [hubSocket, selectedOrderId]);

  useEffect(() => {
    if (!mapContainerRef.current || !hub) return;
    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current).setView([hub.latitude || 20, hub.longitude || 78], 12);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(mapRef.current);
    }
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = riders
      .filter((rider) => rider.current_lat != null && rider.current_lng != null)
      .map((rider) => L.marker([rider.current_lat, rider.current_lng])
        .addTo(mapRef.current)
        .bindPopup(`${rider.name} · ${rider.availability_status}`));
  }, [hub, riders]);

  const markArrived = async (orderId, legId) => {
    setBusy(`arrive-${legId}`);
    try {
      const hubKey = hub?.code || hub?.id;
      await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${orderId}/legs/${legId}/arrive`, {
        method: 'POST',
        scope: 'hub',
        body: { idempotencyKey: `hub-${orderId}-${legId}-${Date.now()}` },
      });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const assignRider = async (orderId, riderId) => {
    if (!riderId) return;
    setBusy(`assign-${orderId}`);
    try {
      const hubKey = hub?.code || hub?.id;
      const data = await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${orderId}/assign-rider`, {
        method: 'POST',
        scope: 'hub',
        body: { riderId: Number(riderId) },
      });
      setError('');
      setIncomingBanner(data.message || `Rider assigned to order #${orderId}.`);
      await load();
    } catch (err) {
      setError(err.message);
      setIncomingBanner('');
    } finally {
      setBusy('');
    }
  };

  const updateStatus = async (orderId, status) => {
    setBusy(`status-${orderId}`);
    try {
      const hubKey = hub?.code || hub?.id;
      await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${orderId}/status`, { method: 'POST', scope: 'hub', body: { status } });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const sendThreadMessage = async (event) => {
    event.preventDefault();
    if (!selectedOrderId || (!message.trim() && !command)) return;
    const order = orders.find((item) => item.id === selectedOrderId);
    const activeRider = riders.find((rider) => rider.assigned_order_id === selectedOrderId);
    try {
      const hubKey = hub?.code || hub?.id;
      await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${selectedOrderId}/messages`, {
        method: 'POST',
        scope: 'hub',
        body: {
          recipientPartnerId: activeRider?.id,
          recipientUserId: command ? undefined : order?.user_id,
          message: message.trim(),
          command: command || undefined,
        },
      });
      setMessage('');
      setCommand('');
      await loadMessages(selectedOrderId);
    } catch (err) {
      setError(err.message);
    }
  };

  const sendCustomerMessage = async (event) => {
    event.preventDefault();
    if (!selectedOrderId || !message.trim()) return;
    const order = orders.find((item) => item.id === selectedOrderId);
    try {
      const hubKey = hub?.code || hub?.id;
      const sent = await apiRequest(`/hub/${encodeURIComponent(hubKey)}/orders/${selectedOrderId}/messages`, {
        method: 'POST',
        scope: 'hub',
        body: {
          recipientUserId: order?.user_id,
          message: message.trim(),
        },
      });
      setMessage('');
      if (sent.message?.id) {
        setCustomerMessages((current) => {
          const merged = new Map(current.map((item) => [item.id, item]));
          merged.set(sent.message.id, sent.message);
          return [...merged.values()].sort((a, b) => a.id - b.id);
        });
      }
      await loadMessages(selectedOrderId);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 px-5 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Building2 className="w-6 h-6 text-teal-400" />
          <div><h1 className="text-lg font-extrabold">{hub?.name || 'Central Hub'} Console</h1><p className="text-[11px] text-slate-400">{hubUser?.full_name}</p></div>
        </div>
        <div className="flex gap-2">
          <span className={`rounded-xl border px-3 py-2 text-[11px] ${streamStatus === 'connected' ? 'border-emerald-700 text-emerald-300' : 'border-amber-700 text-amber-300'}`}>
            Stream: {streamStatus}
          </span>
          <button onClick={load} className="rounded-xl border border-slate-700 px-3 py-2 text-xs flex gap-1.5 items-center"><RefreshCw className="w-3.5 h-3.5" />Refresh</button>
          <button onClick={async () => { await logoutHub(); window.location.href = '/hub/login'; }} className="rounded-xl border border-slate-700 px-3 py-2 text-xs flex gap-1.5 items-center"><LogOut className="w-3.5 h-3.5" />Logout</button>
        </div>
      </header>
      {error && <div className="mx-5 mt-4 rounded-xl border border-rose-700 bg-rose-950 p-3 text-xs text-rose-200">{error}</div>}
      {incomingBanner && (
        <button type="button" onClick={() => setIncomingBanner('')} className="mx-5 mt-4 w-[calc(100%-2.5rem)] rounded-xl border border-teal-600 bg-teal-950 px-4 py-3 text-left text-xs text-teal-100">
          {incomingBanner} <span className="float-right font-bold">Dismiss</span>
        </button>
      )}
      <main className="max-w-[1500px] mx-auto p-5 grid xl:grid-cols-12 gap-5">
        <section className="xl:col-span-8 space-y-4">
          <h2 className="text-sm font-extrabold">Active Hub Orders</h2>
          {orders.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900 p-8 text-center">
              <p className="font-bold text-slate-200">No orders assigned to this hub</p>
              <p className="mt-1 text-xs text-slate-400">New multi-restaurant orders for this Central Hub will appear here.</p>
            </div>
          )}
          {orders.map((order) => (
            <article key={order.id} className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <p className="font-extrabold">#{order.order_number}</p>
                  {unreadByOrder[order.id] > 0 && (
                    <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-extrabold text-white">
                      {unreadByOrder[order.id]} unread
                    </span>
                  )}
                  <p className="text-xs text-slate-400">{order.customer_name} · {order.consolidation_status}</p>
                </div>
                <div className="flex gap-2">
                  <select
                    value={riderSelections[order.id] || ''}
                    onChange={(e) => setRiderSelections((current) => ({ ...current, [order.id]: e.target.value }))}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs"
                  >
                    <option value="">Select rider</option>
                    {riders.map((rider) => <option key={rider.id} value={rider.id}>{rider.name}</option>)}
                  </select>
                  <button
                    disabled={!riderSelections[order.id] || busy === `assign-${order.id}`}
                    onClick={() => assignRider(order.id, riderSelections[order.id])}
                    className="rounded-lg bg-orange-500 px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50"
                  >
                    Assign
                  </button>
                  <select onChange={(e) => e.target.value && updateStatus(order.id, e.target.value)} defaultValue="" className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs">
                    <option value="">Update status</option>
                    <option value="Preparing">Preparing</option>
                    <option value="At Hub">At Hub</option>
                    <option value="OUT_FOR_DELIVERY">OUT_FOR_DELIVERY</option>
                    <option value="DELIVERED">DELIVERED</option>
                  </select>
                  <button
                    disabled={busy === `status-${order.id}`}
                    onClick={() => updateStatus(order.id, 'OUT_FOR_DELIVERY')}
                    className="rounded-lg border border-orange-500 px-2.5 py-1.5 text-[11px] font-bold text-orange-300 disabled:opacity-50"
                  >
                    Out for Delivery
                  </button>
                  <button
                    disabled={busy === `status-${order.id}`}
                    onClick={() => updateStatus(order.id, 'DELIVERED')}
                    className="rounded-lg border border-emerald-500 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 disabled:opacity-50"
                  >
                    Delivered
                  </button>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {order.legs?.length ? order.legs.map((leg) => (
                  <div key={leg.leg_id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-700 p-3">
                    <div><p className="text-xs font-bold">{leg.restaurant_name}</p><p className="text-[10px] text-slate-400">{leg.arrivalStatus}</p></div>
                    {leg.arrival_id ? <span className="text-[10px] font-bold text-emerald-400">Arrived</span> : (
                      <button disabled={busy === `arrive-${leg.leg_id}`} onClick={() => markArrived(order.id, leg.leg_id)} className="rounded-lg bg-teal-500 px-2.5 py-1.5 text-[11px] font-bold">Mark Arrived</button>
                    )}
                  </div>
                )) : (
                  <div className="sm:col-span-2 rounded-xl border border-dashed border-slate-700 p-3 text-xs text-slate-400">
                    No restaurant legs are associated with this order.
                  </div>
                )}
              </div>
              <button onClick={() => setSelectedOrderId(order.id)} className="text-xs text-teal-300 font-bold flex gap-1 items-center"><MessageSquare className="w-3.5 h-3.5" />Open chat threads</button>
            </article>
          ))}
        </section>
        <aside className="xl:col-span-4 space-y-5">
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
            <h2 className="text-sm font-extrabold mb-3 flex gap-2 items-center"><MapPin className="w-4 h-4 text-teal-400" />Assigned Riders</h2>
            <div ref={mapContainerRef} className="h-72 rounded-xl overflow-hidden" />
          </section>
          <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <h2 className="text-sm font-extrabold mb-3 flex gap-2 items-center"><Truck className="w-4 h-4 text-teal-400" />Order Chats</h2>
            {!selectedOrderId ? <p className="text-xs text-slate-400">Select an order to open its chat threads.</p> : (
              <>
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-800 p-1 mb-3">
                  <button type="button" onClick={() => setChatThread('customer')} className={`rounded-lg py-2 text-[11px] font-bold ${chatThread === 'customer' ? 'bg-teal-500 text-white' : 'text-slate-300'}`}>Customer Chat</button>
                  <button type="button" onClick={() => setChatThread('rider')} className={`rounded-lg py-2 text-[11px] font-bold ${chatThread === 'rider' ? 'bg-teal-500 text-white' : 'text-slate-300'}`}>Manager ↔ Rider</button>
                </div>
                <div className="max-h-52 overflow-y-auto space-y-2 mb-3">
                  {(chatThread === 'customer' ? customerMessages : riderMessages).map((item) => (
                    <div key={item.id} className="rounded-lg bg-slate-800 p-2 text-[11px]"><p>{item.message}</p><p className="text-slate-500 mt-1">{item.sender_name}</p></div>
                  ))}
                  {(chatThread === 'customer' ? customerMessages : riderMessages).length === 0 && (
                    <p className="text-xs text-slate-400">No messages in this thread.</p>
                  )}
                </div>
                {chatThread === 'rider' ? (
                  <form onSubmit={sendThreadMessage} className="space-y-2">
                    <select value={command} onChange={(e) => setCommand(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-2 text-xs">
                      <option value="">Free-text / no command</option>
                      {COMMANDS.map((item) => <option key={item}>{item}</option>)}
                    </select>
                    <div className="flex gap-2">
                      <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Message or command detail" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-2 text-xs" />
                      <button className="rounded-lg bg-teal-500 p-2"><Send className="w-4 h-4" /></button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={sendCustomerMessage} className="flex gap-2">
                    <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Reply to customer" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-2 text-xs" />
                    <button className="rounded-lg bg-teal-500 p-2"><Send className="w-4 h-4" /></button>
                  </form>
                )}
              </>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}

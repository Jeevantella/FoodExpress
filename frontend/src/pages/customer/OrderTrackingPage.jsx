import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import L from 'leaflet';
import { ArrowLeft, CheckCircle2, Clock, MapPin, MessageSquare, Navigation, Phone, Radio, RefreshCw, Send, Truck } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useSocket } from '../../context/SocketContext';
import { StatusBadge } from '../../components/common/StatusBadge';

const PARTNER_ACTIVE_STATUSES = ['Delivery Partner Assigned', 'Picked Up', 'Out for Delivery'];

export function OrderTrackingPage() {
  const { id } = useParams();
  const [tracking, setTracking] = useState(null);
  const [partnerPos, setPartnerPos] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState('');
  const [legArrivals, setLegArrivals] = useState([]);
  const { customerSocket, adminSocket } = useSocket();

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const partnerMarkerRef = useRef(null);
  const routeLineRef = useRef(null);

  const loadTracking = useCallback(async () => {
    try {
      const scope = localStorage.getItem('fx_customer_token') ? 'customer' : 'admin';
      const data = await apiRequest(`/tracking/${id}`, { scope });
      setTracking(data);
      const isPartnerVisible =
        data.partner && PARTNER_ACTIVE_STATUSES.includes(data.order?.status);
      if (isPartnerVisible && data.partner?.current_lat && data.partner?.current_lng) {
        setPartnerPos({ lat: data.partner.current_lat, lng: data.partner.current_lng });
      } else {
        setPartnerPos(null);
      }
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadTracking();
  }, [loadTracking]);

  const loadMessages = useCallback(async () => {
    try {
      const data = await apiRequest(`/customer/orders/${id}/messages`, { scope: 'customer' });
      setMessages((current) => {
        const persisted = data.messages || [];
        const merged = new Map(current.map((item) => [item.id, item]));
        persisted.forEach((item) => merged.set(item.id, item));
        return [...merged.values()].sort((a, b) => a.id - b.id);
      });
    } catch {
      // The thread may not be available for every tracking session.
    }
  }, [id]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  const sendMessage = async (event) => {
    event.preventDefault();
    if (!message.trim()) return;
    try {
      const sent = await apiRequest(`/customer/orders/${id}/messages`, {
        method: 'POST',
        scope: 'customer',
        body: { message: message.trim() },
      });
      setMessage('');
      if (sent.message?.id) {
        setMessages((current) => {
          const merged = new Map(current.map((item) => [item.id, item]));
          merged.set(sent.message.id, sent.message);
          return [...merged.values()].sort((a, b) => a.id - b.id);
        });
      }
      await loadMessages();
    } catch (err) {
      setError(err.message);
    }
  };

  // Socket.IO live order & GPS location updates
  useEffect(() => {
    const sock = customerSocket || adminSocket;
    if (!sock) return;

    sock.emit('order:subscribe', id);
    const handleOrderUpdate = (payload) => {
      if (String(payload.orderId) === String(id)) {
        loadTracking();
      }
    };
    const handleLocation = (loc) => {
      if (String(loc.orderId) === String(id)) {
        setPartnerPos({ lat: loc.lat, lng: loc.lng });
      }
    };
    const handleLegArrival = (payload) => {
      if (String(payload.orderId) !== String(id)) return;
      setLegArrivals((current) => [
        ...current.filter((arrival) => arrival.legId !== payload.legId),
        { ...payload, key: `${payload.orderId}-${payload.legId}-${payload.arrivedAt || Date.now()}` },
      ]);
    };
    const handleThreadMessage = (payload) => {
      if (String(payload.order_id) !== String(id)) return;
      setMessages((current) => {
        const merged = new Map(current.map((item) => [item.id, item]));
        merged.set(payload.id, payload);
        return [...merged.values()].sort((a, b) => a.id - b.id);
      });
    };

    sock.on('order:updated', handleOrderUpdate);
    sock.on('tracking:location', handleLocation);
    sock.on('hub:leg_arrived', handleLegArrival);
    sock.on('order-thread:message', handleThreadMessage);

    return () => {
      sock.emit('order:unsubscribe', id);
      sock.off('order:updated', handleOrderUpdate);
      sock.off('tracking:location', handleLocation);
      sock.off('hub:leg_arrived', handleLegArrival);
      sock.off('order-thread:message', handleThreadMessage);
    };
  }, [customerSocket, adminSocket, id, loadTracking]);

  // Initialize Leaflet + OpenStreetMap
  useEffect(() => {
    if (!tracking || !mapContainerRef.current) return;
    const { order, partner, centralHub, subOrders } = tracking;

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView(
        centralHub ? [centralHub.latitude, centralHub.longitude] : [order.restaurant_lat, order.restaurant_lng],
        13
      );
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      const restIcon = L.divIcon({
        className: 'custom-pin',
        html: `<div style="background:#f97316;color:#fff;padding:4px 8px;border-radius:12px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);border:2px solid #fff;">🍽️ ${order.restaurant_name}</div>`,
        iconSize: [120, 28],
        iconAnchor: [60, 14],
      });

      const custIcon = L.divIcon({
        className: 'custom-pin',
        html: `<div style="background:#10b981;color:#fff;padding:4px 8px;border-radius:12px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);border:2px solid #fff;">🏠 Customer</div>`,
        iconSize: [90, 28],
        iconAnchor: [45, 14],
      });

      if (centralHub && subOrders?.length) {
        subOrders.forEach((subOrder) => {
          const restaurantIcon = L.divIcon({
            className: 'custom-pin',
            html: `<div style="background:#f97316;color:#fff;padding:4px 8px;border-radius:12px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);border:2px solid #fff;">🍽️ ${subOrder.restaurant_name}</div>`,
            iconSize: [140, 28],
            iconAnchor: [70, 14],
          });
          L.marker([subOrder.restaurant_lat, subOrder.restaurant_lng], { icon: restaurantIcon }).addTo(map);
        });
        const hubIcon = L.divIcon({
          className: 'custom-pin',
          html: `<div style="background:#0f766e;color:#fff;padding:5px 9px;border-radius:12px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);border:2px solid #fff;">Central Hub</div>`,
          iconSize: [105, 30],
          iconAnchor: [52, 15],
        });
        L.marker([centralHub.latitude, centralHub.longitude], { icon: hubIcon }).addTo(map);
      } else {
        L.marker([order.restaurant_lat, order.restaurant_lng], { icon: restIcon }).addTo(map);
      }
      L.marker([order.delivery_lat, order.delivery_lng], { icon: custIcon }).addTo(map);

      const boundsPoints = centralHub && subOrders?.length
        ? [
            ...subOrders.map((subOrder) => [subOrder.restaurant_lat, subOrder.restaurant_lng]),
            [centralHub.latitude, centralHub.longitude],
            [order.delivery_lat, order.delivery_lng],
          ]
        : [[order.restaurant_lat, order.restaurant_lng], [order.delivery_lat, order.delivery_lng]];
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [45, 45] });
      mapRef.current = map;
    }

    const map = mapRef.current;
    const showPartnerMarker =
      Boolean(partner) &&
      PARTNER_ACTIVE_STATUSES.includes(order.status) &&
      Boolean(partnerPos);

    if (showPartnerMarker && map) {
      const dispatchOrigin = centralHub
        ? [centralHub.latitude, centralHub.longitude]
        : [order.restaurant_lat, order.restaurant_lng];
      const partnerIcon = L.divIcon({
        className: 'custom-pin',
        html: `<div style="background:#0f172a;color:#fb923c;padding:4px 8px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,0.35);border:2px solid #fb923c;">🛵 Delivery Partner (Demo)</div>`,
        iconSize: [140, 28],
        iconAnchor: [70, 14],
      });

      if (partnerMarkerRef.current) {
        partnerMarkerRef.current.setLatLng([partnerPos.lat, partnerPos.lng]);
      } else {
        partnerMarkerRef.current = L.marker([partnerPos.lat, partnerPos.lng], { icon: partnerIcon }).addTo(map);
      }

      if (routeLineRef.current) {
        routeLineRef.current.setLatLngs([
          dispatchOrigin,
          [partnerPos.lat, partnerPos.lng],
          [order.delivery_lat, order.delivery_lng],
        ]);
      } else {
        routeLineRef.current = L.polyline(
          [
            dispatchOrigin,
            [partnerPos.lat, partnerPos.lng],
            [order.delivery_lat, order.delivery_lng],
          ],
          { color: '#f97316', weight: 4, dashArray: '8 6' }
        ).addTo(map);
      }
    } else if (map) {
      // Remove partner marker and route leg if before assignment or after delivery/cancellation
      if (partnerMarkerRef.current) {
        partnerMarkerRef.current.remove();
        partnerMarkerRef.current = null;
      }
      if (routeLineRef.current) {
        routeLineRef.current.remove();
        routeLineRef.current = null;
      }
    }
  }, [tracking, partnerPos]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        partnerMarkerRef.current = null;
        routeLineRef.current = null;
      }
    };
  }, []);

  const triggerSimulatedStep = async () => {
    try {
      const scope = localStorage.getItem('fx_customer_token') ? 'customer' : 'admin';
      const moved = await apiRequest(`/tracking/${id}/simulate-step`, { method: 'POST', scope });
      setPartnerPos({ lat: moved.lat, lng: moved.lng });
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) {
    return <div className="max-w-6xl mx-auto px-4 py-12 text-center text-sm">Loading live order tracking...</div>;
  }

  if (!tracking) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-3">
        <p className="text-rose-600 font-bold">{error || 'Unable to load order tracking.'}</p>
        <Link to="/orders" className="text-xs text-orange-600 hover:underline">
          ← Back to Orders
        </Link>
      </div>
    );
  }

  const { order, steps, timeline, partner, items, centralHub, subOrders, consolidationStatus } = tracking;
  const currentStepIdx = steps.indexOf(order.status);
  const isTerminal = ['Delivered', 'Cancelled', 'Rejected'].includes(order.status);
  const isPartnerAssignedActive = Boolean(partner) && PARTNER_ACTIVE_STATUSES.includes(order.status);
  const isOutForDelivery =
    order.status === 'Out for Delivery' || consolidationStatus === 'Out for Delivery';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/orders" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-orange-500">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Orders
          </Link>
          <div className="flex items-center gap-3 mt-1">
            <h1 className="text-2xl font-extrabold">Tracking #{order.order_number}</h1>
            <StatusBadge status={order.status} />
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
              <Radio className="w-3 h-3 animate-pulse" /> Live Socket.IO
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadTracking}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          {isPartnerAssignedActive && (
            <button
              onClick={triggerSimulatedStep}
              className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-orange-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Navigation className="w-3.5 h-3.5" /> Step Simulated Movement
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-amber-50 text-amber-800 text-xs">{error}</div>}
      {legArrivals.length > 0 && (
        <div className="space-y-2" aria-live="polite">
          {legArrivals.map((arrival) => (
            <div key={arrival.key} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              <span>
                <strong>{arrival.restaurantName || 'A restaurant'}</strong> has arrived at the Central Hub.
              </span>
              <button
                type="button"
                onClick={() => setLegArrivals((current) => current.filter((item) => item.key !== arrival.key))}
                className="text-xs font-bold"
              >
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Order Timeline or Cancelled/Rejected Banner */}
      {['Cancelled', 'Rejected'].includes(order.status) ? (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-2xl p-5">
          <p className="text-base font-extrabold text-rose-700 dark:text-rose-300">
            Order {order.status}
          </p>
          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">
            {order.cancellation_reason || `This order was ${order.status.toLowerCase()}.`}
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 overflow-x-auto">
          <div className="grid grid-cols-4 lg:grid-cols-8 gap-3 min-w-[680px]">
            {steps.map((st, idx) => {
              const done = currentStepIdx >= idx;
              const current = currentStepIdx === idx;
              return (
                <div key={st} className="flex flex-col items-center text-center relative">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold border-2 transition-all ${
                      current
                        ? 'bg-orange-500 border-orange-500 text-white ring-4 ring-orange-500/20'
                        : done
                        ? 'bg-emerald-500 border-emerald-500 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    {done ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                  </div>
                  <p
                    className={`text-[11px] mt-2 font-semibold leading-tight ${
                      current ? 'text-orange-600 dark:text-orange-400' : done ? 'text-slate-800 dark:text-slate-200' : 'text-slate-400'
                    }`}
                  >
                    {st}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {centralHub && (
        <section className="bg-white dark:bg-slate-900 rounded-2xl border border-teal-200 dark:border-teal-900 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <MapPin className="w-5 h-5 text-teal-600 mt-0.5" />
              <div>
                <p className="text-xs text-slate-500">Central Hub</p>
                <h2 className="text-base font-extrabold">{centralHub.name}</h2>
                <p className="text-[11px] text-slate-500">{centralHub.city} · {centralHub.latitude.toFixed(4)}, {centralHub.longitude.toFixed(4)}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-500">Consolidation Status</p>
              <p className="text-sm font-extrabold text-teal-700 dark:text-teal-300">{consolidationStatus || 'Preparing'}</p>
            </div>
          </div>
          {centralHub.manager && (
            <div className="mt-4 grid sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-teal-50 dark:bg-teal-950/30 p-3">
                <p className="text-[10px] font-bold uppercase text-teal-700 dark:text-teal-300">Hub Manager</p>
                <p className="text-sm font-extrabold mt-1">{centralHub.manager.name}</p>
                {centralHub.manager.mobile && (
                  <a href={`tel:${centralHub.manager.mobile}`} className="text-xs text-teal-700 dark:text-teal-300 font-bold">
                    {centralHub.manager.mobile}
                  </a>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1"><MessageSquare className="w-3 h-3" />In-app order thread</p>
                <div className="mt-2 max-h-32 overflow-y-auto space-y-1.5">
                  {messages.length === 0 && <p className="text-[11px] text-slate-400">No messages yet.</p>}
                  {messages.map((item) => (
                    <p key={item.id} className="text-[11px] rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-1.5">{item.message}</p>
                  ))}
                </div>
                <form onSubmit={sendMessage} className="mt-2 flex gap-2">
                  <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Message the hub manager" className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs" />
                  <button className="rounded-lg bg-teal-600 p-2 text-white"><Send className="w-3.5 h-3.5" /></button>
                </form>
              </div>
            </div>
          )}
          {subOrders?.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 grid sm:grid-cols-2 gap-2">
              {subOrders.map((subOrder) => (
                <div key={subOrder.id} className="flex justify-between gap-3 text-xs">
                  <span className="font-semibold truncate">{subOrder.restaurant_name}</span>
                  <span className="text-slate-500 shrink-0">{subOrder.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Leaflet Map */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold">Delivery Route Map (OpenStreetMap)</h2>
            <span className="px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
              {isPartnerAssignedActive
                ? 'Simulated Delivery Partner Movement (Demo)'
                : 'Restaurant & Customer Locations'}
            </span>
          </div>
          <div ref={mapContainerRef} className="w-full h-[380px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800" />
          {isPartnerAssignedActive && partnerPos && (
            <p className="text-xs text-slate-500">
              Simulated Partner Position (Demo):{' '}
              <code className="font-mono font-semibold">
                {partnerPos.lat.toFixed(5)}, {partnerPos.lng.toFixed(5)}
              </code>
            </p>
          )}
        </div>

        {/* Details Sidebar */}
        <div className="lg:col-span-4 space-y-5">
          {/* ETA & Partner */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-orange-500" />
                <div>
                  <p className="text-xs text-slate-500">Estimated Delivery</p>
                  <p className="text-lg font-extrabold">~{order.estimated_delivery_minutes} mins</p>
                </div>
              </div>
              <span className="text-sm font-extrabold text-orange-600">₹{order.total_amount}</span>
            </div>

            {isPartnerAssignedActive ? (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-orange-500" /> {partner.partner_name}
                  </span>
                  <span className="text-[11px] font-bold text-amber-500">★ {partner.partner_rating}</span>
                </div>
                <p className="text-xs text-slate-500">
                  {partner.vehicle_type} • Code: {partner.partner_code}
                </p>
                {partner.is_simulated_partner || !partner.allow_call || !isOutForDelivery ? (
                  <div className="px-3 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-500" />
                    {isOutForDelivery ? 'Rider Contact Unavailable' : 'Rider contact is revealed only for OUT_FOR_DELIVERY'}
                  </div>
                ) : (
                  <a
                    href={`tel:${partner.partner_mobile}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-500 text-white text-xs font-bold"
                  >
                    <Phone className="w-3.5 h-3.5" /> Contact Partner ({partner.partner_mobile})
                  </a>
                )}
              </div>
            ) : isTerminal ? (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500">
                {order.status === 'Delivered'
                  ? 'Order delivered. Delivery partner contact details are hidden for privacy.'
                  : `Order ${order.status.toLowerCase()}. Partner details are hidden.`}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-500 font-medium">
                Awaiting delivery partner assignment.
              </div>
            )}

            <div className="text-xs space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p>
                <strong>From:</strong> {order.restaurant_name}
              </p>
              <p>
                <strong>To:</strong> {order.delivery_address?.address_line}
              </p>
              <p>
                <strong>Items:</strong> {items.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
              </p>
            </div>
          </div>

          {/* Live Event Log */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5">
            <h3 className="text-sm font-extrabold mb-3">Live Tracking Log</h3>
            <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
              {[...timeline].reverse().map((ev) => (
                <div key={ev.id} className="border-l-2 border-orange-500 pl-3 py-0.5">
                  <p className="text-xs font-bold">{ev.status}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{ev.description}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {new Date(ev.created_at + 'Z').toLocaleTimeString()}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

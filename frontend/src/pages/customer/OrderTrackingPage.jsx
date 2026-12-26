import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import L from 'leaflet';
import { ArrowLeft, CheckCircle2, Clock, Navigation, Phone, Radio, RefreshCw, Truck } from 'lucide-react';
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

    sock.on('order:updated', handleOrderUpdate);
    sock.on('tracking:location', handleLocation);

    return () => {
      sock.emit('order:unsubscribe', id);
      sock.off('order:updated', handleOrderUpdate);
      sock.off('tracking:location', handleLocation);
    };
  }, [customerSocket, adminSocket, id, loadTracking]);

  // Initialize Leaflet + OpenStreetMap
  useEffect(() => {
    if (!tracking || !mapContainerRef.current) return;
    const { order, partner } = tracking;

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([order.restaurant_lat, order.restaurant_lng], 13);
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

      L.marker([order.restaurant_lat, order.restaurant_lng], { icon: restIcon }).addTo(map);
      L.marker([order.delivery_lat, order.delivery_lng], { icon: custIcon }).addTo(map);

      const bounds = L.latLngBounds([
        [order.restaurant_lat, order.restaurant_lng],
        [order.delivery_lat, order.delivery_lng],
      ]);
      map.fitBounds(bounds, { padding: [45, 45] });
      mapRef.current = map;
    }

    const map = mapRef.current;
    const showPartnerMarker =
      Boolean(partner) &&
      PARTNER_ACTIVE_STATUSES.includes(order.status) &&
      Boolean(partnerPos);

    if (showPartnerMarker && map) {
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
          [order.restaurant_lat, order.restaurant_lng],
          [partnerPos.lat, partnerPos.lng],
          [order.delivery_lat, order.delivery_lng],
        ]);
      } else {
        routeLineRef.current = L.polyline(
          [
            [order.restaurant_lat, order.restaurant_lng],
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

  const { order, steps, timeline, partner, items } = tracking;
  const currentStepIdx = steps.indexOf(order.status);
  const isTerminal = ['Delivered', 'Cancelled', 'Rejected'].includes(order.status);
  const isPartnerAssignedActive = Boolean(partner) && PARTNER_ACTIVE_STATUSES.includes(order.status);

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
                {partner.is_simulated_partner || !partner.allow_call ? (
                  <div className="px-3 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-500" />
                    Simulated Rider Contact (Calls Disabled)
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

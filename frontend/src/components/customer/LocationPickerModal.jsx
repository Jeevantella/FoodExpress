import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { CheckCircle2, Crosshair, Edit2, MapPin, Trash2, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { reverseGeocodeNominatim, useLocationContext } from '../../context/LocationContext';

const EMPTY_FORM = {
  id: null,
  label: 'Home',
  house_number: '',
  street_area: '',
  city: '',
  state: '',
  pincode: '',
  landmark: '',
  latitude: null,
  longitude: null,
  accuracyMeters: null,
};

export function LocationPickerModal({ isOpen, onClose, inlineMode = false }) {
  const { customerToken } = useAuth();
  const { selectedLocation, setSelectedLocation, savedAddresses, refreshSavedAddresses } = useLocationContext();

  const [form, setForm] = useState(EMPTY_FORM);
  const [detecting, setDetecting] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    if (!isOpen && !inlineMode) return;
    if (selectedLocation && selectedLocation.latitude != null) {
      setForm({
        id: selectedLocation.id || null,
        label: selectedLocation.label || 'Home',
        house_number: selectedLocation.house_number || '',
        street_area: selectedLocation.street_area || selectedLocation.address_line || '',
        city: selectedLocation.city || '',
        state: selectedLocation.state || '',
        pincode: selectedLocation.pincode || '',
        landmark: selectedLocation.landmark || '',
        latitude: Number(selectedLocation.latitude),
        longitude: Number(selectedLocation.longitude),
        accuracyMeters: selectedLocation.accuracyMeters || null,
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setError('');
    setStatusMsg('');
  }, [isOpen, inlineMode, selectedLocation]);

  const applyCoordinatesAndGeocode = async (lat, lng, accuracyMeters = null) => {
    setForm((prev) => ({
      ...prev,
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      accuracyMeters,
    }));
    setGeocoding(true);
    try {
      const geo = await reverseGeocodeNominatim(lat, lng);
      setForm((prev) => ({
        ...prev,
        house_number: prev.house_number || geo.house_number,
        street_area: geo.street_area || prev.street_area,
        city: geo.city || prev.city,
        state: geo.state || prev.state,
        pincode: geo.pincode || prev.pincode,
      }));
      setStatusMsg(
        accuracyMeters && accuracyMeters > 150
          ? `Location detected (approximate accuracy ~${Math.round(accuracyMeters)}m). Drag the pin or adjust address fields if needed.`
          : 'Pin updated from OpenStreetMap address.'
      );
    } catch {
      setStatusMsg('Coordinates captured. Please verify or enter address fields manually.');
    } finally {
      setGeocoding(false);
    }
  };

  // Initialize / update Leaflet map whenever coordinates are available
  useEffect(() => {
    if ((!isOpen && !inlineMode) || !mapContainerRef.current) return;

    const hasCoords = form.latitude != null && form.longitude != null;
    const centerLat = hasCoords ? form.latitude : 20.5937;
    const centerLng = hasCoords ? form.longitude : 78.9629;
    const zoom = hasCoords ? 16 : 4;

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([centerLat, centerLng], zoom);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      map.on('click', (e) => {
        applyCoordinatesAndGeocode(e.latlng.lat, e.latlng.lng, null);
      });

      mapRef.current = map;
    } else if (hasCoords) {
      mapRef.current.setView([centerLat, centerLng], Math.max(mapRef.current.getZoom(), 15));
    }

    const map = mapRef.current;
    if (hasCoords) {
      if (!markerRef.current) {
        const marker = L.marker([form.latitude, form.longitude], { draggable: true }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          applyCoordinatesAndGeocode(pos.lat, pos.lng, null);
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLatLng([form.latitude, form.longitude]);
      }
    }
  }, [isOpen, inlineMode, form.latitude, form.longitude]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
    };
  }, [isOpen]);

  const handleUseCurrentLocation = () => {
    setError('');
    setStatusMsg('');
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by this browser. Click on the map or enter your address manually.');
      return;
    }
    setDetecting(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDetecting(false);
        applyCoordinatesAndGeocode(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      (geoErr) => {
        setDetecting(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError('Location permission was denied. Click on the map to place a pin or enter your address manually.');
        } else {
          setError('Unable to detect GPS coordinates automatically. Click on the map or fill your address below.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');

    if (!form.house_number.trim() || !form.street_area.trim() || !form.city.trim() || !form.state.trim()) {
      setError('Please enter House/Flat No., Street/Area, City, and State.');
      return;
    }
    if (!/^\d{6}$/.test(form.pincode.trim())) {
      setError('Please enter a valid 6-digit PIN code.');
      return;
    }
    if (form.latitude == null || form.longitude == null) {
      setError('Please click "Use My Current Location" or click the map to pin your delivery coordinates.');
      return;
    }

    const addressPayload = {
      label: form.label,
      house_number: form.house_number.trim(),
      street_area: form.street_area.trim(),
      address_line: `${form.house_number.trim()}, ${form.street_area.trim()}`,
      landmark: form.landmark.trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      pincode: form.pincode.trim(),
      latitude: form.latitude,
      longitude: form.longitude,
      is_default: true,
    };

    // If customer is logged in, persist to backend saved addresses
    if (customerToken) {
      setSaving(true);
      try {
        let saved;
        if (form.id) {
          const res = await apiRequest(`/customer/addresses/${form.id}`, {
            method: 'PUT',
            scope: 'customer',
            body: addressPayload,
          });
          saved = res.address;
        } else {
          const res = await apiRequest('/customer/addresses', {
            method: 'POST',
            scope: 'customer',
            body: addressPayload,
          });
          saved = res.address;
        }
        await refreshSavedAddresses();
        setSelectedLocation({ ...saved, accuracyMeters: form.accuracyMeters });
        setStatusMsg('Address saved and selected.');
        if (onClose) onClose();
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
    } else {
      // Guest browsing on homepage: store in shared LocationContext + localStorage
      setSelectedLocation({ ...addressPayload, accuracyMeters: form.accuracyMeters });
      if (onClose) onClose();
    }
  };

  const handleSelectSaved = (addr) => {
    setSelectedLocation(addr);
    if (onClose) onClose();
  };

  const handleEditSaved = (addr) => {
    setForm({
      id: addr.id,
      label: addr.label || 'Home',
      house_number: addr.house_number || '',
      street_area: addr.street_area || addr.address_line || '',
      city: addr.city || '',
      state: addr.state || '',
      pincode: addr.pincode || '',
      landmark: addr.landmark || '',
      latitude: Number(addr.latitude),
      longitude: Number(addr.longitude),
      accuracyMeters: null,
    });
  };

  const handleDeleteSaved = async (id) => {
    await apiRequest(`/customer/addresses/${id}`, { method: 'DELETE', scope: 'customer' });
    if (selectedLocation?.id === id) {
      setSelectedLocation(null);
    }
    await refreshSavedAddresses();
  };

  if (!isOpen && !inlineMode) return null;

  const content = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-orange-500" /> Delivery Location
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Detect your current GPS location or click/drag the pin on OpenStreetMap.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={detecting}
            onClick={handleUseCurrentLocation}
            className="px-3.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-60"
          >
            <Crosshair className={`w-4 h-4 ${detecting ? 'animate-spin' : ''}`} />
            {detecting ? 'Detecting GPS...' : 'Use My Current Location'}
          </button>
          {!inlineMode && onClose && (
            <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
          {geocoding ? 'Looking up street address...' : statusMsg}
        </div>
      )}

      {/* Interactive Leaflet Map */}
      <div className="space-y-1.5">
        <div
          ref={mapContainerRef}
          className="w-full h-52 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700"
        />
        <p className="text-[11px] text-slate-500">
          {form.latitude != null && form.longitude != null
            ? `Pinned Coordinates: ${form.latitude.toFixed(5)}, ${form.longitude.toFixed(5)} (Click map or drag pin to refine)`
            : 'Click anywhere on the map or use GPS detection to drop your delivery pin.'}
        </p>
      </div>

      {/* Saved Addresses (if authenticated) */}
      {customerToken && savedAddresses.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Saved Addresses</p>
          <div className="grid sm:grid-cols-2 gap-2.5">
            {savedAddresses.map((addr) => {
              const isSelected = selectedLocation?.id === addr.id;
              return (
                <div
                  key={addr.id}
                  onClick={() => handleSelectSaved(addr)}
                  className={`p-3 rounded-xl border cursor-pointer transition-all ${
                    isSelected
                      ? 'border-orange-500 bg-orange-50/60 dark:bg-orange-950/30 ring-1 ring-orange-500'
                      : 'border-slate-200 dark:border-slate-800 hover:border-orange-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase text-orange-600">{addr.label}</span>
                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-orange-500" />}
                      <button
                        type="button"
                        onClick={() => handleEditSaved(addr)}
                        className="p-1 text-slate-400 hover:text-slate-700"
                        title="Edit address"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSaved(addr.id)}
                        className="p-1 text-slate-400 hover:text-rose-500"
                        title="Delete address"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs font-semibold mt-1 line-clamp-1">{addr.address_line}</p>
                  <p className="text-[11px] text-slate-500">
                    {addr.city}
                    {addr.state ? `, ${addr.state}` : ''} - {addr.pincode}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Structured Address Form */}
      <form onSubmit={handleSave} className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold">{form.id ? 'Edit Address' : 'Enter / Confirm Address Details'}</span>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_FORM)}
              className="text-xs text-orange-600 font-semibold hover:underline"
            >
              + Create New Instead
            </button>
          )}
        </div>

        <div className="flex gap-2">
          {['Home', 'Work', 'Other'].map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setForm({ ...form, label: type })}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                form.label === type
                  ? 'bg-orange-500 text-white border-orange-500'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {type}
            </button>
          ))}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <input
            type="text"
            required
            placeholder="House / Flat Number"
            value={form.house_number}
            onChange={(e) => setForm({ ...form, house_number: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
          <input
            type="text"
            required
            placeholder="Street / Area"
            value={form.street_area}
            onChange={(e) => setForm({ ...form, street_area: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
          <input
            type="text"
            required
            placeholder="City"
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
          <input
            type="text"
            required
            placeholder="State"
            value={form.state}
            onChange={(e) => setForm({ ...form, state: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
          <input
            type="text"
            required
            maxLength={6}
            placeholder="6-digit PIN Code"
            value={form.pincode}
            onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
          <input
            type="text"
            placeholder="Landmark (optional)"
            value={form.landmark}
            onChange={(e) => setForm({ ...form, landmark: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs outline-none focus:ring-2 focus:ring-orange-500"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-extrabold shadow-sm disabled:opacity-60"
        >
          {saving ? 'Saving Address...' : customerToken ? 'Save & Use Delivery Address' : 'Set Delivery Location'}
        </button>
      </form>
    </div>
  );

  if (inlineMode) return content;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 border border-slate-200 dark:border-slate-800 shadow-2xl">
        {content}
      </div>
    </div>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../services/api';
import { useAuth } from './AuthContext';

const LocationContext = createContext();
const STORAGE_KEY = 'fx_selected_location';

function readStoredLocation() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function reverseGeocodeNominatim(lat, lng) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    lat
  )}&lon=${encodeURIComponent(lng)}&addressdetails=1`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error('Reverse geocoding service temporarily unavailable.');
  }
  const data = await res.json();
  const addr = data.address || {};

  const house = addr.house_number || '';
  const roadParts = [
    addr.road || addr.pedestrian || addr.residential || '',
    addr.suburb || addr.neighbourhood || addr.quarter || addr.village || '',
  ].filter(Boolean);
  const streetArea = roadParts.join(', ') || data.name || '';
  const city = addr.city || addr.town || addr.municipality || addr.state_district || addr.county || '';
  const state = addr.state || '';
  const pincode = (addr.postcode || '').replace(/\D/g, '').slice(0, 6);

  return {
    house_number: house,
    street_area: streetArea,
    city,
    state,
    pincode,
    display_name: data.display_name || '',
  };
}

export function LocationProvider({ children }) {
  const { customerToken } = useAuth();
  const [selectedLocation, setSelectedLocationState] = useState(readStoredLocation);
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);

  const setSelectedLocation = useCallback((loc) => {
    setSelectedLocationState(loc);
    if (loc) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(loc));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const refreshSavedAddresses = useCallback(async () => {
    if (!customerToken) {
      setSavedAddresses([]);
      return [];
    }
    try {
      const res = await apiRequest('/customer/addresses', { scope: 'customer' });
      const list = res.addresses || [];
      setSavedAddresses(list);
      // Sync default address if no location is chosen yet
      setSelectedLocationState((current) => {
        if (current && current.latitude != null && current.longitude != null) {
          // If current points to a saved address id that still exists, keep latest fields
          if (current.id) {
            const match = list.find((a) => a.id === current.id);
            if (match) {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(match));
              return match;
            }
          }
          return current;
        }
        const def = list.find((a) => a.is_default) || list[0] || null;
        if (def) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(def));
        }
        return def;
      });
      return list;
    } catch {
      return [];
    }
  }, [customerToken]);

  useEffect(() => {
    refreshSavedAddresses();
  }, [refreshSavedAddresses]);

  return (
    <LocationContext.Provider
      value={{
        selectedLocation,
        setSelectedLocation,
        savedAddresses,
        refreshSavedAddresses,
        modalOpen,
        openLocationModal: () => setModalOpen(true),
        closeLocationModal: () => setModalOpen(false),
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useLocationContext() {
  return useContext(LocationContext);
}

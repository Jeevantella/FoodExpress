import { getSettingsMap } from './settingsService.js';
import { getPeakLoadSnapshot } from './peakLoadService.js';
import { haversineDistanceKm } from '../middleware/validate.js';

export function computeOrderQuote({ items, restaurant, deliveryLat, deliveryLng }) {
  const settings = getSettingsMap();
  const peak = getPeakLoadSnapshot();

  const subtotal =
    Math.round(
      items.reduce((sum, item) => sum + Number(item.unit_price ?? item.price) * Number(item.quantity), 0) * 100
    ) / 100;

  const hasLocation =
    deliveryLat != null &&
    deliveryLng != null &&
    !Number.isNaN(Number(deliveryLat)) &&
    !Number.isNaN(Number(deliveryLng));

  let distanceKm = null;
  if (restaurant && hasLocation) {
    distanceKm = haversineDistanceKm(restaurant.latitude, restaurant.longitude, deliveryLat, deliveryLng);
  }

  const maxRadius = Number(restaurant?.service_radius_km ?? settings.max_service_radius_km ?? 15);
  const withinServiceArea = hasLocation && distanceKm !== null ? distanceKm <= maxRadius : false;

  const baseDelivery = Number(settings.base_delivery_charge || 30);
  const perKm = Number(settings.per_km_delivery_charge || 6);
  const freeThreshold = Number(settings.free_delivery_threshold || 499);

  let deliveryCharge = 0;
  if (subtotal > 0 && subtotal < freeThreshold) {
    const extraKm = distanceKm !== null ? Math.max(0, distanceKm - 3) : 0;
    deliveryCharge = Math.round((baseDelivery + extraKm * perKm) * 100) / 100;
  }

  const peakCharge = peak.peakModeActive ? Number(settings.peak_time_surcharge || 0) : 0;
  const taxRate = Number(settings.tax_rate_percent || 5);
  const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;

  const totalAmount = Math.max(
    0,
    Math.round((subtotal + deliveryCharge + peakCharge + taxAmount) * 100) / 100
  );

  const prepMins = Number(restaurant?.avg_prep_minutes || 20);
  const travelMins = distanceKm !== null ? Math.max(8, Math.round(distanceKm * 3.5)) : 12;
  const peakExtra = peak.peakModeActive ? Number(settings.peak_extra_eta_minutes || 15) : 0;
  const estimatedDeliveryMinutes = prepMins + travelMins + peakExtra;

  return {
    subtotal,
    deliveryCharge,
    peakCharge,
    taxRatePercent: taxRate,
    taxAmount,
    totalAmount,
    hasLocation,
    distanceKm,
    maxServiceRadiusKm: maxRadius,
    withinServiceArea,
    isPeakActive: peak.peakModeActive,
    peakReasons: peak.peakReasons,
    estimatedDeliveryMinutes,
  };
}

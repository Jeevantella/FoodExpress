import { db } from '../config/db.js';
import { haversineDistanceKm } from '../middleware/validate.js';

export function calculateRestaurantCentroid(restaurants) {
  const coordinates = restaurants.filter(
    (restaurant) =>
      Number.isFinite(Number(restaurant.latitude)) && Number.isFinite(Number(restaurant.longitude))
  );

  if (!coordinates.length) return null;

  return {
    latitude: coordinates.reduce((sum, restaurant) => sum + Number(restaurant.latitude), 0) / coordinates.length,
    longitude: coordinates.reduce((sum, restaurant) => sum + Number(restaurant.longitude), 0) / coordinates.length,
  };
}

export function resolveCentralHub(restaurants) {
  const centroid = calculateRestaurantCentroid(restaurants);
  if (!centroid) return null;

  const hubs = db.prepare('SELECT * FROM central_hubs WHERE is_active = 1').all();
  if (!hubs.length) return null;

  const hub = hubs
    .map((candidate) => ({
      ...candidate,
      distanceKm: haversineDistanceKm(
        centroid.latitude,
        centroid.longitude,
        candidate.latitude,
        candidate.longitude
      ),
    }))
    .sort((left, right) => left.distanceKm - right.distanceKm || left.id - right.id)[0];

  return { centroid, hub };
}
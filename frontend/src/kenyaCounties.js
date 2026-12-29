let countiesPromise;

export function loadKenyaCounties() {
  if (!countiesPromise) {
    countiesPromise = fetch('/data/kenya-counties.geojson')
      .then((response) => {
        if (!response.ok) throw new Error('Kenya county boundaries could not be loaded.');
        return response.json();
      })
      .then((data) => {
        if (!Array.isArray(data.features) || data.features.length !== 47) {
          throw new Error('The Kenya county boundary file is incomplete.');
        }
        return data;
      })
      .catch((error) => {
        countiesPromise = null;
        throw error;
      });
  }
  return countiesPromise;
}

function pointInRing(longitude, latitude, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = ((yi > latitude) !== (yj > latitude)) &&
      (longitude < ((xj - xi) * (latitude - yi)) / ((yj - yi) || Number.EPSILON) + xi);
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInPolygon(longitude, latitude, polygon) {
  if (!polygon?.length || !pointInRing(longitude, latitude, polygon[0])) return false;
  return !polygon.slice(1).some((hole) => pointInRing(longitude, latitude, hole));
}

export function countyForCoordinates(data, latitude, longitude) {
  const point = [Number(longitude), Number(latitude)];
  if (!point.every(Number.isFinite)) return null;
  const feature = data?.features?.find(({ geometry }) => {
    if (geometry?.type === 'Polygon') return pointInPolygon(...point, geometry.coordinates);
    if (geometry?.type === 'MultiPolygon') return geometry.coordinates.some((polygon) => pointInPolygon(...point, polygon));
    return false;
  });
  return feature?.properties?.shapeName || feature?.properties?.name || null;
}

export function countyCenter(feature) {
  const positions = [];
  function visit(value) {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
      positions.push(value);
      return;
    }
    value.forEach(visit);
  }
  visit(feature?.geometry?.coordinates);
  if (!positions.length) return [-0.5, 37.8];
  const bounds = positions.reduce((result, [longitude, latitude]) => ({
    minLongitude: Math.min(result.minLongitude, longitude),
    maxLongitude: Math.max(result.maxLongitude, longitude),
    minLatitude: Math.min(result.minLatitude, latitude),
    maxLatitude: Math.max(result.maxLatitude, latitude),
  }), { minLongitude: Infinity, maxLongitude: -Infinity, minLatitude: Infinity, maxLatitude: -Infinity });
  return [(bounds.minLatitude + bounds.maxLatitude) / 2,
    (bounds.minLongitude + bounds.maxLongitude) / 2];
}

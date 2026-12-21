'use strict';

const db = require('./db');

async function getResolvedGoogleMapsKey() {
  const envKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
  const saved = await db.getIntegrationSecrets().catch(() => ({}));
  const savedKey = String((saved && saved.googleMapsApiKey) || '').trim();
  const apiKey = envKey || savedKey;
  return {
    apiKey,
    hasKey: Boolean(apiKey),
    source: envKey ? 'env' : (savedKey ? 'firestore' : ''),
    savedInFirestore: Boolean(savedKey)
  };
}

function parseGoogleGeocodeResults(results) {
  const list = Array.isArray(results) ? results : [];
  if (list.length === 0) {
    return { addressLine: '', city: '', pincode: '', state: '', formattedAddress: '' };
  }

  let pincode = '';
  let city = '';
  let state = '';
  let premise = '';
  let route = '';
  let sublocality = '';

  const pickComp = (comps, type) => {
    const found = (Array.isArray(comps) ? comps : []).find(c => Array.isArray(c.types) && c.types.includes(type));
    return found ? String(found.long_name || '').trim() : '';
  };

  for (const item of list) {
    const comps = item && item.address_components;
    if (!pincode) {
      const pc = pickComp(comps, 'postal_code').replace(/\D/g, '');
      if (/^\d{6}$/.test(pc)) pincode = pc;
    }
    if (!city) {
      city = pickComp(comps, 'locality')
        || pickComp(comps, 'administrative_area_level_2')
        || pickComp(comps, 'administrative_area_level_3');
    }
    if (!state) state = pickComp(comps, 'administrative_area_level_1');
    if (!premise) {
      premise = [pickComp(comps, 'street_number'), pickComp(comps, 'premise') || pickComp(comps, 'subpremise')].filter(Boolean).join(' ');
    }
    if (!route) route = pickComp(comps, 'route');
    if (!sublocality) {
      sublocality = pickComp(comps, 'sublocality_level_1')
        || pickComp(comps, 'sublocality')
        || pickComp(comps, 'neighborhood');
    }
  }

  const formattedRaw = String((list[0] && list[0].formatted_address) || '').replace(/,\s*India$/i, '').trim();
  let addressLine = formattedRaw;
  if (!addressLine) {
    const parts = [];
    for (const v of [premise, route, sublocality, city, state, pincode]) {
      const clean = String(v || '').trim();
      if (clean && !parts.some(p => p.toLowerCase() === clean.toLowerCase())) parts.push(clean);
    }
    addressLine = parts.join(', ');
  } else if (pincode && !addressLine.includes(pincode)) {
    addressLine = `${addressLine} - ${pincode}`;
  }

  return {
    addressLine: addressLine.replace(/[\r\n]+/g, ' ').trim(),
    city: city.trim(),
    pincode,
    state: state.trim(),
    formattedAddress: formattedRaw
  };
}

async function reverseGeocodeWithGoogleMaps(lat, lng, explicitKey) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
    return { ok: false, configured: false, provider: 'none', error: 'Invalid latitude or longitude.' };
  }

  let apiKey = String(explicitKey || '').trim();
  let source = explicitKey ? 'override' : '';
  if (!apiKey) {
    const resolved = await getResolvedGoogleMapsKey();
    apiKey = resolved.apiKey;
    source = resolved.source;
  }

  if (!apiKey) {
    return { ok: false, configured: false, provider: 'none', error: 'Google Maps API Key is not configured yet.' };
  }

  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(numLat)},${encodeURIComponent(numLng)}&language=en&key=${encodeURIComponent(apiKey)}`;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;

  try {
    const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
    const data = await resp.json().catch(() => ({}));
    if (timer) clearTimeout(timer);

    if (!resp.ok || (data.status && data.status !== 'OK')) {
      return {
        ok: false,
        configured: true,
        provider: 'google_maps',
        source,
        status: data.status || String(resp.status),
        error: data.error_message || `Google Geocoding error (${data.status || resp.status}). Check that Geocoding API is enabled and billing is active.`
      };
    }

    const parsed = parseGoogleGeocodeResults(data.results);
    return {
      ok: true,
      configured: true,
      provider: 'google_maps',
      source,
      lat: numLat,
      lng: numLng,
      ...parsed
    };
  } catch (err) {
    if (timer) clearTimeout(timer);
    return {
      ok: false,
      configured: true,
      provider: 'google_maps',
      source,
      error: (err && err.name === 'AbortError') ? 'Google Maps Geocoding timed out.' : ((err && err.message) || 'Google Maps request failed.')
    };
  }
}

module.exports = {
  getResolvedGoogleMapsKey,
  parseGoogleGeocodeResults,
  reverseGeocodeWithGoogleMaps
};

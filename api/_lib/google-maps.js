'use strict';

const db = require('./db');

function cleanApiKey(raw) {
  return String(raw || '').trim().replace(/^["']+|["']+$/g, '').replace(/\s+/g, '');
}

async function getResolvedGoogleMapsKey() {
  const envKey = cleanApiKey(process.env.GOOGLE_MAPS_API_KEY);
  const saved = await db.getIntegrationSecrets().catch(() => ({}));
  const savedKey = cleanApiKey(saved && saved.googleMapsApiKey);
  const apiKey = envKey || savedKey;
  return {
    apiKey,
    hasKey: Boolean(apiKey),
    source: envKey ? 'env' : (savedKey ? 'firestore' : ''),
    savedInFirestore: Boolean(savedKey)
  };
}

function isPlusCodeText(str) {
  return /^[A-Z0-9]{4,8}\+[A-Z0-9]{2,4}\b/i.test(String(str || '').trim());
}

function stripLeadingPlusCode(str) {
  return String(str || '').replace(/^[A-Z0-9]{4,8}\+[A-Z0-9]{2,4}\s*,?\s*/i, '').trim();
}

function extractIndianPincodeFromText(str) {
  const m = String(str || '').match(/\b([1-9]\d{5})\b/);
  return m ? m[1] : '';
}

function cleanCityName(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+(Division|District|Metropolitan Region)$/i, '')
    .trim();
}

function scoreGeocodeResult(item) {
  if (!item) return -100;
  const types = Array.isArray(item.types) ? item.types : [];
  const addr = String(item.formatted_address || '').trim();
  let score = 0;
  if (types.includes('street_address')) score += 50;
  if (types.includes('premise')) score += 45;
  if (types.includes('subpremise')) score += 40;
  if (types.includes('point_of_interest') || types.includes('establishment')) score += 35;
  if (types.includes('route')) score += 30;
  if (types.includes('sublocality_level_2')) score += 25;
  if (types.includes('sublocality_level_1') || types.includes('sublocality')) score += 20;
  if (types.includes('neighborhood')) score += 15;
  if (types.includes('postal_code')) score -= 10;
  if (types.includes('plus_code')) score -= 80;
  if (isPlusCodeText(addr)) score -= 40;
  if (extractIndianPincodeFromText(addr)) score += 10;
  return score;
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
      if (/^[1-9]\d{5}$/.test(pc)) pincode = pc;
    }
    if (!city) {
      const rawCity = pickComp(comps, 'locality')
        || pickComp(comps, 'postal_town')
        || pickComp(comps, 'administrative_area_level_2')
        || pickComp(comps, 'administrative_area_level_3');
      if (rawCity) city = cleanCityName(rawCity);
    }
    if (!state) state = pickComp(comps, 'administrative_area_level_1');
    if (!premise) {
      premise = [pickComp(comps, 'street_number'), pickComp(comps, 'premise') || pickComp(comps, 'subpremise')].filter(Boolean).join(' ');
    }
    if (!route) route = pickComp(comps, 'route');
    if (!sublocality) {
      sublocality = pickComp(comps, 'sublocality_level_2')
        || pickComp(comps, 'sublocality_level_1')
        || pickComp(comps, 'sublocality')
        || pickComp(comps, 'neighborhood');
    }
  }

  // Fallback pincode extraction from postal_code_prefix or formatted_address across all results
  if (!pincode) {
    for (const item of list) {
      const comps = item && item.address_components;
      const pfx = pickComp(comps, 'postal_code_prefix').replace(/\D/g, '');
      if (/^[1-9]\d{5}$/.test(pfx)) {
        pincode = pfx;
        break;
      }
      const fromAddr = extractIndianPincodeFromText(item && item.formatted_address);
      if (fromAddr) {
        pincode = fromAddr;
        break;
      }
    }
  }

  // Pick best non-Plus-Code formatted address
  const ranked = list.slice().sort((a, b) => scoreGeocodeResult(b) - scoreGeocodeResult(a));
  let formattedRaw = '';
  for (const item of ranked) {
    const cleaned = stripLeadingPlusCode(String((item && item.formatted_address) || '').replace(/,\s*India$/i, '').trim());
    if (cleaned && !isPlusCodeText(cleaned)) {
      formattedRaw = cleaned;
      break;
    }
  }
  if (!formattedRaw) {
    formattedRaw = stripLeadingPlusCode(String((list[0] && list[0].formatted_address) || '').replace(/,\s*India$/i, '').trim());
  }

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

async function fetchGoogleGeocodeJson(url, timeoutMs = 9000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const resp = await fetch(url, {
      signal: ctrl ? ctrl.signal : undefined,
      headers: { Accept: 'application/json' }
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function reverseGeocodeWithGoogleMaps(lat, lng, explicitKey) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
    return { ok: false, configured: false, provider: 'none', error: 'Invalid latitude or longitude.' };
  }

  let apiKey = cleanApiKey(explicitKey);
  let source = explicitKey ? 'override' : '';
  if (!apiKey) {
    const resolved = await getResolvedGoogleMapsKey();
    apiKey = resolved.apiKey;
    source = resolved.source;
  }

  if (!apiKey) {
    return { ok: false, configured: false, provider: 'none', error: 'Google Maps API Key is not configured yet.' };
  }

  const baseUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(numLat)},${encodeURIComponent(numLng)}&region=in&language=en&key=${encodeURIComponent(apiKey)}`;

  try {
    const primary = await fetchGoogleGeocodeJson(baseUrl, 9000);
    const data = primary.data || {};

    if (!primary.ok || (data.status && data.status !== 'OK')) {
      const rawErr = String(data.error_message || '').trim();
      const isRefererBlock = /referer|referrer/i.test(rawErr);
      const friendlyErr = isRefererBlock
        ? 'Google Maps rejected server request due to HTTP Referrer restriction. In Google Cloud Console, set Application Restrictions to "None" (or server IP) for Geocoding API.'
        : (rawErr || `Google Geocoding error (${data.status || primary.status}). Check that Geocoding API is enabled and billing is active.`);
      return {
        ok: false,
        configured: true,
        provider: 'google_maps',
        source,
        status: data.status || String(primary.status),
        error: friendlyErr
      };
    }

    const parsed = parseGoogleGeocodeResults(data.results);

    // Secondary lookup strictly for postal_code if Google's default response omitted a 6-digit Indian pincode
    if (!parsed.pincode) {
      try {
        const pinUrl = `${baseUrl}&result_type=postal_code`;
        const pinRes = await fetchGoogleGeocodeJson(pinUrl, 5000);
        if (pinRes.ok && pinRes.data && pinRes.data.status === 'OK') {
          const pinParsed = parseGoogleGeocodeResults(pinRes.data.results);
          if (pinParsed.pincode) {
            parsed.pincode = pinParsed.pincode;
            if (parsed.addressLine && !parsed.addressLine.includes(pinParsed.pincode)) {
              parsed.addressLine = `${parsed.addressLine} - ${pinParsed.pincode}`;
            }
          }
          if (!parsed.city && pinParsed.city) parsed.city = pinParsed.city;
          if (!parsed.state && pinParsed.state) parsed.state = pinParsed.state;
        }
      } catch (e) {}
    }

    return {
      ok: true,
      configured: true,
      provider: 'google_maps',
      source,
      lat: numLat,
      lng: numLng,
      resultsCount: Array.isArray(data.results) ? data.results.length : 0,
      ...parsed
    };
  } catch (err) {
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

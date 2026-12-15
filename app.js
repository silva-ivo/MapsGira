/* MapsGira: Lisbon bike routes that prefer bike lanes, plus the nearest Gira bike-share stations. */
(() => {
  'use strict';

  // ---------- Settings ----------
  const BROUTER = 'https://brouter.de/brouter';
  const PHOTON = 'https://photon.komoot.io';
  const PROFILE_URL = 'data/bike-lanes.brf';
  const WALK_PROFILE = 'hiking-mountain';
  const WALK_SPEED = 4.5 / 3.6;            // m/s
  const LISBON = [38.7369, -9.1427];
  const BBOX = [-9.50, 38.55, -8.85, 38.95]; // metro area (minLon, minLat, maxLon, maxLat); Lisbon results first
  const RIGOR = [                           // road_penalty for each strictness level
    { p: 1, label: 'Equilibrado' },
    { p: 2, label: 'Mais ciclovias' },
    { p: 4, label: 'Prefere ciclovias' },
    { p: 8, label: 'Muito ciclovias' },
    { p: 25, label: 'Só ciclovias' },
  ];
  const WALK_ONLY_BELOW = 350;              // m in a straight line: not worth picking up a bike

  // ---------- State ----------
  const state = {
    from: null, to: null,                   // {lat, lon, label}
    mode: 'gira',
    rigor: 3,
    active: 'from',
    routeLayers: L.layerGroup(),
    routeBounds: null,
    reqId: 0,
  };

  // ---------- Map ----------
  const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(LISBON, 13);
  // Base maps (none needs an API key). The vector ones (OpenFreeMap) fall back to OSM without WebGL.
  const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  const osmLayer = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR });
  const vector = (style) => () => (L.maplibreGL && window.maplibregl && (!maplibregl.supported || maplibregl.supported())
    ? L.maplibreGL({ style: `https://tiles.openfreemap.org/styles/${style}`, attribution: `<a href="https://openfreemap.org">OpenFreeMap</a> ${OSM_ATTR}` })
    : osmLayer());
  const BASEMAPS = {
    clean: { label: 'Limpo', make: vector('positron') },
    color: { label: 'Colorido', make: vector('liberty') },
    bike: {
      label: 'Ciclismo',
      make: () => L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', { maxZoom: 20, subdomains: 'abc', attribution: `<a href="https://www.cyclosm.org">CyclOSM</a> ${OSM_ATTR}` }),
    },
    sat: {
      label: 'Satélite',
      make: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics' }),
    },
  };
  let baseKey = 'clean', baseLayer = null;
  try { const k = localStorage.getItem('mapsgira.base'); if (BASEMAPS[k]) baseKey = k; } catch (_) {}
  function setBase(k) {
    if (baseLayer) map.removeLayer(baseLayer);
    baseKey = k;
    try { baseLayer = BASEMAPS[k].make(); } catch (_) { baseLayer = osmLayer(); }
    baseLayer.addTo(map);
    document.body.classList.toggle('base-sat', k === 'sat');
    document.querySelectorAll('#layers-menu button').forEach((b) => b.classList.toggle('active', b.dataset.base === k));
    try { localStorage.setItem('mapsgira.base', k); } catch (_) {}
  }
  state.routeLayers.addTo(map);

  const $ = (id) => document.getElementById(id);
  const inFrom = $('in-from'), inTo = $('in-to'), suggest = $('suggest');

  // ---------- Stations ----------
  const stations = (window.GIRA_STATIONS || []).map((s) => ({ ...s, label: `${s.id} · ${s.name}` }));
  const stationLayer = L.layerGroup().addTo(map);
  const BIKE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 20.5A3.5 3.5 0 1 1 5 13.5a3.5 3.5 0 0 1 0 7zm0-1.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm14 1.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm0-1.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12.4 9.3 14.6 12H18v1.5h-4.1l-2.1-2.6-2.1 2.1 2.3 1.7V19h-1.5v-3.6l-3-2.2a1 1 0 0 1-.1-1.5l3.3-3.3a1 1 0 0 1 1.5.1zM15.5 7.5a1.75 1.75 0 1 1 0-3.5 1.75 1.75 0 0 1 0 3.5z"/></svg>';
  const stationIcon = L.divIcon({ className: 'st-wrap', html: `<div class="st-icon">${BIKE_SVG}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  for (const s of stations) {
    L.marker([s.lat, s.lon], { icon: stationIcon, title: s.label, keyboard: false })
      .bindPopup(() => stationPopup(s))
      .addTo(stationLayer);
  }
  function stationPopup(s) {
    const div = document.createElement('div');
    div.innerHTML = `<b>Gira ${esc(s.id)}</b><br>${esc(s.name)}<div class="pop-actions"><button data-a="from">Partir daqui</button><button data-a="to">Ir para aqui</button></div>`;
    div.addEventListener('click', (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      if (!a) return;
      setPoint(a, { lat: s.lat, lon: s.lon, label: `Gira ${s.label}` });
      map.closePopup();
    });
    return div;
  }
  // Hide stations when zoomed far out (less clutter)
  function zoomClass() {
    const z = map.getZoom();
    if (z < 12) map.removeLayer(stationLayer); else if (!map.hasLayer(stationLayer)) map.addLayer(stationLayer);
    map.getContainer().classList.toggle('z-near', z >= 15);
  }
  map.on('zoomend', zoomClass);
  zoomClass();

  // Base map picker
  const layersMenu = $('layers-menu');
  layersMenu.innerHTML = Object.entries(BASEMAPS).map(([k, b]) => `<button type="button" data-base="${k}"><span class="sw sw-${k}"></span>${b.label}</button>`).join('');
  $('btn-layers').addEventListener('click', (e) => { e.stopPropagation(); layersMenu.hidden = !layersMenu.hidden; });
  layersMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-base]'); if (!b) return;
    setBase(b.dataset.base); layersMenu.hidden = true;
  });
  document.addEventListener('click', (e) => { if (!layersMenu.hidden && !layersMenu.contains(e.target)) layersMenu.hidden = true; });
  setBase(baseKey);

  // ---------- Utilities ----------
  function esc(t) { return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function haversine(a, b) {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function nearestStation(p) {
    let best = null, bd = Infinity;
    for (const s of stations) { const d = haversine(p, s); if (d < bd) { bd = d; best = s; } }
    return best;
  }
  function fmtDist(m) { return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`; }
  function fmtTime(s) {
    const min = Math.max(1, Math.round(s / 60));
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
  }
  let toastTimer;
  function toast(msg, ms = 3500) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  function loading(on) { $('loading').hidden = !on; }

  // ---------- Start / destination ----------
  const pinIcon = (cls) => L.divIcon({ className: '', html: `<div class="pin ${cls}"></div>`, iconSize: [22, 22], iconAnchor: [11, 24] });
  const markers = {
    from: L.marker(LISBON, { icon: pinIcon('from'), draggable: true, zIndexOffset: 1000 }),
    to: L.marker(LISBON, { icon: pinIcon('to'), draggable: true, zIndexOffset: 1000 }),
  };
  for (const which of ['from', 'to']) {
    markers[which].on('dragend', () => {
      const ll = markers[which].getLatLng();
      setPoint(which, { lat: ll.lat, lon: ll.lng, label: coordLabel(ll.lat, ll.lng) }, { reverse: true, fit: false });
    });
  }
  function coordLabel(lat, lon) { return `${lat.toFixed(5)}, ${lon.toFixed(5)}`; }

  function setPoint(which, p, opts = {}) {
    state[which] = p;
    const input = which === 'from' ? inFrom : inTo;
    input.value = p ? p.label : '';
    if (p) markers[which].setLatLng([p.lat, p.lon]).addTo(map); else map.removeLayer(markers[which]);
    if (p && opts.reverse) reverseGeocode(which, p);
    if (which === 'from' && p && !state.to) setActive('to');
    writeHash();
    route(opts.fit !== false);
  }
  function setActive(which) {
    state.active = which;
    document.querySelectorAll('.field').forEach((f) => f.classList.toggle('active', f.dataset.which === which));
  }

  // Map tap: fills the active field (the start if it is empty)
  map.on('click', (e) => {
    hideSuggest();
    const which = !state.from ? 'from' : (!state.to ? 'to' : state.active);
    setPoint(which, { lat: e.latlng.lat, lon: e.latlng.lng, label: coordLabel(e.latlng.lat, e.latlng.lng) }, { reverse: true, fit: false });
  });

  async function reverseGeocode(which, p) {
    try {
      const r = await fetch(`${PHOTON}/reverse?lat=${p.lat}&lon=${p.lon}&limit=1`);
      const j = await r.json();
      const f = j.features && j.features[0];
      if (!f || state[which] !== p) return;
      p.label = photonLabel(f.properties).title;
      (which === 'from' ? inFrom : inTo).value = p.label;
      renderSummaryLabels();
    } catch (_) { /* keep the coordinates */ }
  }

  // ---------- Address search ----------
  function photonLabel(pr) {
    const street = [pr.street, pr.housenumber].filter(Boolean).join(' ');
    const title = pr.name || street || pr.district || pr.city || 'Local';
    const subParts = [pr.name && street && street !== pr.name ? street : null, pr.district, pr.city].filter(Boolean);
    return { title, sub: [...new Set(subParts)].join(', ') };
  }
  function norm(t) { return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

  let searchTimer, searchCtl, suggestItems = [], hl = -1;
  function onInput(which) {
    setActive(which);
    const q = (which === 'from' ? inFrom : inTo).value.trim();
    clearTimeout(searchTimer);
    if (q.length < 2) { hideSuggest(); return; }
    searchTimer = setTimeout(() => search(which, q), 300);
  }
  // Pasted coordinates ("38.72, -9.14") or a full Google Maps link (@lat,lon / q=lat,lon / !3dlat!4dlon)
  function parseCoords(q) {
    const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i, /^\s*(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*$/];
    for (const re of pats) {
      const m = q.match(re);
      if (m) { const lat = +m[1], lon = +m[2]; if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon }; }
    }
    return null;
  }
  async function search(which, q) {
    const c = parseCoords(q);
    if (c) { renderSuggest(which, [{ ...c, title: 'Coordenadas', sub: coordLabel(c.lat, c.lon), label: coordLabel(c.lat, c.lon) }]); return; }
    if (/goo\.gl|maps\.app/i.test(q)) {
      renderSuggest(which, [{ hint: true, title: 'Links curtos do Google Maps não dão para ler aqui', sub: 'No Google Maps, carrega sem largar no local e copia as coordenadas (ex.: 38.7369, -9.1427).' }]);
      return;
    }
    const nq = norm(q);
    const st = stations.filter((s) => norm(s.label).includes(nq)).slice(0, 4)
      .map((s) => ({ lat: s.lat, lon: s.lon, title: s.name, sub: `Estação Gira ${s.id}`, label: `Gira ${s.label}`, gira: true }));
    renderSuggest(which, st);
    if (searchCtl) searchCtl.abort();
    searchCtl = new AbortController();
    try {
      const url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&lat=${LISBON[0]}&lon=${LISBON[1]}&bbox=${BBOX.join(',')}&limit=6`;
      const j = await fetch(url, { signal: searchCtl.signal }).then((r) => r.json());
      const places = (j.features || []).map((f) => {
        const { title, sub } = photonLabel(f.properties);
        return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], title, sub, label: sub ? `${title}, ${sub.split(',')[0]}` : title };
      });
      const all = [...st, ...places];
      if (!all.length) all.push({ hint: true, title: 'Não encontrado', sub: 'Tenta a morada, cola as coordenadas do Google Maps (carrega sem largar no local) ou toca no mapa.' });
      renderSuggest(which, all);
    } catch (e) {
      if (e.name !== 'AbortError' && !st.length) toast('Não foi possível pesquisar moradas.');
    }
  }
  function renderSuggest(which, items) {
    suggestItems = items; hl = -1;
    suggest.innerHTML = '';
    if (!items.length) { hideSuggest(); return; }
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.innerHTML = `${it.gira ? '<span class="tag">GIRA</span>' : ''}${esc(it.title)}${it.sub ? `<span class="sub">${esc(it.sub)}</span>` : ''}`;
      if (it.hint) li.classList.add('hint');
      else li.addEventListener('pointerdown', (e) => { e.preventDefault(); pick(which, i); });
      suggest.appendChild(li);
    });
    suggest.hidden = false;
  }
  function pick(which, i) {
    const it = suggestItems[i]; if (!it) return;
    hideSuggest();
    (which === 'from' ? inFrom : inTo).blur();
    setPoint(which, { lat: it.lat, lon: it.lon, label: it.label });
  }
  function hideSuggest() { suggest.hidden = true; suggest.innerHTML = ''; suggestItems = []; }

  for (const [which, input] of [['from', inFrom], ['to', inTo]]) {
    input.addEventListener('input', () => onInput(which));
    input.addEventListener('focus', () => { setActive(which); input.select(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!suggestItems.length) return;
        e.preventDefault();
        hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + suggestItems.length) % suggestItems.length;
        [...suggest.children].forEach((li, i) => li.classList.toggle('hl', i === hl));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (suggestItems.length && !suggestItems[Math.max(0, hl)].hint) pick(which, Math.max(0, hl));
      } else if (e.key === 'Escape') hideSuggest();
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement !== inFrom && document.activeElement !== inTo) {
        hideSuggest();
        const p = state[which]; input.value = p ? p.label : '';
      }
    }, 150));
    input.addEventListener('search', () => { if (!input.value) setPoint(which, null); });
  }

  $('btn-swap').addEventListener('click', () => {
    const a = state.from; state.from = state.to; state.to = a;
    for (const w of ['from', 'to']) {
      const p = state[w];
      (w === 'from' ? inFrom : inTo).value = p ? p.label : '';
      if (p) markers[w].setLatLng([p.lat, p.lon]).addTo(map); else map.removeLayer(markers[w]);
    }
    writeHash(); route(false);
  });

  $('btn-here').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('O browser não dá acesso à localização.'); return; }
    loading(true);
    navigator.geolocation.getCurrentPosition((pos) => {
      loading(false);
      setPoint('from', { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'A minha localização' });
    }, (err) => { loading(false); toast(geoError(err)); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });
  function geoError(err) {
    if (err.code === 1) return 'Sem permissão para a localização. Ativa-a nas definições do browser.';
    if (err.code === 3) return 'A localização demorou demasiado. Tenta outra vez.';
    return 'Não foi possível obter a localização.';
  }

  // ---------- Collapsed panel (once there is a route) ----------
  function compactPanel(on) {
    const ae = document.activeElement;
    const editing = ae && ae !== document.body && $('panel').contains(ae) && ae.id !== 'compact';
    if (on && (editing || !state.from || !state.to)) return;
    document.body.classList.toggle('compact', on);
    if (on) {
      $('c-from').textContent = shortLabel(state.from.label);
      $('c-to').textContent = shortLabel(state.to.label);
      $('c-opts').textContent = `${state.mode === 'gira' ? 'Gira' : 'Bicicleta própria'} · ${RIGOR[state.rigor].label}`;
    }
  }
  function shortLabel(t) { return String(t).split(',')[0]; }
  $('compact').addEventListener('click', () => { compactPanel(false); });

  // ---------- Options ----------
  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.mode = b.dataset.mode;
    document.querySelectorAll('.seg-btn').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-checked', on); });
    writeHash(); route(false);
  }));
  const rigorInput = $('rigor');
  function updateRigorLabel() { $('rigor-label').textContent = RIGOR[state.rigor].label; }
  rigorInput.addEventListener('input', () => { state.rigor = +rigorInput.value; updateRigorLabel(); });
  rigorInput.addEventListener('change', () => { writeHash(); route(false); });
  $('btn-info').addEventListener('click', () => $('info').showModal());

  // ---------- BRouter ----------
  let profileId = null, profilePromise = null;
  async function uploadProfile() {
    const text = window.BIKE_LANES_PROFILE ||
      await fetch(PROFILE_URL).then((r) => { if (!r.ok) throw new Error('perfil'); return r.text(); });
    const res = await fetch(`${BROUTER}/profile`, { method: 'POST', body: text }).then((r) => r.json());
    if (!res.profileid || res.error) throw new Error(res.error || 'Erro ao enviar o perfil');
    profileId = res.profileid;
    try { localStorage.setItem('mapsgira.profile', JSON.stringify({ id: profileId, t: Date.now() })); } catch (_) {}
    return profileId;
  }
  function getProfile() {
    if (profileId) return Promise.resolve(profileId);
    try {
      const c = JSON.parse(localStorage.getItem('mapsgira.profile') || 'null');
      if (c && Date.now() - c.t < 6 * 3600 * 1000) { profileId = c.id; return Promise.resolve(profileId); }
    } catch (_) {}
    if (!profilePromise) profilePromise = uploadProfile().finally(() => { profilePromise = null; });
    return profilePromise;
  }
  async function brouter(a, b, profile, extra = '') {
    const url = `${BROUTER}?lonlats=${a.lon.toFixed(6)},${a.lat.toFixed(6)}|${b.lon.toFixed(6)},${b.lat.toFixed(6)}&profile=${encodeURIComponent(profile)}&alternativeidx=0&format=geojson&timode=2${extra}`;
    const r = await fetch(url);
    const text = await r.text();
    if (!r.ok || text.trim()[0] !== '{') throw new Error(text.trim().slice(0, 200) || `HTTP ${r.status}`);
    return JSON.parse(text).features[0];
  }
  async function routeBike(a, b) {
    const extra = `&profile:road_penalty=${RIGOR[state.rigor].p}`;
    let id = await getProfile();
    try {
      return await brouter(a, b, id, extra);
    } catch (e) {
      // The custom profile may have expired on the server: upload it again and retry.
      if (/profile|perfil|not found|custom/i.test(e.message)) {
        profileId = null; try { localStorage.removeItem('mapsgira.profile'); } catch (_) {}
        id = await getProfile();
        return brouter(a, b, id, extra);
      }
      throw e;
    }
  }
  async function routeWalk(a, b) {
    if (haversine(a, b) < 25) return null;
    const f = await brouter(a, b, WALK_PROFILE);
    const dist = +f.properties['track-length'];
    return { coords: f.geometry.coordinates.map((c) => [c[1], c[0]]), dist, time: dist / WALK_SPEED, hints: parseHints(f) };
  }

  // BRouter turn instructions (requested with timode): [point index, command, exit number, ...]
  function parseHints(f) {
    return (f.properties.voicehints || []).map((v) => ({ idx: v[0], cmd: v[1], exit: v[2] }));
  }

  // Same rule as "is_cycle_infra" in the profile
  function isInfra(tagStr) {
    const t = {};
    for (const kv of tagStr.split(' ')) { const i = kv.indexOf('='); if (i > 0) t[kv.slice(0, i)] = kv.slice(i + 1); }
    const hw = t.highway;
    if (hw === 'cycleway') return true;
    if (['path', 'footway', 'pedestrian', 'track'].includes(hw) && t.bicycle === 'designated') return true;
    if (t.bicycle_road === 'yes') return true;
    if (['track', 'lane', 'opposite_track', 'opposite_lane'].includes(t.cycleway)) return true;
    for (const k of ['cycleway:left', 'cycleway:right', 'cycleway:both']) if (['track', 'lane'].includes(t[k])) return true;
    return false;
  }

  // Split the geometry into "bike lane" / "road" pieces using properties.messages (WayTags per segment)
  function analyseBike(f) {
    const coords = f.geometry.coordinates;
    const msgs = f.properties.messages || [];
    const head = msgs[0] || [];
    const iLon = head.indexOf('Longitude'), iLat = head.indexOf('Latitude'), iDist = head.indexOf('Distance'), iTags = head.indexOf('WayTags');
    const rows = msgs.slice(1).map((m) => ({ lon: +m[iLon], lat: +m[iLat], dist: +m[iDist], infra: isInfra(m[iTags] || '') }));
    const pieces = [];
    let cur = null, k = 0, infraDist = 0, total = 0;
    for (const r of rows) { total += r.dist; if (r.infra) infraDist += r.dist; }
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      const row = rows[Math.min(k, rows.length - 1)];
      const infra = row ? row.infra : false;
      if (!cur || cur.infra !== infra) {
        const prev = cur && cur.pts[cur.pts.length - 1];
        cur = { infra, pts: prev ? [prev] : [] };
        pieces.push(cur);
      }
      cur.pts.push([c[1], c[0]]);
      if (row && Math.round(c[0] * 1e6) === row.lon && Math.round(c[1] * 1e6) === row.lat) k++;
    }
    const dist = +f.properties['track-length'] || total;
    return {
      line: coords.map((c) => [c[1], c[0]]),
      hints: parseHints(f),
      pieces: pieces.filter((p) => p.pts.length > 1),
      dist,
      time: +f.properties['total-time'],
      pct: total ? Math.round((100 * infraDist) / total) : 0,
      infraDist: total ? (infraDist * dist) / total : 0,
    };
  }

  // ---------- Route calculation ----------
  async function route(fit = true) {
    const { from, to } = state;
    state.routeLayers.clearLayers();
    if (!from || !to) { showSheet(false); compactPanel(false); return; }
    const id = ++state.reqId;
    loading(true);
    try {
      let plan;
      if (state.mode === 'gira') {
        const sA = nearestStation(from), sB = nearestStation(to);
        if (sA === sB || haversine(from, to) < WALK_ONLY_BELOW) {
          const w = await routeWalk(from, to);
          plan = { type: 'walk', walk: w };
        } else {
          const [w1, bike, w2] = await Promise.all([routeWalk(from, sA), routeBike(sA, sB), routeWalk(sB, to)]);
          plan = { type: 'gira', sA, sB, w1, w2, bike: analyseBike(bike) };
        }
      } else {
        plan = { type: 'own', bike: analyseBike(await routeBike(from, to)) };
      }
      if (id !== state.reqId) return;
      state.plan = plan;
      compactPanel(true);
      renderSummary(plan);
      drawPlan(plan, fit);
    } catch (e) {
      if (id !== state.reqId) return;
      console.error(e);
      toast(/rate|limit|busy|503|429/i.test(e.message) ? 'O servidor de rotas está ocupado. Tenta daqui a pouco.' : 'Não foi possível calcular o percurso. Verifica a ligação e tenta outra vez.');
      showSheet(false);
    } finally {
      if (id === state.reqId) loading(false);
    }
  }

  function drawPlan(plan, fit) {
    const g = state.routeLayers;
    const all = [];
    const walk = (w) => {
      if (!w) return;
      L.polyline(w.coords, { color: '#5b6b7a', weight: 5, opacity: .9, dashArray: '2 9', lineCap: 'round' }).addTo(g);
      all.push(...w.coords);
    };
    const bike = (b) => {
      for (const p of b.pieces) {
        L.polyline(p.pts, { color: '#fff', weight: 9, opacity: .9 }).addTo(g);
        all.push(...p.pts);
      }
      for (const p of b.pieces) L.polyline(p.pts, { color: p.infra ? '#12a150' : '#f08c00', weight: 6, opacity: 1 }).addTo(g);
    };
    if (plan.type === 'walk') walk(plan.walk);
    if (plan.type === 'gira') { walk(plan.w1); walk(plan.w2); bike(plan.bike); }
    if (plan.type === 'own') bike(plan.bike);
    if (plan.type === 'gira') {
      for (const [s, n] of [[plan.sA, 'A'], [plan.sB, 'B']]) {
        L.marker([s.lat, s.lon], {
          icon: L.divIcon({ className: '', html: `<div class="st-icon sel">${n}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
          zIndexOffset: 900,
        }).bindPopup(() => stationPopup(s)).addTo(g);
      }
    }
    all.push([state.from.lat, state.from.lon], [state.to.lat, state.to.lon]);
    state.routeBounds = L.latLngBounds(all);
    if (fit) fitRoute();
  }
  function fitRoute() {
    if (!state.routeBounds) return;
    const top = $('panel').getBoundingClientRect().bottom + 10;
    const sheetH = $('sheet').hidden ? 20 : $('sheet').offsetHeight + 10;
    const wide = window.innerWidth >= 900;
    map.fitBounds(state.routeBounds, {
      paddingTopLeft: [wide ? 440 : 20, wide ? 20 : top],
      paddingBottomRight: [20, wide ? 20 : sheetH],
      maxZoom: 17,
    });
  }

  // ---------- Open in other apps ----------
  // Points along the line at fractions of its length (to nudge Google Maps onto our route)
  function pointsAlong(line, fracs) {
    const seg = [0];
    for (let i = 1; i < line.length; i++) seg.push(seg[i - 1] + haversine({ lat: line[i - 1][0], lon: line[i - 1][1] }, { lat: line[i][0], lon: line[i][1] }));
    const total = seg[seg.length - 1];
    return fracs.map((f) => { const d = f * total; let i = seg.findIndex((s) => s >= d); if (i < 0) i = line.length - 1; return line[i]; });
  }
  const ll = (p) => (Array.isArray(p) ? `${p[0].toFixed(6)},${p[1].toFixed(6)}` : `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`);
  // Google Maps accepts up to 3 waypoints in mobile browsers; use 3 so it works everywhere.
  function gmapsUrl(a, b, mode, line) {
    let u = `https://www.google.com/maps/dir/?api=1&origin=${ll(a)}&destination=${ll(b)}&travelmode=${mode}`;
    if (line && line.length > 10) u += `&waypoints=${encodeURIComponent(pointsAlong(line, [0.25, 0.5, 0.75]).map(ll).join('|'))}`;
    return u;
  }
  function downloadGpx() {
    const plan = state.plan; if (!plan) return;
    const trk = (name, pts) => `<trk><name>${esc(name)}</name><trkseg>${pts.map((p) => `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}"/>`).join('')}</trkseg></trk>`;
    const parts = [];
    if (plan.type === 'walk' && plan.walk) parts.push(trk('A pé', plan.walk.coords));
    if (plan.w1) parts.push(trk('A pé até à estação', plan.w1.coords));
    if (plan.bike) parts.push(trk('Bicicleta', plan.bike.line));
    if (plan.w2) parts.push(trk('A pé até ao destino', plan.w2.coords));
    const wpt = (p, n) => `<wpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><name>${esc(n)}</name></wpt>`;
    const w = [wpt(state.from, 'Partida'), wpt(state.to, 'Destino')];
    if (plan.sA) w.push(wpt(plan.sA, `Gira ${plan.sA.label}`), wpt(plan.sB, `Gira ${plan.sB.label}`));
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MapsGira" xmlns="http://www.topografix.com/GPX/1/1">${w.join('')}${parts.join('')}</gpx>\n`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
    a.download = 'mapsgira-percurso.gpx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function exportHtml(plan) {
    const btn = (href, txt) => `<a class="ext-btn" href="${esc(href)}" target="_blank" rel="noopener">${txt}</a>`;
    let h = '<div class="export">';
    if (plan.type === 'walk') h += btn(gmapsUrl(state.from, state.to, 'walking'), 'Google Maps a pé');
    if (plan.type === 'gira') {
      if (plan.w1) h += btn(gmapsUrl(state.from, plan.sA, 'walking'), '1 · A pé até à estação');
      h += btn(gmapsUrl(plan.sA, plan.sB, 'bicycling', plan.bike.line), `${plan.w1 ? '2' : '1'} · Bicicleta no Google Maps`);
      if (plan.w2) h += btn(gmapsUrl(plan.sB, state.to, 'walking'), `${plan.w1 ? '3' : '2'} · A pé até ao destino`);
    }
    if (plan.type === 'own') h += btn(gmapsUrl(state.from, state.to, 'bicycling', plan.bike.line), 'Bicicleta no Google Maps');
    h += '<button class="ext-btn gpx" data-gpx="1">Descarregar GPX (traçado exato)</button></div>';
    if (plan.type !== 'walk') h += '<p class="note">O Google Maps recalcula a rota à sua maneira: passa por 3 pontos do nosso percurso mas pode usar outras ruas entre eles. Para seguir o traçado exato, abre o GPX numa app como OsmAnd, Organic Maps ou Komoot.</p>';
    return h;
  }
  $('summary').addEventListener('click', (e) => { if (e.target.closest('[data-gpx]')) downloadGpx(); });

  // ---------- Summary ----------
  function renderSummary(plan) {
    const el = $('summary');
    let dist = 0, time = 0, html = '';
    const stepWalk = (w, to) => w ? `<li><span class="ico">🚶</span><div class="txt">A pé até <b>${esc(to)}</b><div class="meta">${fmtDist(w.dist)} · ${fmtTime(w.time)}</div></div></li>` : '';
    if (plan.type === 'walk') {
      const w = plan.walk || { dist: haversine(state.from, state.to), time: haversine(state.from, state.to) / WALK_SPEED };
      dist = w.dist; time = w.time;
      html = `<div class="totals"><span class="big">${fmtTime(time)}</span><span class="muted">${fmtDist(dist)} a pé</span></div>
        ${navStartHtml()}
        <div class="details"><p class="note">É tão perto que não compensa ir buscar uma Gira (a estação mais próxima é a mesma nos dois lados ou a distância é curta).</p>${exportHtml(plan)}</div>`;
    } else {
      const b = plan.bike;
      const w1 = plan.w1, w2 = plan.w2;
      dist = b.dist + (w1 ? w1.dist : 0) + (w2 ? w2.dist : 0);
      time = b.time + (w1 ? w1.time : 0) + (w2 ? w2.time : 0);
      const walkTotal = (w1 ? w1.dist : 0) + (w2 ? w2.dist : 0);
      html = `<div class="totals"><span class="big">${fmtTime(time)}</span><span class="muted">${fmtDist(dist)}${walkTotal ? ` · ${fmtDist(walkTotal)} a pé` : ''}</span></div>
        <div class="bar" aria-hidden="true"><span style="width:${b.pct}%"></span></div>
        <div class="pct"><b>${b.pct}% em ciclovia</b> no troço de bicicleta (${fmtDist(b.infraDist)} de ${fmtDist(b.dist)})</div>
        ${navStartHtml()}
        <div class="details"><ol class="steps">`;
      if (plan.type === 'gira') {
        html += stepWalk(w1, `Gira ${plan.sA.id} · ${plan.sA.name}`) ||
          `<li><span class="ico">🚶</span><div class="txt">Começa na estação <b>Gira ${esc(plan.sA.id)} · ${esc(plan.sA.name)}</b></div></li>`;
        html += `<li><span class="ico bike">🚲</span><div class="txt">De bicicleta até <b>Gira ${esc(plan.sB.id)} · ${esc(plan.sB.name)}</b><div class="meta">${fmtDist(b.dist)} · ${fmtTime(b.time)} · ${b.pct}% ciclovia</div></div></li>`;
        html += stepWalk(w2, 'ao destino') ||
          `<li><span class="ico">🏁</span><div class="txt">Chegas ao destino</div></li>`;
      } else {
        html += `<li><span class="ico bike">🚲</span><div class="txt">De bicicleta até ao destino<div class="meta">${fmtDist(b.dist)} · ${fmtTime(b.time)} · ${b.pct}% ciclovia</div></div></li>`;
      }
      html += `</ol>
        <div class="legend"><span><i class="l-infra"></i>Ciclovia</span><span><i class="l-road"></i>Rua</span>${plan.type === 'gira' ? '<span><i class="l-walk"></i>A pé</span>' : ''}</div>
        ${exportHtml(plan)}
        ${plan.type === 'gira' ? '<p class="note">Disponibilidade de bicicletas e docas não incluída: confirma na app Gira antes de sair.</p>' : ''}
        </div>`;
    }
    el.innerHTML = html;
    // On phones start collapsed (totals only) so the map stays visible
    if (!$('sheet').dataset.touched) $('sheet').classList.toggle('collapsed', window.innerWidth < 900);
    showSheet(true);
  }
  function renderSummaryLabels() { /* start/destination labels only appear in the inputs */ }

  function showSheet(on) {
    const sh = $('sheet');
    sh.hidden = !on;
    document.body.classList.toggle('has-sheet', on);
    if (on) document.body.style.setProperty('--sheet-h', `${sh.offsetHeight}px`);
  }
  function toggleSheet() {
    const sh = $('sheet');
    sh.dataset.touched = '1';
    sh.classList.toggle('collapsed');
    document.body.style.setProperty('--sheet-h', `${sh.offsetHeight}px`);
  }
  $('sheet-toggle').addEventListener('click', toggleSheet);
  $('summary').addEventListener('click', (e) => { if (e.target.closest('.totals, .bar, .pct')) toggleSheet(); });

  // ---------- Live position ----------
  const track = { watch: null, marker: null, circle: null, follow: false, wake: null, last: null };
  const btnTrack = $('btn-track');
  btnTrack.addEventListener('click', () => {
    // During navigation the button only re-centres (it never turns location off)
    if (nav.active && (track.watch !== null || nav.sim)) { track.follow = true; nav.camZoom = null; btnTrack.classList.add('following'); return; }
    if (track.watch === null) startTracking();
    else if (!track.follow) { track.follow = true; btnTrack.classList.add('following'); if (track.last) map.setView(track.last, Math.max(map.getZoom(), 16)); }
    else stopTracking();
  });
  map.on('dragstart', () => { if (track.follow) { track.follow = false; btnTrack.classList.remove('following'); } });

  function startTracking() {
    if (!navigator.geolocation) { toast('O browser não dá acesso à localização.'); return; }
    track.follow = true;
    btnTrack.setAttribute('aria-pressed', 'true');
    btnTrack.classList.add('following');
    track.watch = navigator.geolocation.watchPosition(onPosition, (err) => { toast(geoError(err)); stopTracking(); },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    requestWakeLock();
    toast('Posição ao vivo ligada. Toca outra vez para centrar; uma terceira vez desliga.');
  }
  function stopTracking() {
    if (track.watch !== null) navigator.geolocation.clearWatch(track.watch);
    track.watch = null; track.follow = false; track.last = null;
    btnTrack.setAttribute('aria-pressed', 'false'); btnTrack.classList.remove('following');
    if (track.marker) { map.removeLayer(track.marker); map.removeLayer(track.circle); track.marker = track.circle = null; }
    if (track.wake) { track.wake.release().catch(() => {}); track.wake = null; }
  }
  function onPosition(pos) {
    const ll = [pos.coords.latitude, pos.coords.longitude];
    const first = !track.last;
    track.last = ll;
    if (!track.marker) {
      track.circle = L.circle(ll, { radius: pos.coords.accuracy, color: '#1c7ed6', weight: 1, fillOpacity: .12, interactive: false }).addTo(map);
      track.marker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 2000 }).addTo(map);
    } else {
      track.marker.setLatLng(ll);
      track.circle.setLatLng(ll).setRadius(pos.coords.accuracy);
    }
    if (track.follow && !nav.active) map.setView(ll, first ? Math.max(map.getZoom(), 16) : map.getZoom(), { animate: !first });
    if (nav.active) navUpdate(pos);
  }
  // Keep the screen on while live position is active (where the browser allows it)
  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) track.wake = await navigator.wakeLock.request('screen'); } catch (_) {}
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && track.watch !== null && !track.wake) requestWakeLock();
    if (document.visibilityState === 'hidden') track.wake = null;
  });

  // ---------- Navigation ----------
  const NAV_TEXT = {
    1: 'Segue em frente', 2: 'Vira à esquerda', 3: 'Vira ligeiramente à esquerda', 4: 'Vira bem à esquerda',
    5: 'Vira à direita', 6: 'Vira ligeiramente à direita', 7: 'Vira bem à direita',
    8: 'Mantém-te à esquerda', 9: 'Mantém-te à direita', 10: 'Faz inversão de marcha', 11: 'Faz inversão de marcha',
    12: 'Faz inversão de marcha', 17: 'Sai à esquerda', 18: 'Sai à direita',
  };
  const NAV_ICON = { 1: '↑', 2: '←', 3: '↖', 4: '↙', 5: '→', 6: '↗', 7: '↘', 8: '↖', 9: '↗', 10: '↶', 11: '↶', 12: '↷', 14: '⟳', 15: '⟲', 17: '↖', 18: '↗' };
  const ORD = ['', 'primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'sexta', 'sétima', 'oitava'];
  function hintText(h) {
    if (h.cmd === 14 || h.cmd === 15) return h.exit ? `Na rotunda, sai na ${ORD[h.exit] || `${h.exit}.ª`} saída` : 'Entra na rotunda';
    return NAV_TEXT[h.cmd] || 'Segue';
  }

  const SIM = new URLSearchParams(location.search).has('sim');
  const nav = { active: false, legs: [], i: 0, off: 0, lastReroute: 0, rerouting: false, spoken: new Set(), voice: true, sim: null };
  try { nav.voice = localStorage.getItem('mapsgira.voice') !== '0'; } catch (_) {}

  function navStartHtml() {
    return `<button class="primary nav-start" data-nav="start">▶ Iniciar navegação${SIM ? ' (simulação)' : ''}</button>`;
  }
  $('summary').addEventListener('click', (e) => { if (e.target.closest('[data-nav="start"]')) startNav(); });

  // Cumulative distances along a line [[lat, lon], ...]
  function prepLeg(leg) {
    leg.cum = [0];
    for (let i = 1; i < leg.line.length; i++) {
      leg.cum.push(leg.cum[i - 1] + haversine({ lat: leg.line[i - 1][0], lon: leg.line[i - 1][1] }, { lat: leg.line[i][0], lon: leg.line[i][1] }));
    }
    leg.total = leg.cum[leg.cum.length - 1] || 0;
    leg.seg = 0;
    return leg;
  }
  function buildLegs(plan) {
    const legs = [];
    const fin = { msg: 'Chegaste ao destino.' };
    if (plan.type === 'walk') {
      if (plan.walk) legs.push({ type: 'walk', line: plan.walk.coords, hints: plan.walk.hints, key: 'walk', to: state.to, end: fin });
    } else if (plan.type === 'own') {
      legs.push({ type: 'bike', line: plan.bike.line, hints: plan.bike.hints, key: 'bike', to: state.to, end: fin, speed: plan.bike.dist / plan.bike.time });
    } else {
      if (plan.w1) legs.push({ type: 'walk', line: plan.w1.coords, hints: plan.w1.hints, key: 'w1', to: plan.sA, end: { msg: `Chegaste à estação Gira ${plan.sA.id}. Levanta uma bicicleta.` } });
      legs.push({ type: 'bike', line: plan.bike.line, hints: plan.bike.hints, key: 'bike', to: plan.sB, end: { msg: plan.w2 ? `Deixa a bicicleta na estação Gira ${plan.sB.id}. Depois segue a pé.` : `Deixa a bicicleta na estação Gira ${plan.sB.id}. Chegaste.` }, speed: plan.bike.dist / plan.bike.time });
      if (plan.w2) legs.push({ type: 'walk', line: plan.w2.coords, hints: plan.w2.hints, key: 'w2', to: state.to, end: fin });
    }
    return legs.filter((l) => l.line && l.line.length > 1).map(prepLeg);
  }
  const legSpeed = (leg) => (leg.type === 'walk' ? WALK_SPEED : (leg.speed || 4));

  // Project p onto the leg's line (search near the last segment; if far away, the whole line)
  function snap(leg, p) {
    const cosLat = Math.cos(p.lat * Math.PI / 180);
    const xy = (q) => [(q[1] - p.lon) * 111320 * cosLat, (q[0] - p.lat) * 110540];
    const search = (from, to) => {
      let best = { d: Infinity };
      for (let i = Math.max(0, from); i < Math.min(leg.line.length - 1, to); i++) {
        const [ax, ay] = xy(leg.line[i]), [bx, by] = xy(leg.line[i + 1]);
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best.d) best = { d, i, along: leg.cum[i] + t * (leg.cum[i + 1] - leg.cum[i]) };
      }
      return best;
    };
    let s = search(leg.seg - 3, leg.seg + 60);
    if (s.d > 50) { const all = search(0, leg.line.length); if (all.d < s.d) s = all; }
    if (s.i !== undefined) leg.seg = s.i;
    return s;
  }

  function speak(text) {
    if (!nav.voice || !('speechSynthesis' in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-PT';
      const v = speechSynthesis.getVoices().find((x) => x.lang === 'pt-PT') || speechSynthesis.getVoices().find((x) => /^pt/.test(x.lang));
      if (v) u.voice = v;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (_) {}
  }
  function roundDist(m) { return m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} quilómetros` : `${Math.max(10, Math.round(m / 10) * 10)} metros`; }

  function startNav() {
    if (!state.plan) return;
    nav.legs = buildLegs(state.plan);
    if (!nav.legs.length) { toast('Não há percurso para seguir.'); return; }
    nav.active = true; nav.i = 0; nav.off = 0; nav.spoken.clear(); nav.camZoom = null; nav.camCount = 0;
    document.body.classList.add('navigating');
    $('nav-voice').textContent = nav.voice ? '🔊' : '🔇';
    $('nav-3d').hidden = !has3d();
    set3d(view3d.on);
    showLegStart();
    speak('Navegação iniciada.');
    if (SIM) startSim();
    else if (track.watch === null) startTracking();
    else { track.follow = true; btnTrack.classList.add('following'); if (track.last) map.setView(track.last, 17); }
    if (track.last) map.setView(track.last, 17);
  }
  function stopNav(msg) {
    nav.active = false;
    stopSim();
    document.body.classList.remove('navigating', 'nav3d');
    if (msg) toast(msg);
    setTimeout(fitRoute, 50);
  }
  $('nav-stop').addEventListener('click', () => stopNav());
  $('nav-voice').addEventListener('click', () => {
    nav.voice = !nav.voice;
    $('nav-voice').textContent = nav.voice ? '🔊' : '🔇';
    try { localStorage.setItem('mapsgira.voice', nav.voice ? '1' : '0'); } catch (_) {}
    if (!nav.voice && 'speechSynthesis' in window) speechSynthesis.cancel();
  });

  function setBanner(icon, text, dist, sub) {
    $('nav-icon').textContent = icon;
    $('nav-text').textContent = text;
    $('nav-dist').textContent = dist == null ? '' : fmtDist(dist);
    $('nav-sub').textContent = sub || '';
  }
  function showLegStart() {
    const leg = nav.legs[nav.i];
    const what = leg.type === 'walk' ? '🚶 A pé' : '🚲 De bicicleta';
    const to = leg.to && leg.to.id ? `estação Gira ${leg.to.id}` : 'destino';
    setBanner(leg.type === 'walk' ? '🚶' : '🚲', `${what} até ${to}`, leg.total, 'À espera da tua posição…');
    updateNavBar(leg.total);
  }
  function updateNavBar(legRemaining) {
    let dist = legRemaining, time = legRemaining / legSpeed(nav.legs[nav.i]);
    for (let k = nav.i + 1; k < nav.legs.length; k++) { dist += nav.legs[k].total; time += nav.legs[k].total / legSpeed(nav.legs[k]); }
    $('nav-remaining').textContent = `${fmtTime(time)} · ${fmtDist(dist)}`;
    const leg = nav.legs[nav.i];
    $('nav-leg').textContent = nav.legs.length > 1 ? `Etapa ${nav.i + 1} de ${nav.legs.length} · ${leg.type === 'walk' ? 'a pé' : 'bicicleta'}` : '';
  }

  // ---------- 3D navigation view ----------
  // A separate MapLibre map, tilted and turned to the direction of travel, shown only while navigating.
  // Leaflet cannot tilt or rotate, so the planning map stays in Leaflet and this one takes over on top.
  const view3d = { map: null, ready: false, marker: null, on: true, lastBearing: 0 };
  try { view3d.on = localStorage.getItem('mapsgira.3d') !== '0'; } catch (_) {}
  const has3d = () => !!(window.maplibregl && (!maplibregl.supported || maplibregl.supported()));
  const toLonLat = (pts) => pts.map((q) => [q[1], q[0]]);
  function routeGeoJSON() {
    const plan = state.plan, f = [];
    const add = (kind, pts) => { if (pts && pts.length > 1) f.push({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: toLonLat(pts) } }); };
    if (plan) {
      if (plan.walk) add('walk', plan.walk.coords);
      if (plan.w1) add('walk', plan.w1.coords);
      if (plan.w2) add('walk', plan.w2.coords);
      if (plan.bike) for (const p of plan.bike.pieces) add(p.infra ? 'infra' : 'road', p.pts);
    }
    return { type: 'FeatureCollection', features: f };
  }
  function stationsGeoJSON() {
    const plan = state.plan, f = [];
    if (plan && plan.sA) for (const [s, n] of [[plan.sA, 'A'], [plan.sB, 'B']]) f.push({ type: 'Feature', properties: { n }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    if (state.to) f.push({ type: 'Feature', properties: { n: '🏁' }, geometry: { type: 'Point', coordinates: [state.to.lon, state.to.lat] } });
    return { type: 'FeatureCollection', features: f };
  }
  function ensure3d(centre) {
    if (view3d.map) { view3d.map.resize(); return view3d.map; }
    const m = new maplibregl.Map({
      container: 'map3d', style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [centre.lon, centre.lat], zoom: 17, pitch: 60, bearing: 0, maxPitch: 70,
      attributionControl: { compact: true },
    });
    m.on('load', () => {
      m.addSource('route', { type: 'geojson', data: routeGeoJSON() });
      m.addSource('marks', { type: 'geojson', data: stationsGeoJSON() });
      m.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ['!=', ['get', 'kind'], 'walk'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 7, 18, 16] } });
      m.addLayer({ id: 'route-bike', type: 'line', source: 'route', filter: ['!=', ['get', 'kind'], 'walk'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 'kind'], 'infra', '#12a150', '#f08c00'], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4, 18, 10] } });
      m.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'walk'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#5b6b7a', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 7], 'line-dasharray': [0.5, 2] } });
      m.addLayer({ id: 'marks', type: 'circle', source: 'marks', paint: { 'circle-radius': 11, 'circle-color': '#0f7b4b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'map' } });
      m.addLayer({ id: 'marks-label', type: 'symbol', source: 'marks', layout: { 'text-field': ['get', 'n'], 'text-size': 13, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
      // See-through buildings so they never hide the route
      if (m.getLayer('building-3d')) m.setPaintProperty('building-3d', 'fill-extrusion-opacity', 0.45);
      view3d.ready = true;
    });
    // Dragging or rotating by hand stops following, as on the flat map
    const stopFollow = (e) => { if (e.originalEvent && track.follow) { track.follow = false; btnTrack.classList.remove('following'); } };
    m.on('dragstart', stopFollow); m.on('rotatestart', stopFollow); m.on('pitchstart', stopFollow);
    const el = document.createElement('div'); el.className = 'me-arrow';
    view3d.marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([centre.lon, centre.lat]).addTo(m);
    view3d.map = m;
    return m;
  }
  function refresh3dRoute() {
    if (!view3d.ready) return;
    view3d.map.getSource('route').setData(routeGeoJSON());
    view3d.map.getSource('marks').setData(stationsGeoJSON());
  }
  function set3d(on) {
    view3d.on = on && has3d();
    try { localStorage.setItem('mapsgira.3d', view3d.on ? '1' : '0'); } catch (_) {}
    $('nav-3d').textContent = view3d.on ? '2D' : '3D';
    document.body.classList.toggle('nav3d', nav.active && view3d.on);
    if (nav.active && view3d.on) {
      const c = track.last ? { lat: track.last[0], lon: track.last[1] } : state.from;
      ensure3d(c); refresh3dRoute();
    }
    nav.camZoom = null;
  }
  $('nav-3d').addEventListener('click', () => set3d(!view3d.on));
  function bearingTo(a, b) {
    const t = Math.PI / 180, y = Math.sin((b.lon - a.lon) * t) * Math.cos(b.lat * t);
    const x = Math.cos(a.lat * t) * Math.sin(b.lat * t) - Math.sin(a.lat * t) * Math.cos(b.lat * t) * Math.cos((b.lon - a.lon) * t);
    return (Math.atan2(y, x) / t + 360) % 360;
  }
  function camera3d(p, leg, along, zoom) {
    const m = view3d.map; if (!m) return;
    view3d.marker.setLngLat([p.lon, p.lat]);
    // Face the direction of the route a little ahead (smooths out GPS jitter)
    let bearing = view3d.lastBearing;
    if (leg) {
      const q = pointAt(leg, Math.min(leg.total, along + 35));
      if (haversine(p, { lat: q[0], lon: q[1] }) > 5) bearing = bearingTo(p, { lat: q[0], lon: q[1] });
    }
    view3d.lastBearing = bearing;
    view3d.marker.setRotation(bearing);
    if (!track.follow) return;
    m.easeTo({ center: [p.lon, p.lat], zoom: zoom + 0.6, bearing, pitch: 60, duration: 900, padding: { top: Math.round(m.getContainer().clientHeight * 0.45), bottom: 0, left: 0, right: 0 } });
  }

  // Navigation camera (like Google Maps): zoom in when a manoeuvre is close, zoom out on long
  // stretches, and keep the map centred a little ahead of you along the route.
  const CAM_ZOOM = [[60, 18], [200, 17], [500, 16], [Infinity, 15]];
  function navCamera(p, leg, along, distToTurn) {
    if (!track.follow) return;
    let z = CAM_ZOOM.find(([d]) => distToTurn < d)[1];
    if (leg.type === 'walk') z = Math.min(18, z + 1);
    // Zoom in at once when a turn gets close; zoom out only after 3 readings in a row want it (no flicker)
    if (nav.camZoom == null || z > nav.camZoom) { nav.camZoom = z; nav.camCount = 0; }
    else if (z < nav.camZoom) {
      nav.camCount = nav.camWant === z ? (nav.camCount || 0) + 1 : 1;
      nav.camWant = z;
      if (nav.camCount >= 3) { nav.camZoom = z; nav.camCount = 0; }
    } else nav.camCount = 0;
    const zoom = nav.camZoom;
    if (view3d.on && view3d.map && document.body.classList.contains('nav3d')) { camera3d(p, leg, along, zoom); return; }
    // Look ahead about a quarter of the screen height along the route
    const metresPerPx = 156543.03 * Math.cos(p.lat * Math.PI / 180) / 2 ** zoom;
    const ahead = pointAt(leg, Math.min(leg.total, along + metresPerPx * map.getSize().y * 0.22));
    const centre = [(p.lat + ahead[0]) / 2, (p.lon + ahead[1]) / 2];
    map.setView(centre, zoom, { animate: true, duration: 0.6 });
  }

  function navUpdate(pos) {
    const leg = nav.legs[nav.i];
    if (!leg) return;
    const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
    const acc = pos.coords.accuracy || 20;
    const s = snap(leg, p);
    const remaining = Math.max(0, leg.total - s.along);

    // Reached the end of the leg
    if (remaining < 20 || (leg.to && haversine(p, leg.to) < 15)) {
      speak(leg.end.msg);
      toast(leg.end.msg, 6000);
      if (nav.i < nav.legs.length - 1) { nav.i++; nav.off = 0; showLegStart(); }
      else { setBanner('🏁', 'Chegaste ao destino', null, ''); updateNavBar(0); setTimeout(() => stopNav(), 4000); nav.active = false; }
      return;
    }

    // Off route: 3 readings in a row away from the line → recalculate
    const limit = 35 + Math.min(acc, 30);
    if (s.d > limit) {
      nav.off++;
      setBanner('⚠️', 'Fora da rota', s.d, nav.off >= 3 ? 'A recalcular…' : 'Volta ao percurso ou espera pelo recálculo');
      if (nav.off >= 3 && !nav.rerouting && Date.now() - nav.lastReroute > 15000) reroute(p);
      updateNavBar(remaining);
      if (document.body.classList.contains('nav3d')) camera3d(p, null, 0, 17);
      else if (track.follow) map.setView([p.lat, p.lon], 17, { animate: true });
      return;
    }
    nav.off = 0;

    // Next manoeuvre
    const next = leg.hints.find((h) => h.cmd !== 1 && leg.cum[Math.min(h.idx, leg.cum.length - 1)] > s.along + 3);
    const subTo = leg.to && leg.to.id ? `até à estação Gira ${leg.to.id}` : 'até ao destino';
    const turnDist = next ? leg.cum[Math.min(next.idx, leg.cum.length - 1)] - s.along : remaining;
    navCamera(p, leg, s.along, turnDist);
    if (next) {
      const d = turnDist;
      const text = hintText(next);
      setBanner(NAV_ICON[next.cmd] || '↑', text, d, `${fmtDist(remaining)} ${subTo}`);
      const far = leg.type === 'walk' ? 80 : 180, near = leg.type === 'walk' ? 15 : 35;
      const key = `${nav.i}:${next.idx}`;
      if (d <= near && !nav.spoken.has(`${key}:n`)) { nav.spoken.add(`${key}:n`); nav.spoken.add(`${key}:f`); speak(text); }
      else if (d <= far && d > near * 2 && !nav.spoken.has(`${key}:f`)) { nav.spoken.add(`${key}:f`); speak(`Daqui a ${roundDist(d)}, ${text.charAt(0).toLowerCase()}${text.slice(1)}.`); }
    } else {
      setBanner('🏁', leg.to && leg.to.id ? `Segue até à estação Gira ${leg.to.id}` : 'Segue até ao destino', remaining, leg.to && leg.to.name ? leg.to.name : '');
    }
    updateNavBar(remaining);
  }

  // Recalculate the current leg from the current position
  async function reroute(p) {
    const leg = nav.legs[nav.i];
    nav.rerouting = true; nav.lastReroute = Date.now();
    speak('A recalcular.');
    try {
      const plan = state.plan;
      if (leg.type === 'walk') {
        const w = await routeWalk(p, leg.to);
        if (!w) throw new Error('too close');
        plan[leg.key === 'walk' ? 'walk' : leg.key] = w;
        Object.assign(leg, { line: w.coords, hints: w.hints });
      } else {
        const b = analyseBike(await routeBike(p, leg.to));
        plan.bike = b;
        Object.assign(leg, { line: b.line, hints: b.hints, speed: b.dist / b.time });
      }
      prepLeg(leg);
      nav.off = 0;
      drawPlan(plan, false);
      refresh3dRoute();
      if (nav.sim) nav.sim.reset();
    } catch (e) {
      console.error(e);
      toast('Não foi possível recalcular. Volta ao percurso.');
    } finally {
      nav.rerouting = false;
    }
  }

  // ---------- Simulation (open the page with ?sim in the address) ----------
  // Moves along the route by itself to test on a computer. ?sim=10 runs 10x faster; ?sim&detour forces a detour on the bike leg.
  function startSim() {
    const params = new URLSearchParams(location.search);
    const mult = +params.get('sim') || 5;
    const detour = params.has('detour') || params.has('desvio');
    let legIdx = -1, along = 0, detoured = false, detourLeft = 0;
    track.follow = true; btnTrack.setAttribute('aria-pressed', 'true'); btnTrack.classList.add('following');
    const sim = {
      reset() { along = 0; legIdx = nav.i; },
      timer: setInterval(() => {
        if (!nav.active) return;
        const leg = nav.legs[nav.i];
        if (legIdx !== nav.i) { legIdx = nav.i; along = 0; }
        along += legSpeed(leg) * mult;
        let pt = pointAt(leg, Math.min(along, leg.total));
        if (detour && !detoured && leg.type === 'bike' && along > leg.total * 0.4) { detoured = true; detourLeft = 4; }
        if (detourLeft > 0) { detourLeft--; pt = [pt[0] + 0.0008, pt[1] + 0.0008]; along -= legSpeed(leg) * mult; }
        onPosition({ coords: { latitude: pt[0], longitude: pt[1], accuracy: 8 } });
      }, 1000),
    };
    nav.sim = sim;
  }
  function stopSim() { if (nav.sim) { clearInterval(nav.sim.timer); nav.sim = null; } }
  function pointAt(leg, d) {
    let i = leg.cum.findIndex((c) => c >= d);
    if (i <= 0) return leg.line[Math.max(0, i)];
    const t = (d - leg.cum[i - 1]) / ((leg.cum[i] - leg.cum[i - 1]) || 1);
    const a = leg.line[i - 1], b = leg.line[i];
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
  if (SIM) window.__mapsgiraNav = { nav, navUpdate, onPosition: (lat, lon, acc = 8) => onPosition({ coords: { latitude: lat, longitude: lon, accuracy: acc } }) };

  // ---------- State in the URL (#) to share/bookmark ----------
  function writeHash() {
    const parts = [];
    const enc = (p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${encodeURIComponent(p.label)}`;
    if (state.from) parts.push(`from=${enc(state.from)}`);
    if (state.to) parts.push(`to=${enc(state.to)}`);
    if (state.mode !== 'gira') parts.push('bike=own');
    if (state.rigor !== 3) parts.push(`rigor=${state.rigor}`);
    history.replaceState(null, '', parts.length ? `#${parts.join('&')}` : location.pathname + location.search);
  }
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const dec = (v) => {
      if (!v) return null;
      const [lat, lon, ...rest] = v.split(',');
      if (isNaN(+lat) || isNaN(+lon)) return null;
      return { lat: +lat, lon: +lon, label: decodeURIComponent(rest.join(',')) || coordLabel(+lat, +lon) };
    };
    state.from = dec(h.get('from') || h.get('de'));
    state.to = dec(h.get('to') || h.get('para'));
    if (h.get('bike') === 'own' || h.get('bici') === 'propria') state.mode = 'own';
    const r = +h.get('rigor'); if (h.has('rigor') && r >= 0 && r < RIGOR.length) state.rigor = r;
  }

  // ---------- Install as an app (PWA) ----------
  // The service worker needs https (or localhost); on file:// the page simply runs without it.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    // Android/desktop Chrome: show our own "Instalar app" button in the info dialog
    e.preventDefault(); installPrompt = e; $('btn-install').hidden = false;
  });
  $('btn-install').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null; $('btn-install').hidden = true;
  });
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('install-ios').hidden = standalone || !isIOS;
  $('install-android').hidden = standalone || isIOS;

  // ---------- Start-up ----------
  readHash();
  rigorInput.value = state.rigor; updateRigorLabel();
  document.querySelectorAll('.seg-btn').forEach((x) => { const on = x.dataset.mode === state.mode; x.classList.toggle('active', on); x.setAttribute('aria-checked', on); });
  for (const w of ['from', 'to']) {
    const p = state[w];
    if (p) { (w === 'from' ? inFrom : inTo).value = p.label; markers[w].setLatLng([p.lat, p.lon]).addTo(map); }
  }
  setActive(state.from ? 'to' : 'from');
  if (state.from && state.to) route(true);
  getProfile().catch(() => {}); // upload the profile in the background
})();

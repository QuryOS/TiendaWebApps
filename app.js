'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);

  /* =========================================================
     Utilidades
     ========================================================= */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  }
  const icon = id => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ic'); s.innerHTML = `<use href="#${id}"/>`; return s; };
  const clone = o => JSON.parse(JSON.stringify(o));
  const uid = () => 's' + Math.random().toString(36).slice(2, 8);
  const today = () => new Date().toISOString().slice(0, 10);
  let toastTimer;
  function toast(text, ms = 2400) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms); }

  // <pure>
  const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  const safeUrl = u => /^(https?:\/\/|\.\/|\/)[^\s]*$/i.test(String(u || '').trim()) && !/^javascript:/i.test(String(u).trim());
  const hostOf = u => { try { return new URL(u, 'https://x.invalid/').host.replace('x.invalid', '') || String(u); } catch { return String(u); } };
  function onColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim()); if (!m) return '#06101f';
    const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.55 ? '#0b0f14' : '#ffffff';
  }
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const LAYOUT_LIMIT = { hero: 6, row: 14, wide: 10, grid: 6, list: 8, spot: 1 };
  // Devuelve las apps de una sección según su origen
  function resolveSection(sec, apps) {
    let list;
    const byId = id => apps.find(a => a.id === id);
    if (sec.source === 'manual') list = (sec.ids || []).map(byId).filter(Boolean);
    else if (sec.source === 'category') list = apps.filter(a => a.category === sec.category);
    else if (sec.source === 'recent') list = apps.slice().sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
    else if (sec.source === 'top') list = apps.filter(a => a.rating).sort((a, b) => b.rating - a.rating);
    else list = apps.slice();
    const lim = Number(sec.limit) > 0 ? Number(sec.limit) : LAYOUT_LIMIT[sec.layout] || 10;
    return { all: list, shown: list.slice(0, lim) };
  }
  /* ----- Buscador: palabras sueltas, sinónimos y tolerancia a errores ----- */
  const STOP = new Set(['quiero', 'quisiera', 'busco', 'buscar', 'necesito', 'necesitaba', 'dame', 'muestrame', 'una', 'un', 'unos', 'unas', 'el', 'la', 'los', 'las', 'lo', 'de', 'del', 'al', 'para', 'que', 'con', 'sin', 'y', 'o', 'en', 'a', 'mi', 'mis', 'me', 'te', 'se', 'su', 'app', 'apps', 'aplicacion', 'aplicaciones', 'algo', 'como', 'hacer', 'tener', 'por', 'es', 'son', 'hay', 'tienes', 'tiene', 'gratis', 'bueno', 'buena', 'mejor']);
  const wordsOf = t => norm(t).split(/[^a-z0-9]+/).filter(Boolean);
  // ¿la distancia entre dos palabras es de una sola letra (cambiada, sobrante, faltante o intercambiada)?
  function lev1(a, b) {
    if (a === b) return true;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    if (la === lb) {
      const d = []; for (let i = 0; i < la; i++) if (a[i] !== b[i]) d.push(i);
      if (d.length === 1) return true;
      return d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]];
    }
    const [sh, lg] = la < lb ? [a, b] : [b, a]; let i = 0;
    while (i < sh.length && sh[i] === lg[i]) i++;
    return sh.slice(i) === lg.slice(i + 1);
  }
  function buildSynMap(groups) {
    const m = new Map();
    for (const g of groups || []) {
      const ws = (g || []).map(x => norm(x).trim()).filter(Boolean);
      for (const w of ws) { const set = m.get(w) || new Set(); ws.forEach(x => set.add(x)); m.set(w, set); }
    }
    return m;
  }
  function parseQuery(q, syn) {
    let toks = wordsOf(q);
    const keep = toks.filter(t => !STOP.has(t) && t.length >= 2);
    toks = keep.length ? keep : toks.filter(t => t.length >= 2);
    return toks.map(t => ({ t, alts: [...(syn.get(t) || [])].filter(x => x !== t) }));
  }
  const FIELDS = [['name', 10], ['tags', 8], ['category', 5], ['short', 4], ['dev', 2], ['desc', 2], ['whatsNew', 1]];
  const fieldText = (a, f) => (f === 'tags' ? (a.tags || []).join(' ') : (a[f] || ''));
  function scoreTerm(a, term, weight) {
    let best = 0;
    for (const [f, w] of FIELDS) {
      const txt = norm(fieldText(a, f)); if (!txt) continue;
      let sc = 0;
      if (txt.includes(term)) { const ws = wordsOf(txt); sc = ws.includes(term) ? w * 1.3 : ws.some(x => x.startsWith(term)) ? w * 1.15 : w; }
      else if (term.length >= 4 && wordsOf(txt).some(x => lev1(x, term))) sc = w * 0.6;
      if (sc * weight > best) best = sc * weight;
    }
    return best;
  }
  // Devuelve las apps ordenadas por relevancia. `groups` = grupos de sinónimos [[palabra, palabra…], …]
  function searchApps(apps, q, groups) {
    const toks = parseQuery(q, buildSynMap(groups)); if (!toks.length) return [];
    const scored = apps.map(a => {
      let total = 0, matched = 0;
      for (const { t, alts } of toks) {
        let b = scoreTerm(a, t, 1); for (const x of alts) b = Math.max(b, scoreTerm(a, x, 0.8));
        if (b > 0) { matched++; total += b; }
      }
      return { a, total, matched };
    });
    let res = scored.filter(r => r.matched === toks.length);
    if (!res.length) res = scored.filter(r => r.matched > 0);   // si ninguna cumple todo, muestra las que cumplen algo
    res.sort((x, y) => y.matched - x.matched || y.total - x.total || String(x.a.name).localeCompare(String(y.a.name)));
    return res.map(r => r.a);
  }

  /* ----- Apps que vienen de un archivo (apps.json) o de carpetas (apps/<carpeta>/app.json) ----- */
  const ALIAS = {
    id: 'id', nombre: 'name', name: 'name', titulo: 'name',
    descripcion_corta: 'short', corta: 'short', resumen: 'short', short: 'short', subtitulo: 'short',
    descripcion: 'desc', descripcion_larga: 'desc', description: 'desc', desc: 'desc', detalle: 'desc',
    enlace: 'url', url: 'url', link: 'url', direccion: 'url', ruta: 'url',
    icono: 'icon', icon: 'icon', logo: 'icon', portada: 'cover', cover: 'cover', banner: 'cover',
    capturas: 'shots', capturas_de_pantalla: 'shots', screenshots: 'shots', shots: 'shots', imagenes: 'shots', imagenes_de_referencia: 'shots',
    categoria: 'category', category: 'category', etiquetas: 'tags', tags: 'tags', palabras_clave: 'tags',
    version: 'version', actualizada: 'updated', actualizacion: 'updated', fecha: 'updated', updated: 'updated',
    desarrollador: 'dev', autor: 'dev', dev: 'dev', developer: 'dev', tamano: 'size', size: 'size', descargas: 'downloads', downloads: 'downloads',
    valoracion: 'rating', rating: 'rating', calificacion: 'rating', novedades: 'whatsNew', whatsnew: 'whatsNew', whats_new: 'whatsNew', cambios: 'whatsNew',
    tipo: 'kind', kind: 'kind', boton: 'cta', cta: 'cta', texto_del_boton: 'cta', color: 'color', requiere: 'requires', requires: 'requires', requisitos: 'requires'
  };
  const asList = v => (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,\n]/));
  function normalizeExternal(raw, origen, modified) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const o = {};
    for (const [k, v] of Object.entries(raw)) { const key = ALIAS[norm(k).trim().replace(/[\s-]+/g, '_')]; if (key && o[key] === undefined) o[key] = v; }
    const str = v => (v == null ? '' : String(v).trim());
    const name = str(o.name); if (!name) return null;
    const img = v => { const t = str(v); return t && !/^(javascript|vbscript|data:(?!image\/))/i.test(t) ? t : ''; };
    const rating = parseFloat(str(o.rating).replace(',', '.'));
    return {
      id: slug(o.id || name), name, dev: str(o.dev), category: str(o.category) || 'Otras', short: str(o.short), desc: str(o.desc), whatsNew: str(o.whatsNew),
      url: str(o.url), kind: /^(file|archivo|descarga|apk|zip)$/i.test(str(o.kind)) ? 'file' : 'web', cta: str(o.cta), version: str(o.version),
      updated: str(o.updated) || modified || '', size: str(o.size), downloads: str(o.downloads), rating: isFinite(rating) && rating > 0 ? Math.min(5, rating) : null,
      requires: str(o.requires), tags: asList(o.tags).map(str).filter(Boolean), color: /^#[0-9a-f]{6}$/i.test(str(o.color)) ? str(o.color) : '#5B9DFF',
      icon: img(o.icon), cover: img(o.cover), shots: asList(o.shots).map(img).filter(Boolean), ext: origen
    };
  }
  // </pure>

  /* =========================================================
     Datos: catálogo incrustado + cambios locales
     ========================================================= */
  const DEFAULT_SYN = [
    ['lector', 'escaner', 'scanner', 'leer', 'escanear', 'escaneo'],
    ['foto', 'fotos', 'fotografia', 'imagen', 'imagenes', 'camara', 'selfie'],
    ['video', 'videos', 'filmar', 'camara'],
    ['audio', 'voz', 'sonido', 'grabadora', 'grabar', 'microfono', 'nota'],
    ['telefono', 'celular', 'movil', 'smartphone', 'equipo', 'diagnostico', 'revisar', 'probar', 'prueba', 'pruebas', 'test'],
    ['galeria', 'album', 'fotos', 'imagenes'],
    ['editar', 'editor', 'recortar', 'filtros'],
    ['herramienta', 'herramientas', 'utilidad', 'utilidades']
  ];
  const DEFAULT = { store: { name: 'Tienda de apps', accent: '#5B9DFF', pin: '', synonyms: DEFAULT_SYN, autoSections: true }, apps: [], sections: [], rev: 0 };
  let original, catalog;
  const st = { cat: 'Todo', editing: false };
  let ext = [], extInfo = { archivo: 0, carpeta: 0 };   // apps que vienen de apps.json o de carpetas (solo lectura)
  const allApps = () => { const ids = new Set(ext.map(a => a.id)); return [...catalog.apps.filter(a => !ids.has(a.id)), ...ext]; };

  function readEmbedded() {
    try { const d = JSON.parse($('#catalog').textContent); return { ...clone(DEFAULT), ...d, store: { ...DEFAULT.store, ...(d.store || {}) }, apps: d.apps || [], sections: d.sections || [] }; }
    catch { return clone(DEFAULT); }
  }
  let dbp;
  const idb = () => dbp || (dbp = new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('sin idb'));
    const r = indexedDB.open('tienda-db', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  async function kvGet(k) { try { const d = await idb(); return await new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch { return undefined; } }
  async function kvSet(k, v) { try { const d = await idb(); await new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); return true; } catch { return false; } }
  async function kvDel(k) { try { const d = await idb(); await new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); }); } catch { /* nada */ } }

  const isDirty = () => JSON.stringify(catalog) !== JSON.stringify(original);
  function updateDirty() { $('#dirty').hidden = !(st.editing && isDirty()); }
  async function persist() { updateDirty(); await kvSet('override', { baseRev: original.rev, data: catalog }); }
  const byId = id => allApps().find(a => a.id === id);
  const cats = () => [...new Set(allApps().map(a => a.category).filter(Boolean))];
  function uniqueId(base) { let id = base, n = 2; while (byId(id)) id = base + '-' + n++; return id; }

  function applyTheme() {
    const a = catalog.store.accent || '#5B9DFF', root = document.documentElement.style;
    root.setProperty('--accent', a); root.setProperty('--on-accent', onColor(a));
    $('#storeName').textContent = catalog.store.name || 'Tienda'; document.title = catalog.store.name || 'Tienda';
    $('#brandMark').replaceChildren(h('i'), h('i'), h('i'), h('i'));
  }

  /* =========================================================
     Piezas visuales
     ========================================================= */
  const grad = c => `linear-gradient(135deg, ${c || '#5B9DFF'}, #141922)`;
  function iconEl(app, size) {
    const d = h('span', { class: 'appicon' }); d.style.width = d.style.height = size + 'px'; d.style.borderRadius = Math.round(size * 0.22) + 'px'; d.style.fontSize = Math.round(size * 0.4) + 'px';
    if (app.icon) d.append(h('img', { src: app.icon, alt: '', loading: 'lazy', decoding: 'async' }));
    else { d.style.background = grad(app.color); d.textContent = (app.name || '?').trim().charAt(0).toUpperCase(); }
    return d;
  }
  function coverEl(app, extra) {
    const d = h('div', { class: 'cover' + (extra ? ' ' + extra : '') });
    if (app.cover) d.append(h('img', { src: app.cover, alt: '', loading: 'lazy', decoding: 'async' }));
    else { d.style.background = grad(app.color); d.append(iconEl(app, 84)); }
    return d;
  }
  const meta = app => [app.category, app.rating ? '★ ' + Number(app.rating).toFixed(1).replace('.', ',') : ''].filter(Boolean).join(' · ');
  function getBtn(app, big) {
    const b = h('button', { class: 'get' + (big ? ' big' : '') + (app.url ? '' : ' off'), type: 'button', text: app.url ? (app.cta || 'Obtener') : 'Próximamente', 'aria-label': (app.url ? 'Obtener ' : 'Próximamente: ') + app.name });
    b.addEventListener('click', e => { e.stopPropagation(); getApp(app); });
    return b;
  }
  function getApp(app) {
    if (!app.url) { toast('Esta app aún no tiene enlace'); return; }
    if (!safeUrl(app.url)) { toast('El enlace de esta app no es válido'); return; }
    const a = h('a', { href: app.url, target: '_blank', rel: 'noopener noreferrer' });
    if (app.kind === 'file') a.setAttribute('download', '');
    document.body.append(a); a.click(); a.remove();
    toast(app.kind === 'file' ? 'Descargando…' : 'Abriendo…');
  }
  function editBadge(app) { return h('button', { class: 'edit-badge', type: 'button', 'aria-label': 'Editar ' + app.name, onclick: e => { e.stopPropagation(); editApp(app); } }, icon('i-pencil')); }
  function clickable(el, app) {
    el.classList.add('card'); el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', app.name);
    el.addEventListener('click', () => openDetail(app));
    el.addEventListener('keydown', e => { if (e.key === 'Enter') openDetail(app); });
    return el;
  }

  /* Tipos de tarjeta */
  const cardRow = app => clickable(h('div', { class: 'c-row' }, iconEl(app, 104), h('div', { class: 'cn', text: app.name }), h('div', { class: 'cm', text: meta(app) }), editBadge(app)), app);
  const cardWide = app => clickable(h('div', { class: 'c-wide' }, coverEl(app), h('div', { class: 'meta' }, iconEl(app, 44), h('div', { class: 'tx' }, h('b', { text: app.name }), h('span', { text: app.short || meta(app) })), getBtn(app)), editBadge(app)), app);
  const cardGrid = app => clickable(h('div', { class: 'c-grid' }, iconEl(app, 72), h('div', { class: 'cn', text: app.name }), h('div', { class: 'cs', text: app.short || '' }), getBtn(app), editBadge(app)), app);
  const itemList = (app, n) => clickable(h('div', { class: 'item' }, n ? h('span', { class: 'num', text: n }) : null, iconEl(app, 64),
    h('div', { class: 'tx' }, h('b', { text: app.name }), h('span', { class: 'ds', text: app.short || '' }), h('span', { class: 'mt', text: meta(app) })), getBtn(app), editBadge(app)), app);
  const spotCard = app => clickable(h('div', { class: 'spot' }, coverEl(app), h('div', { class: 'body' }, h('div', { class: 'top' }, iconEl(app, 56), h('div', { class: 'tx' }, h('b', { text: app.name }), h('span', { text: meta(app) })), getBtn(app)), h('p', { text: app.short || app.desc || '' })), editBadge(app)), app);

  let timers = [];
  function heroEl(apps) {
    const track = h('div', { class: 'track' }), dots = h('div', { class: 'dots' });
    apps.forEach((app, i) => {
      const bg = h('div', { class: 'bg' }); if (app.cover) bg.append(h('img', { src: app.cover, alt: '', decoding: 'async' })); else { bg.style.background = grad(app.color); bg.append(iconEl(app, 96)); }
      track.append(clickable(h('div', { class: 'slide' }, bg, h('div', { class: 'shade' }), h('div', { class: 'info' }, iconEl(app, 48), h('div', { class: 'tx' }, h('b', { text: app.name }), h('span', { text: app.short || meta(app) })), getBtn(app)), editBadge(app)), app));
      dots.append(h('i', { class: i === 0 ? 'on' : '' }));
    });
    const wrap = h('div', { class: 'hero' }, track, apps.length > 1 ? dots : null);
    let cur = 0, paused = false;
    const idxNow = () => { const s = track.children[0]; return s ? Math.round(track.scrollLeft / (s.offsetWidth + 12)) : 0; };
    track.addEventListener('scroll', () => { const i = Math.max(0, Math.min(apps.length - 1, idxNow())); if (i !== cur) { cur = i; [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); } }, { passive: true });
    ['pointerdown', 'touchstart'].forEach(ev => track.addEventListener(ev, () => { paused = true; }, { passive: true }));
    ['pointerup', 'touchend'].forEach(ev => track.addEventListener(ev, () => { setTimeout(() => { paused = false; }, 4000); }, { passive: true }));
    if (apps.length > 1) timers.push(setInterval(() => {
      if (paused || document.hidden || !track.isConnected) return;
      const s = track.children[0]; if (!s) return;
      const next = (cur + 1) % apps.length;
      track.scrollTo({ left: next * (s.offsetWidth + 12), behavior: 'smooth' });
    }, 5000));
    return wrap;
  }

  /* =========================================================
     Inicio
     ========================================================= */
  function sectionEl(sec, res) {
    const apps = res.shown, L = sec.layout;
    const head = h('div', { class: 'sec-h' }, h('h2', { text: sec.title || 'Sección' }), res.all.length > apps.length && L !== 'hero' && L !== 'spot' ? h('button', { type: 'button', text: 'Ver todo', onclick: () => openListPage(sec.title, res.all) }) : null);
    let body;
    if (L === 'hero') body = heroEl(apps);
    else if (L === 'row') body = h('div', { class: 'row' }, apps.map(cardRow));
    else if (L === 'wide') body = h('div', { class: 'row' }, apps.map(cardWide));
    else if (L === 'grid') body = h('div', { class: 'grid' }, apps.map(cardGrid));
    else if (L === 'spot') body = h('div', {}, apps.map(spotCard));
    else body = h('div', { class: 'list' }, apps.map((a, i) => itemList(a, sec.numbered ? i + 1 : 0)));
    return h('section', { class: 'sec' }, L === 'hero' ? null : head, body);
  }
  function renderChips() {
    const nav = $('#chips'); nav.replaceChildren();
    const all = ['Todo', ...cats()];
    if (!all.includes(st.cat)) st.cat = 'Todo';
    if (all.length < 3) { nav.hidden = true; return; } nav.hidden = false;
    all.forEach(c => nav.append(h('button', { type: 'button', text: c, 'aria-pressed': String(c === st.cat), onclick: () => { st.cat = c; renderChips(); renderHome(); $('#home').scrollTop = 0; } })));
  }
  function renderHome() {
    timers.forEach(clearInterval); timers = [];
    const root = $('#home'); root.replaceChildren();
    if (!allApps().length) {
      root.append(h('div', { class: 'empty' }, h('p', { text: 'Aún no hay apps en la tienda.' }), st.editing ? h('button', { class: 'btn primary', type: 'button', text: 'Agregar la primera app', onclick: () => editApp(null) }) : h('p', { text: 'Vuelve pronto.' })));
      return;
    }
    if (st.cat !== 'Todo') {
      const list = allApps().filter(a => a.category === st.cat);
      root.append(sectionEl({ title: st.cat, layout: 'list', source: 'all', limit: 99 }, { all: list, shown: list }));
      return;
    }
    let any = false;
    for (const sec of catalog.sections) {
      const res = resolveSection(sec, allApps());
      if (!res.shown.length) { if (st.editing) root.append(h('section', { class: 'sec' }, h('div', { class: 'sec-h' }, h('h2', { text: (sec.title || 'Sección') + ' (vacía)' })))); continue; }
      root.append(sectionEl(sec, res)); any = true;
    }
    // Una fila automática por cada categoría nueva que todavía no tenga su sección
    if (catalog.store.autoSections !== false && catalog.sections.length) {
      const covered = new Set(catalog.sections.filter(x => x.source === 'category').map(x => x.category));
      for (const c of cats()) if (!covered.has(c)) { const sec = { title: c, layout: 'row', source: 'category', category: c, limit: 0 }; root.append(sectionEl(sec, resolveSection(sec, allApps()))); any = true; }
    }
    if (!any) root.append(sectionEl({ title: 'Todas las apps', layout: 'list', source: 'all', limit: 99 }, { all: allApps(), shown: allApps() }));
  }

  /* =========================================================
     Páginas apiladas: detalle, búsqueda y listas
     ========================================================= */
  const pages = []; let canHist = true;
  try { history.replaceState({ t: 0 }, ''); } catch { canHist = false; }
  function pushPage(el) {
    el.classList.add('page'); document.body.append(el); pages.push(el);
    if (canHist) { try { history.pushState({ t: pages.length }, ''); } catch { canHist = false; } }
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  }
  function removeTop() { const el = pages.pop(); if (!el) return; el.classList.remove('in'); setTimeout(() => el.remove(), 230); }
  function closeTop() { if (!pages.length) return; if (canHist) { try { history.back(); return; } catch { /* nada */ } } removeTop(); }
  addEventListener('popstate', () => { if (pages.length) removeTop(); });
  const backBtn = () => h('button', { class: 'ibtn flat', type: 'button', 'aria-label': 'Volver', onclick: closeTop }, icon('i-back'));

  function openListPage(title, apps) {
    const sc = h('div', { class: 'pscroll' }, h('div', { class: 'list' }, apps.map((a, i) => itemList(a, 0))));
    pushPage(h('div', {}, h('div', { class: 'pbar' }, backBtn(), h('h2', { text: title || 'Apps' })), sc));
  }

  function openSearch() {
    const results = h('div', { class: 'pscroll' });
    const input = h('input', { class: 'sinput', type: 'search', placeholder: 'Buscar apps', autocomplete: 'off', 'aria-label': 'Buscar apps' });
    const chipRow = items => h('div', { class: 'qchips' }, items.map(t => h('button', { class: 'qchip', type: 'button', text: t, onclick: () => { input.value = t; run(); input.focus(); } })));
    const popular = () => { const n = {}; allApps().forEach(a => (a.tags || []).forEach(t => { n[t] = (n[t] || 0) + 1; })); return Object.keys(n).sort((x, y) => n[y] - n[x]).slice(0, 10); };
    const run = () => {
      const q = input.value.trim();
      if (!q) { const tg = popular(); results.replaceChildren(h('div', { class: 'pad' }, h('div', { class: 'sech', text: 'Categorías' }), chipRow(cats()), tg.length ? h('div', { class: 'sech', text: 'Populares' }) : null, tg.length ? chipRow(tg) : null, h('p', { class: 'hintp', text: 'Puedes escribir como hablas: “quiero un lector de QR” o “grabar mi voz”.' }))); return; }
      const list = searchApps(allApps(), q, catalog.store.synonyms);
      results.replaceChildren(list.length ? h('div', { class: 'list' }, list.map(a => itemList(a, 0))) : h('div', { class: 'empty' }, h('p', { text: 'No encontré nada para “' + q + '”.' }), chipRow(cats())));
    };
    input.addEventListener('input', run); run();
    pushPage(h('div', {}, h('div', { class: 'pbar' }, backBtn(), input), results));
    setTimeout(() => input.focus(), 260);
  }

  function lightbox(src) {
    const lb = h('div', { class: 'lightbox', role: 'dialog', 'aria-label': 'Captura' }, h('img', { src, alt: '' }));
    lb.addEventListener('click', () => lb.remove()); document.body.append(lb);
  }
  async function shareApp(app) {
    const url = app.url && safeUrl(app.url) ? new URL(app.url, location.href).href : location.href;
    try { if (navigator.share) await navigator.share({ title: app.name, text: app.short || '', url }); else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); } }
    catch (e) { if (e.name !== 'AbortError') toast('No se pudo compartir'); }
  }

  function openDetail(app) {
    const pad = h('div', { class: 'pad' });
    const cover = coverEl(app); cover.style.borderRadius = '0'; cover.style.aspectRatio = '16 / 8';
    const stat = (v, l) => v ? h('div', {}, h('b', { text: v }), h('small', { text: l })) : null;
    const stats = [stat(app.rating ? '★ ' + Number(app.rating).toFixed(1).replace('.', ',') : '', 'Valoración'), stat(app.downloads, 'Descargas'), stat(app.size, 'Tamaño'), stat(app.version ? 'v' + app.version : '', 'Versión')].filter(Boolean);
    pad.append(
      h('div', { class: 'dhead' }, iconEl(app, 84), h('div', { class: 'tx' }, h('h1', { text: app.name }), app.dev ? h('div', { class: 'dev', text: app.dev }) : null, h('div', { class: 'cat', text: app.category || '' }))),
      stats.length ? h('div', { class: 'stats' }, stats) : null,
      h('div', { class: 'dactions' }, getBtn(app, true), h('button', { class: 'btn', type: 'button', 'aria-label': 'Compartir', onclick: () => shareApp(app) }, icon('i-share')))
    );
    if (app.shots && app.shots.length) pad.append(h('div', { class: 'shots' }, app.shots.map(s => { const im = h('img', { src: s, alt: 'Captura de ' + app.name, loading: 'lazy' }); im.addEventListener('click', () => lightbox(s)); return im; })));
    const text = (app.desc || app.short || '').trim();
    if (text) {
      const d = h('div', { class: 'desc' + (text.length > 260 ? ' clamp' : ''), text });
      pad.append(h('div', { class: 'sech', text: 'Acerca de esta app' }), d);
      if (text.length > 260) { const mb = h('button', { class: 'more', type: 'button', text: 'Ver más', onclick: () => { const c = d.classList.toggle('clamp'); mb.textContent = c ? 'Ver más' : 'Ver menos'; } }); pad.append(mb); }
    }
    if ((app.tags || []).length) pad.append(h('div', { class: 'tags' }, app.tags.map(t => h('span', { text: t }))));
    if ((app.whatsNew || '').trim()) pad.append(h('div', { class: 'sech', text: 'Novedades' }), h('div', { class: 'desc', text: app.whatsNew.trim() }));
    const rows = [['Versión', app.version], ['Actualizada', app.updated ? new Date(app.updated + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : ''], ['Categoría', app.category], ['Tamaño', app.size], ['Requiere', app.requires], ['Tipo', app.kind === 'file' ? 'Descarga de archivo' : 'App web'], ['Sitio', app.url ? hostOf(app.url) : '']].filter(r => r[1]);
    if (rows.length) pad.append(h('div', { class: 'sech', text: 'Información' }), h('div', { class: 'info' }, rows.map(([k, v]) => h('div', {}, h('b', { text: k }), h('span', { text: v })))));
    const sim = allApps().filter(a => a.id !== app.id && a.category === app.category).slice(0, 12);
    const simBox = sim.length ? h('div', {}, h('div', { class: 'pad' }, h('div', { class: 'sech', text: 'Apps similares' })), h('div', { class: 'row' }, sim.map(cardRow))) : null;
    const bar = h('div', { class: 'pbar' }, backBtn(), h('h2', { text: app.name }), h('span', { class: 'spacer' }), st.editing ? h('button', { class: 'btn small', type: 'button', onclick: () => editApp(app) }, icon('i-pencil'), 'Editar') : null);
    pushPage(h('div', {}, bar, h('div', { class: 'pscroll' }, cover, h('div', { style: 'height:14px' }), pad, simBox)));
  }

  /* =========================================================
     Editor: ventanas
     ========================================================= */
  const dlg = $('#dlg'), dstack = [];
  function dlgOpen(fn) { dstack.push(fn); dlgRender(); if (!dlg.open) dlg.showModal(); }
  function dlgBack() { dstack.pop(); if (!dstack.length) { if (dlg.open) dlg.close(); } else dlgRender(); }
  function dlgRender() {
    const { title, body, actions } = dstack[dstack.length - 1]();
    dlg.replaceChildren(h('div', { class: 'dh' }, h('button', { class: 'ibtn flat', type: 'button', 'aria-label': 'Atrás', onclick: dlgBack }, icon('i-back')), h('h2', { text: title }), ...(actions || [])), h('div', { class: 'db' }, body));
  }
  dlg.addEventListener('cancel', e => { e.preventDefault(); dlgBack(); });
  dlg.addEventListener('close', () => { dstack.length = 0; });
  const fld = (label, input, hint) => h('label', { class: 'fld' }, h('span', { text: label }), input, hint ? h('small', { text: hint }) : null);
  const txt = (val, type, ph) => h('input', { type: type || 'text', value: val == null ? '' : String(val), placeholder: ph || '', autocomplete: 'off' });
  function confirmTwice(btn, idle, armed) {
    if (!btn.classList.contains('confirm')) { btn.classList.add('confirm'); btn.textContent = armed; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = idle; }, 3000); return false; }
    clearTimeout(btn._t); btn.classList.remove('confirm'); btn.textContent = idle; return true;
  }

  /* Imágenes */
  const WEBP = (() => { try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'); } catch { return false; } })();
  async function loadBitmap(file) {
    try { return await createImageBitmap(file); }
    catch { return new Promise((res, rej) => { const im = new Image(), u = URL.createObjectURL(file); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('imagen')); }; im.src = u; }); }
  }
  async function processImage(file, kind) {
    const bmp = await loadBitmap(file), sw = bmp.width || bmp.naturalWidth, sh = bmp.height || bmp.naturalHeight;
    let sx = 0, sy = 0, cwS = sw, chS = sh, cw, ch;
    if (kind === 'icon') { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; cwS = chS = s; cw = ch = Math.min(192, s); }
    else if (kind === 'cover') { const r = 16 / 9; if (sw / sh > r) { cwS = sh * r; sx = (sw - cwS) / 2; } else { chS = sw / r; sy = (sh - chS) / 2; } cw = Math.min(960, Math.round(cwS)); ch = Math.round(cw / r); }
    else { const k = Math.min(1, 900 / Math.max(sw, sh)); cw = Math.round(sw * k); ch = Math.round(sh * k); }
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, sx, sy, cwS, chS, 0, 0, cw, ch);
    return c.toDataURL(WEBP ? 'image/webp' : 'image/jpeg', kind === 'icon' ? 0.92 : 0.82);
  }
  function pickFiles(multiple) { return new Promise(res => { const i = h('input', { type: 'file', accept: 'image/*' }); if (multiple) i.multiple = true; i.addEventListener('change', () => res([...i.files])); i.click(); }); }

  function imgField(label, kind, a, key, hint) {
    const prev = h('img', { class: 'p-' + kind, alt: '' });
    const upd = () => { if (a[key]) { prev.src = a[key]; prev.hidden = false; } else prev.hidden = true; };
    const url = h('input', { type: 'url', placeholder: 'o pega un enlace de imagen (https://…)', style: 'margin-top:10px;width:100%;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:10px 12px' });
    url.addEventListener('change', () => { const v = url.value.trim(); if (v && safeUrl(v)) { a[key] = v; upd(); } else if (v) toast('Enlace de imagen no válido'); });
    const pick = h('button', { class: 'btn small', type: 'button', text: 'Elegir imagen', onclick: async () => { const [f] = await pickFiles(false); if (!f) return; try { a[key] = await processImage(f, kind); upd(); toast('Imagen lista'); } catch { toast('No se pudo leer la imagen'); } } });
    const clear = h('button', { class: 'btn small', type: 'button', text: 'Quitar', onclick: () => { a[key] = ''; upd(); } });
    upd();
    return h('div', { class: 'imgf' }, h('h3', { text: label }), h('div', { class: 'pv' }, prev, pick, clear), url, hint ? h('small', { text: hint, style: 'display:block;color:var(--muted);font-size:12px;margin-top:6px' }) : null);
  }
  function shotsField(a) {
    const list = h('div', { class: 'shotl' });
    const draw = () => { list.replaceChildren(...a.shots.map((s, i) => h('div', { class: 'sh' }, h('img', { src: s, alt: '' }), h('button', { type: 'button', 'aria-label': 'Quitar captura', onclick: () => { a.shots.splice(i, 1); draw(); } }, icon('i-close'))))); };
    draw();
    const add = h('button', { class: 'btn small', type: 'button', text: 'Agregar capturas', onclick: async () => { const fs = await pickFiles(true); for (const f of fs) { try { a.shots.push(await processImage(f, 'shot')); } catch { toast('No se pudo leer una imagen'); } } draw(); } });
    return h('div', { class: 'imgf' }, h('h3', { text: 'Capturas de pantalla' }), list, add);
  }

  /* Formulario de app */
  function editApp(app) {
    if (app && app.ext) { toast(app.ext === 'carpeta' ? 'Esta app viene de una carpeta (apps/…): edita su app.json' : 'Esta app viene de apps.json: edítala en ese archivo', 4000); return; }
    const isNew = !app;
    const a = app ? clone(app) : { id: '', name: '', dev: '', category: cats()[0] || 'Herramientas', short: '', desc: '', whatsNew: '', url: '', kind: 'web', cta: '', version: '1.0', updated: today(), size: '', downloads: '', rating: '', requires: '', tags: [], color: catalog.store.accent || '#5B9DFF', icon: '', cover: '', shots: [] };
    a.shots = a.shots || []; a.tags = a.tags || [];
    dlgOpen(() => {
      const name = txt(a.name, 'text', 'Nombre de la app'), dev = txt(a.dev, 'text', 'Quién la creó'), cat = txt(a.category, 'text', 'Ej.: Herramientas');
      const dl = h('datalist', { id: 'catlist' }, cats().map(c => h('option', { value: c }))); cat.setAttribute('list', 'catlist');
      const short = h('input', { type: 'text', value: a.short, maxlength: 90, placeholder: 'Una línea que enganche', autocomplete: 'off' });
      const desc = h('textarea', { placeholder: 'Qué hace, para quién es, cómo se usa…' }); desc.value = a.desc;
      const news = h('textarea', { placeholder: 'Qué cambió en esta versión' }); news.value = a.whatsNew;
      const url = txt(a.url, 'url', 'https://…'), kind = h('select', {}, h('option', { value: 'web', text: 'App web (se abre el enlace)' }), h('option', { value: 'file', text: 'Descarga de archivo (APK, ZIP…)' })); kind.value = a.kind || 'web';
      const cta = txt(a.cta, 'text', 'Obtener'), ver = txt(a.version, 'text', '1.0'), upd = txt(a.updated, 'date'), size = txt(a.size, 'text', 'Ej.: 2 MB'), dls = txt(a.downloads, 'text', 'Ej.: 1 mil+'), rating = txt(a.rating, 'number', '0 a 5'); rating.step = '0.1'; rating.min = '0'; rating.max = '5';
      const req = txt(a.requires, 'text', 'Ej.: Chrome 90 o superior'), tags = txt((a.tags || []).join(', '), 'text', 'separadas por coma');
      const color = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : '#5B9DFF' });
      const bind = [[name, 'name'], [dev, 'dev'], [cat, 'category'], [short, 'short'], [desc, 'desc'], [news, 'whatsNew'], [url, 'url'], [cta, 'cta'], [ver, 'version'], [upd, 'updated'], [size, 'size'], [dls, 'downloads'], [req, 'requires'], [color, 'color']];
      bind.forEach(([el, k]) => el.addEventListener('input', () => { a[k] = el.value; }));
      kind.addEventListener('input', () => { a.kind = kind.value; });
      rating.addEventListener('input', () => { a.rating = rating.value === '' ? '' : Math.max(0, Math.min(5, Number(rating.value))); });
      tags.addEventListener('input', () => { a.tags = tags.value.split(',').map(t => t.trim()).filter(Boolean); });
      const del = h('button', { class: 'btn block danger', type: 'button', text: 'Eliminar esta app', onclick: () => {
        if (!confirmTwice(del, 'Eliminar esta app', 'Toca otra vez para eliminarla')) return;
        catalog.apps = catalog.apps.filter(x => x.id !== a.id); catalog.sections.forEach(s => { if (s.ids) s.ids = s.ids.filter(i => i !== a.id); });
        persist(); renderChips(); renderHome(); while (pages.length) removeTop(); dlgBack(); toast('App eliminada');
      } });
      const save = h('button', { class: 'btn small primary', type: 'button', text: 'Guardar', onclick: () => {
        if (!a.name.trim()) { toast('Escribe el nombre de la app'); name.focus(); return; }
        if (a.url && !safeUrl(a.url)) { toast('El enlace debe empezar con https://'); url.focus(); return; }
        a.name = a.name.trim(); a.rating = a.rating === '' || a.rating == null ? null : Number(a.rating);
        if (isNew) { a.id = uniqueId(slug(a.name)); catalog.apps.push(a); } else { const i = catalog.apps.findIndex(x => x.id === a.id); if (i >= 0) catalog.apps[i] = a; else catalog.apps.push(a); }
        if (isNew && !catalog.sections.length) catalog.sections.push({ id: uid(), title: 'Todas las apps', layout: 'list', source: 'all', limit: 99 });
        persist(); renderChips(); renderHome(); while (pages.length) removeTop(); dlgBack(); toast(isNew ? 'App agregada' : 'Cambios guardados');
      } });
      const body = h('div', {}, dl,
        fld('Nombre', name), fld('Desarrollador', dev), fld('Categoría', cat, 'Escribe una nueva o elige una existente'),
        fld('Descripción corta', short, 'Aparece en las tarjetas'), fld('Descripción completa', desc), fld('Novedades', news),
        imgField('Icono', 'icon', a, 'icon', 'Se recorta cuadrado.'), imgField('Portada (16:9)', 'cover', a, 'cover', 'Se usa en el carrusel y en las tarjetas con portada.'), shotsField(a),
        fld('Enlace de la app o del archivo', url, 'Es lo que se abre al tocar “Obtener”.'), fld('Tipo de enlace', kind), fld('Texto del botón', cta, 'Si lo dejas vacío dice “Obtener”.'),
        h('div', { class: 'two' }, fld('Versión', ver), fld('Actualizada', upd)), h('div', { class: 'two' }, fld('Tamaño', size), fld('Descargas', dls)),
        h('div', { class: 'two' }, fld('Valoración', rating), fld('Color de fondo', color)), fld('Requiere', req), fld('Etiquetas', tags),
        isNew ? null : del);
      return { title: isNew ? 'Agregar app' : 'Editar app', body, actions: [save] };
    });
  }

  /* Secciones */
  const LAYOUTS = [['hero', 'Carrusel destacado'], ['row', 'Fila de tarjetas cuadradas'], ['wide', 'Carrusel con portadas'], ['grid', 'Cuadrícula'], ['list', 'Lista'], ['spot', 'Destacada grande']];
  const SOURCES = [['manual', 'Elegir apps a mano'], ['category', 'Una categoría'], ['recent', 'Más recientes'], ['top', 'Mejor valoradas'], ['all', 'Todas las apps']];
  const sel = (opts, val) => { const s = h('select', {}, opts.map(([v, l]) => h('option', { value: v, text: l }))); s.value = val; return s; };
  function editSections() {
    dlgOpen(function render() {
      const body = h('div', {}, h('p', { class: 'note', text: 'Cada sección es una fila de la pantalla principal. Elige cómo se ve y qué apps muestra. Se muestran en este orden.' }));
      catalog.sections.forEach((s, i) => {
        const title = txt(s.title, 'text', 'Título'); title.addEventListener('input', () => { s.title = title.value; persist(); renderHome(); });
        const layout = sel(LAYOUTS, s.layout), source = sel(SOURCES, s.source);
        layout.addEventListener('input', () => { s.layout = layout.value; persist(); renderHome(); });
        source.addEventListener('input', () => { s.source = source.value; if (s.source === 'category' && !s.category) s.category = cats()[0] || ''; if (s.source === 'manual' && !s.ids) s.ids = []; persist(); renderHome(); dlgRender(); });
        const ctl = h('div', { class: 'ctl' },
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'Subir', onclick: () => { if (i > 0) { [catalog.sections[i - 1], catalog.sections[i]] = [catalog.sections[i], catalog.sections[i - 1]]; persist(); renderHome(); dlgRender(); } } }, icon('i-up')),
          h('button', { class: 'btn small', type: 'button', 'aria-label': 'Bajar', onclick: () => { if (i < catalog.sections.length - 1) { [catalog.sections[i + 1], catalog.sections[i]] = [catalog.sections[i], catalog.sections[i + 1]]; persist(); renderHome(); dlgRender(); } } }, icon('i-down')),
          h('span', { class: 'spacer', style: 'flex:1' }));
        const del = h('button', { class: 'btn small danger', type: 'button', text: 'Eliminar', onclick: () => { if (!confirmTwice(del, 'Eliminar', '¿Seguro?')) return; catalog.sections.splice(i, 1); persist(); renderHome(); dlgRender(); } });
        ctl.append(del);
        const extra = [];
        if (s.source === 'category') { const c = sel(cats().map(x => [x, x]), s.category); c.addEventListener('input', () => { s.category = c.value; persist(); renderHome(); }); extra.push(fld('Categoría', c)); }
        if (s.source === 'manual') extra.push(h('button', { class: 'btn block', type: 'button', style: 'margin-bottom:12px', text: `Elegir apps (${(s.ids || []).length})`, onclick: () => pickApps(s) }));
        if (s.source !== 'manual') { const lim = txt(s.limit || '', 'number', 'Automático'); lim.addEventListener('input', () => { s.limit = Number(lim.value) || 0; persist(); renderHome(); }); extra.push(fld('Cuántas apps mostrar', lim)); }
        if (s.layout === 'list') { const nb = h('input', { type: 'checkbox' }); nb.checked = !!s.numbered; nb.addEventListener('input', () => { s.numbered = nb.checked; persist(); renderHome(); }); extra.push(h('label', { class: 'chk' }, nb, h('span', { text: 'Numerar (ranking)' }))); }
        body.append(h('div', { class: 'scard' }, fld('Título', title), h('div', { class: 'two' }, fld('Diseño', layout), fld('Origen', source)), ...extra, ctl));
      });
      body.append(h('button', { class: 'btn block primary', type: 'button', text: 'Agregar sección', onclick: () => { catalog.sections.push({ id: uid(), title: 'Nueva sección', layout: 'row', source: 'all', limit: 0 }); persist(); renderHome(); dlgRender(); } }));
      return { title: 'Secciones', body };
    });
  }
  function pickApps(s) {
    dlgOpen(() => {
      s.ids = s.ids || [];
      const body = h('div', {}, h('p', { class: 'note', text: 'Marca las apps de esta sección. El orden es el de la lista.' }),
        allApps().map(a => { const c = h('input', { type: 'checkbox' }); c.checked = s.ids.includes(a.id); c.addEventListener('input', () => { s.ids = s.ids.filter(i => i !== a.id); if (c.checked) s.ids.push(a.id); persist(); renderHome(); }); return h('label', { class: 'chk' }, c, iconEl(a, 40), h('span', { text: a.name })); }));
      return { title: 'Elegir apps', body };
    });
  }

  /* Ajustes de la tienda */
  const SWATCHES = ['#5B9DFF', '#39D98A', '#F5B544', '#FF6B6B', '#A78BFA', '#2DD4BF', '#F472B6'];
  function editStore() {
    dlgOpen(() => {
      const name = txt(catalog.store.name, 'text', 'Nombre de la tienda'); name.addEventListener('input', () => { catalog.store.name = name.value; persist(); applyTheme(); });
      const sw = h('div', { class: 'sw' }); const custom = h('input', { type: 'color', value: catalog.store.accent || '#5B9DFF' });
      const paint = () => { sw.replaceChildren(...SWATCHES.map(c => { const b = h('button', { type: 'button', 'aria-label': c, 'aria-pressed': String(c.toLowerCase() === String(catalog.store.accent).toLowerCase()) }); b.style.background = c; b.addEventListener('click', () => { catalog.store.accent = c; custom.value = c; persist(); applyTheme(); paint(); }); return b; })); };
      custom.addEventListener('input', () => { catalog.store.accent = custom.value; persist(); applyTheme(); paint(); });
      paint();
      const syn = h('textarea', { placeholder: 'lector, escáner, scanner' }); syn.value = (catalog.store.synonyms || []).map(g => g.join(', ')).join('\n');
      syn.addEventListener('input', () => { catalog.store.synonyms = syn.value.split('\n').map(l => l.split(',').map(x => x.trim()).filter(Boolean)).filter(g => g.length > 1); persist(); });
      const auto = h('input', { type: 'checkbox' }); auto.checked = catalog.store.autoSections !== false; auto.addEventListener('input', () => { catalog.store.autoSections = auto.checked; persist(); renderHome(); });
      const pin = txt(catalog.store.pin || '', 'text', 'Sin PIN'); pin.setAttribute('inputmode', 'numeric'); pin.maxLength = 8; pin.addEventListener('input', () => { catalog.store.pin = pin.value.replace(/\D/g, ''); persist(); });
      const body = h('div', {}, fld('Nombre de la tienda', name), h('div', { class: 'fld' }, h('span', { text: 'Color principal' }), sw, custom),
        fld('Sinónimos del buscador', syn, 'Una línea por grupo, palabras separadas por coma. Ej.: lector, escáner, scanner. Si alguien busca una, también encuentra las otras.'),
        h('label', { class: 'chk' }, auto, h('span', { text: 'Crear una fila automática para cada categoría nueva' })),
        fld('PIN del editor', pin, 'Opcional. Se pide al entrar al modo editor. Es una barrera sencilla para que no lo abra cualquiera, no una seguridad real.'),
        h('p', { class: 'note', text: 'Para entrar al modo editor toca 5 veces seguidas el nombre de la tienda (o agrega #editor al final de la dirección).' }),
        h('button', { class: 'btn block', type: 'button', text: 'Salir del modo editor', onclick: () => { dlg.close(); setEditing(false); } }));
      return { title: 'Ajustes de la tienda', body };
    });
  }

  /* Datos: publicar, exportar, importar */
  function download(name, text, type) { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6000); }
  const jsonSafe = o => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  async function exportHtml() {
    const data = clone(catalog); data.rev = Date.now();
    let src;
    try { const r = await fetch(location.href.split('#')[0], { cache: 'no-store' }); if (!r.ok) throw new Error('http'); src = await r.text(); }
    catch { toast('No se pudo leer esta página para actualizarla. Usa “Descargar solo el catálogo”.', 4200); return; }
    const re = /(<script type="application\/json" id="catalog">)([\s\S]*?)(<\/script>)/;
    if (!re.test(src)) { toast('No se encontró el catálogo dentro de la página'); return; }
    download('index.html', src.replace(re, (m, a, b, c) => a + jsonSafe(data) + c), 'text/html');
    original = clone(data); catalog.rev = data.rev; await persist(); toast('Descargado. Súbelo a GitHub como index.html');
  }
  function editData() {
    dlgOpen(() => {
      const toSimple = a => { const o = { nombre: a.name, descripcion_corta: a.short, descripcion: a.desc, enlace: a.url, icono: a.icon, portada: a.cover, capturas: a.shots, categoria: a.category, etiquetas: a.tags, version: a.version, actualizada: a.updated, desarrollador: a.dev, novedades: a.whatsNew, tipo: a.kind === 'file' ? 'archivo' : 'web', boton: a.cta, tamano: a.size, descargas: a.downloads, valoracion: a.rating, requiere: a.requires, color: a.color }; Object.keys(o).forEach(k => { const v = o[k]; if (v === '' || v == null || (Array.isArray(v) && !v.length)) delete o[k]; }); return o; };
      const body = h('div', {},
        h('p', { class: 'note', html: `<b>Apps que se leen solas:</b> ${extInfo.archivo} de <code>apps.json</code> y ${extInfo.carpeta} de carpetas <code>apps/…</code>. Esas no se editan aquí: se editan en su archivo.` }),
        h('p', { class: 'note', html: '<b>Cómo publicar tus cambios:</b> toca “Descargar tienda actualizada”, sube ese archivo <b>index.html</b> a tu repositorio de GitHub (reemplazando el anterior) y espera un minuto. Así todos ven los cambios.' }),
        h('button', { class: 'btn block primary', type: 'button', style: 'margin-bottom:10px', text: 'Descargar tienda actualizada (index.html)', onclick: exportHtml }),
        h('button', { class: 'btn block', type: 'button', style: 'margin-bottom:10px', text: 'Descargar solo el catálogo (.json)', onclick: () => { download('catalogo.json', JSON.stringify(catalog, null, 1), 'application/json'); toast('Catálogo descargado'); } }),
        h('button', { class: 'btn block', type: 'button', style: 'margin-bottom:10px', text: 'Descargar plantilla apps.json', onclick: () => { download('apps.json', JSON.stringify({ _ayuda: 'Cada app necesita como mínimo nombre y enlace. Las imágenes pueden ser enlaces (https://…) o rutas de este mismo repositorio, por ejemplo imagenes/mi-app/icono.png', apps: [{ nombre: 'Mi app', descripcion_corta: 'Una línea que enganche', descripcion: 'Texto largo con lo que hace la app.', enlace: 'https://usuario.github.io/mi-app/', icono: 'imagenes/mi-app/icono.png', portada: 'imagenes/mi-app/portada.jpg', capturas: ['imagenes/mi-app/1.png', 'imagenes/mi-app/2.png'], categoria: 'Herramientas', etiquetas: ['ejemplo', 'nueva'], version: '1.0', actualizada: today(), desarrollador: 'Tu nombre' }] }, null, 2), 'application/json'); toast('Plantilla descargada'); } }),
        h('button', { class: 'btn block', type: 'button', style: 'margin-bottom:10px', text: 'Descargar mis apps editadas como apps.json', onclick: () => { download('apps.json', JSON.stringify({ apps: catalog.apps.map(toSimple) }, null, 2), 'application/json'); toast('Descargado'); } }),
        h('button', { class: 'btn block', type: 'button', style: 'margin-bottom:10px', text: 'Importar catálogo (.json)', onclick: () => {
          const i = h('input', { type: 'file', accept: '.json,application/json' });
          i.addEventListener('change', async () => { const f = i.files[0]; if (!f) return; try { const d = JSON.parse(await f.text()); if (!Array.isArray(d.apps)) throw new Error('formato'); catalog = { ...clone(DEFAULT), ...d, store: { ...DEFAULT.store, ...(d.store || {}) }, apps: d.apps, sections: d.sections || [], rev: original.rev }; await persist(); applyTheme(); renderChips(); renderHome(); toast('Catálogo importado'); } catch { toast('Ese archivo no es un catálogo válido'); } });
          i.click(); } }));
      const reset = h('button', { class: 'btn block danger', type: 'button', text: 'Descartar mis cambios y volver al original', onclick: async () => { if (!confirmTwice(reset, 'Descartar mis cambios y volver al original', 'Toca otra vez para descartar')) return; catalog = clone(original); await kvDel('override'); applyTheme(); renderChips(); renderHome(); updateDirty(); toast('Se restauró la versión publicada'); } });
      body.append(reset);
      return { title: 'Datos y publicación', body };
    });
  }

  /* Entrada al modo editor */
  function setEditing(on) {
    st.editing = on; document.body.classList.toggle('editing', on); $('#edbar').hidden = !on; renderHome(); updateDirty();
    if (on) toast('Modo editor activado');
  }
  function askPin() {
    return new Promise(res => {
      dlgOpen(() => {
        const pin = txt('', 'password', 'PIN'); pin.setAttribute('inputmode', 'numeric'); pin.maxLength = 8;
        const go = () => { if (pin.value === String(catalog.store.pin)) { dstack.length = 0; dlg.close(); res(true); } else { toast('PIN incorrecto'); pin.value = ''; } };
        pin.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
        setTimeout(() => pin.focus(), 80);
        return { title: 'PIN del editor', body: h('div', {}, fld('Escribe el PIN', pin), h('button', { class: 'btn block primary', type: 'button', text: 'Entrar', onclick: go })) };
      });
      dlg.addEventListener('close', () => res(false), { once: true });
    });
  }
  async function tryEnterEditor() {
    if (st.editing) return;
    if (catalog.store.pin) { const ok = await askPin(); if (!ok) return; }
    setEditing(true);
  }
  let taps = 0, tapT;
  $('#brand').addEventListener('click', () => { taps++; clearTimeout(tapT); tapT = setTimeout(() => { taps = 0; }, 2500); if (taps >= 5) { taps = 0; tryEnterEditor(); } });
  $('#edAdd').addEventListener('click', () => editApp(null));
  $('#edSections').addEventListener('click', editSections);
  $('#edSettings').addEventListener('click', editStore);
  $('#edData').addEventListener('click', editData);
  $('#dirtyPublish').addEventListener('click', editData);
  $('#edExit').addEventListener('click', () => setEditing(false));
  $('#btnSearch').addEventListener('click', openSearch);

  /* =========================================================
     Instalación, actualización y arranque
     ========================================================= */
  let swReg = null;
  if ('serviceWorker' in navigator) {
    const ctl = navigator.serviceWorker.controller;
    const hadOwn = !!(ctl && ctl.scriptURL === new URL('./sw.js', location.href).href);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadOwn || reloading || st.editing) return; reloading = true; location.reload(); });
    addEventListener('load', () => { navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(r => { swReg = r; r.update().catch(() => {}); }).catch(() => {}); });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && swReg) swReg.update().catch(() => {}); });

  async function fetchJson(path) {
    try {
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null, t = setTimeout(() => ac && ac.abort(), 7000);
      const r = await fetch(path, { cache: 'no-cache', signal: ac ? ac.signal : undefined }); clearTimeout(t);
      if (!r.ok) return null;
      const lm = r.headers && r.headers.get ? r.headers.get('last-modified') : '';
      const d = await r.json();
      let modified = ''; try { modified = lm ? new Date(lm).toISOString().slice(0, 10) : ''; } catch { /* nada */ }
      return { data: d, modified };
    } catch { return null; }
  }
  async function loadExternal() {
    const [a, b] = await Promise.all([fetchJson('apps.json'), fetchJson('apps/index.json')]);
    const out = [];
    const take = (res, origen) => { if (!res || !res.data) return; const arr = Array.isArray(res.data) ? res.data : (res.data.apps || []); arr.forEach(raw => { const x = normalizeExternal(raw, origen, res.modified); if (x) out.push(x); }); };
    take(a, 'apps.json'); take(b, 'carpeta');
    const seen = new Set();
    ext = out.map(x => { let id = x.id, n = 2; while (seen.has(id)) id = x.id + '-' + n++; x.id = id; seen.add(id); return x; });
    extInfo = { archivo: ext.filter(x => x.ext === 'apps.json').length, carpeta: ext.filter(x => x.ext === 'carpeta').length };
  }

  (async function init() {
    original = readEmbedded();
    const ov = await kvGet('override');
    catalog = ov && ov.data && ov.baseRev === original.rev ? ov.data : clone(original);
    window.__appReady = true;
    try { sessionStorage.removeItem('tiendaHeal'); } catch { /* nada */ }
    applyTheme(); renderChips(); renderHome();
    if (location.hash === '#editor') tryEnterEditor();
    await loadExternal();
    if (ext.length) { renderChips(); renderHome(); }
  })();
})();

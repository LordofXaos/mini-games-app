/* Mini Игры — локальное приложение (APK).
   Интерфейс, каталог, плеер и офлайн-библиотека находятся внутри приложения.
   С сервера загружаются только игры и данные каталога. */
(function () {
    'use strict';

    var SITE = 'https://iamxaos.pythonanywhere.com';
    var APP_VERSION = '2.2.0';
    var DB_NAME = 'mg_local_v2';
    var LS_PREFIX = 'mgidb:';
    var CATALOG_TTL = 60 * 1000; /* автообновление каталога раз в минуту */
    var ACCOUNT_TTL = 90 * 1000; /* статистика аккаунта при возврате в приложение */
    /* Для тестов TTL можно переопределить до загрузки app.js: window.MG_CATALOG_TTL = 1500 */
    function catalogTtl() {
        var v = Number(window.MG_CATALOG_TTL);
        return (isFinite(v) && v > 0) ? v : CATALOG_TTL;
    }

    /* Встроенные игры сайта (те же, что в разделе «Офлайн» на сайте). */
    var BUILTIN = [
        { key: 'pacman', title: 'Pac-Man', sub: 'Классический лабиринт', path: '/for/', accent: '#ffcf5c', mark: 'P' },
        { key: 'snake', title: 'Змейка', sub: 'Не врезайся в хвост', path: '/five/', accent: '#c6ff3d', mark: 'S' },
        { key: 'dino', title: 'Динозаврик', sub: 'Беги и прыгай', path: '/six/', accent: '#2ee6c5', mark: 'D' },
        { key: 'gd', title: 'Geometry Dash', sub: 'Прыжки под ритм', path: '/eight/', accent: '#ff4d6d', mark: 'G' },
        { key: 'doodle', title: 'Jumpy Blob', sub: 'Прыгай всё выше', path: '/eleven/', accent: '#7b61ff', mark: 'J' },
        { key: 'battle', title: 'Танки', sub: 'Битва на одном экране', path: '/twelve/', accent: '#ffb703', mark: 'T' }
    ];

    var CATEGORIES = {
        all: 'Все',
        action: 'Экшн',
        adventure: 'Приключения',
        rpg: 'RPG',
        strategy: 'Стратегия',
        puzzle: 'Головоломка',
        arcade: 'Аркада',
        other: 'Другое'
    };
    var PLATFORMS = { mobile: 'Телефон', pc: 'ПК', both: 'ПК и телефон' };
    var ACCENTS = ['#c6ff3d', '#ff4d6d', '#ffcf5c', '#7b61ff', '#2ee6c5'];

    var ICON = {
        play: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5.3v13.4L19.5 12z"/></svg>',
        dl: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>',
        check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
        trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5"/></svg>',
        user: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M4.8 20c0-3.9 3.2-6.2 7.2-6.2s7.2 2.3 7.2 6.2"/></svg>',
        refresh: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4"/></svg>',
        link: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8.5 8.5M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg>'
    };

    var MP_STUB = '<script>window.Multiplayer={offline:true,ready:false,you:null,isHost:false,players:[],status:"offline",code:null,'
        + 'send:function(){},onReady:function(){},onMessage:function(){},onStatus:function(){}};<\/script>';

    /* Ссылки, которые внутри встроенных игр ведут «в главное меню» сайта,
       перехватываем и закрываем плеер, а не уходим на сайт. */
    var EXIT_RE = /^\/(two|nine|lobby|offline-games|account|my-games|add-game|ww|register|game)\/?$/;
    var ABS_EXIT_RE = /^https?:\/\/iamxaos\.pythonanywhere\.com\/(two|nine|lobby|offline-games|account|my-games|add-game|ww|register|game)(\/|$)/;
    var EXIT_SCRIPT = '<script>(function(){'
        + 'function exit(){try{parent.postMessage({type:"mg:exit"},"*");}catch(e){}}'
        + 'document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a"):null;if(!a)return;'
        + 'var raw=a.getAttribute("href")||"";var abs="";try{abs=new URL(a.href,location.href).href;}catch(err){}'
        + 'var cls=a.className&&typeof a.className==="string"?a.className:"";'
        + 'if(cls.indexOf("exit-link")>-1||' + EXIT_RE.toString() + '.test(raw)||' + ABS_EXIT_RE.toString() + '.test(abs)){'
        + 'e.preventDefault();e.stopPropagation();exit();}},true);'
        + 'window.addEventListener("keydown",function(e){if(e.key==="Escape")exit();});'
        + '})();<\/script>';

    /* Мост для fetch внутри iframe (srcdoc): запросы к сайту идут через родительское
       окно, где нативный HTTP (CapacitorHttp) обходит CORS. Нужен для таблиц лидеров
       и прочих API, которые вызывают встроенные игры. */
    var BRIDGE_SCRIPT = '<script>(function(){'
        + 'var SITE=' + JSON.stringify(SITE) + ';'
        + 'var pending={},seq=0;'
        + 'var origFetch=window.fetch?window.fetch.bind(window):null;'
        + 'function toAbs(u){try{return new URL(u,document.baseURI).href;}catch(e){return "";}}'
        + 'window.addEventListener("message",function(e){'
        + 'if(e.source!==parent||!e.data||e.data.type!=="mg:fetch-result")return;'
        + 'var p=pending[e.data.id];if(!p)return;delete pending[e.data.id];'
        + 'if(e.data.error){p.reject(new TypeError(e.data.error));return;}'
        + 'var h={};if(e.data.contentType)h["Content-Type"]=e.data.contentType;'
        + 'try{p.resolve(new Response(e.data.body==null?null:String(e.data.body),{status:e.data.status,statusText:e.data.statusText||"",headers:h}));}'
        + 'catch(err){p.reject(err);}'
        + '});'
        + 'window.fetch=function(input,init){'
        + 'init=init||{};var raw=typeof input==="string"?input:(input&&input.url)||"";'
        + 'var abs=toAbs(raw);'
        + 'if(!origFetch||!abs||abs.indexOf(SITE+"/")!==0)return origFetch?origFetch(input,init):Promise.reject(new Error("fetch"));'
        + 'var headers={};try{new Headers(init.headers||(input&&input.headers)||{}).forEach(function(v,k){headers[k]=v;});}catch(e){}'
        + 'var body=null;try{if(init.body!=null)body=String(init.body);}catch(e){}'
        + 'var id=++seq;'
        + 'return new Promise(function(resolve,reject){pending[id]={resolve:resolve,reject:reject};'
        + 'parent.postMessage({type:"mg:fetch",id:id,url:abs,method:(init.method||(input&&input.method)||"GET").toUpperCase(),headers:headers,body:body},"*");});'
        + '};'
        + '})();<\/script>';

    /* ---------- Короткие помощники ---------- */
    function $(id) { return document.getElementById(id); }
    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function pad2(n) { return (n < 10 ? '0' : '') + n; }
    function fmtTime(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
    function fmtDateTime(ts) { var d = new Date(ts); return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + ' ' + fmtTime(ts); }
    function cap(t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }
    function authorOf(g) { var a = String((g && g.author) || '').trim(); return (!a || /^(anonymous|аноним)$/i.test(a)) ? 'Автор не указан' : a; }
    function letterOf(g) { return (String((g && g.name) || '?').trim().charAt(0) || '?').toUpperCase(); }
    function safeUrl(u) {
        u = String(u || '').trim();
        if (!u) return '';
        if (/^https?:\/\//i.test(u) || /^data:image\//i.test(u)) return u;
        if (u.charAt(0) === '/') return SITE + u;
        return '';
    }
    function bKey(key) { return 'offline:builtin:' + key; }
    function gKey(id) { return 'offline:game:' + id; }
    function getBuiltin(key) {
        for (var i = 0; i < BUILTIN.length; i++) if (BUILTIN[i].key === key) return BUILTIN[i];
        return null;
    }
    function accentFor(g) {
        return /^#[0-9a-f]{6}$/i.test((g && g.cart_color) || '') ? g.cart_color : ACCENTS[Math.abs(Number(g && g.id) || 0) % ACCENTS.length];
    }

    /* ---------- Состояние ---------- */
    var state = {
        online: navigator.onLine !== false,
        catalog: [],
        catalogAt: 0,
        catalogSource: '',
        catalogLoading: false,
        offline: {},
        view: 'home',
        filter: { q: '', cat: 'all', sort: 'new' },
        detailId: 0,
        downloadingAll: null,
        haptics: true,
        player: null,
        accountOpen: false,
        account: { status: 'guest', loading: false, error: '', data: null, cached: false, at: 0 },
        localStats: null
    };
    var savingCommunity = {};
    var lastHapticAt = 0;
    var lastBackAt = 0;
    var playerTimeout = null;
    var playerDone = false;
    var tabBar = null;
    var autoTimer = null;
    var glassBuilt = false;
    var F = null; /* встроенные экраны (screens.js): профиль, мои игры, загрузка, комнаты, LAN */

    /* ---------- Нативные возможности Capacitor (в браузере почти всё выключено) ---------- */
    var Cap = window.Capacitor || null;
    var NATIVE = false;
    try { NATIVE = !!(Cap && (Cap.isNativePlatform ? Cap.isNativePlatform() : Cap.isNative === true)); } catch (e) { NATIVE = false; }
    function plug(name) { try { return (NATIVE && Cap.Plugins && Cap.Plugins[name]) || null; } catch (e) { return null; } }
    var P = {
        App: plug('App'), Haptics: plug('Haptics'), Network: plug('Network'), Share: plug('Share'),
        Browser: plug('Browser'), StatusBar: plug('StatusBar'), SplashScreen: plug('SplashScreen'),
        LanGame: plug('LanGame')
    };
    function ncall(fn) { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } }

    function haptic() {
        if (!state.haptics) return;
        var now = Date.now();
        if (now - lastHapticAt < 55) return;
        lastHapticAt = now;
        if (P.Haptics && P.Haptics.impact) ncall(function () { return P.Haptics.impact({ style: 'LIGHT' }); }).catch(function () {});
    }

    var toastTimer = null;
    function toast(text, ms) {
        var el = $('toast');
        if (!el) return;
        el.textContent = String(text || '');
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2400);
    }

    /* ---------- Хранилище: IndexedDB + запасной localStorage ---------- */
    var useIdb = (function () { try { return 'indexedDB' in window && !!window.indexedDB; } catch (e) { return false; } })();
    var dbp = null;

    function openDb() {
        if (!dbp) {
            dbp = new Promise(function (resolve, reject) {
                var r;
                try { r = indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
                r.onupgradeneeded = function () {
                    var db = r.result;
                    if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
                };
                r.onsuccess = function () { resolve(r.result); };
                r.onerror = function () { reject(r.error || new Error('idb')); };
            });
        }
        return dbp;
    }
    function tx(mode, fn) {
        return openDb().then(function (db) {
            return new Promise(function (resolve, reject) {
                var t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
                t.oncomplete = function () { resolve(req ? req.result : undefined); };
                t.onerror = function () { reject(t.error || new Error('tx')); };
                t.onabort = function () { reject(t.error || new Error('abort')); };
            });
        });
    }
    function readLS(k) {
        try { var raw = localStorage.getItem(LS_PREFIX + k); return raw == null ? undefined : JSON.parse(raw); } catch (e) { return undefined; }
    }
    function writeLS(k, v) {
        try {
            if (v === undefined) localStorage.removeItem(LS_PREFIX + k);
            else localStorage.setItem(LS_PREFIX + k, JSON.stringify(v));
        } catch (e) { /* переполнение localStorage не критично */ }
    }
    function lsAll() {
        var out = [];
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var key = localStorage.key(i);
                if (key && key.indexOf(LS_PREFIX) === 0) {
                    var v = readLS(key.slice(LS_PREFIX.length));
                    if (v !== undefined) out.push({ k: key.slice(LS_PREFIX.length), v: v });
                }
            }
        } catch (e) {}
        return out;
    }
    function dbGet(k) {
        if (!useIdb) return Promise.resolve(readLS(k));
        return tx('readonly', function (s) { return s.get(k); }).then(function (r) { return r ? r.v : undefined; }).catch(function () { return readLS(k); });
    }
    function dbSet(k, v) {
        if (!useIdb) { writeLS(k, v); return Promise.resolve(); }
        return tx('readwrite', function (s) { return s.put({ k: k, v: v }); }).catch(function () { writeLS(k, v); });
    }
    function dbDel(k) {
        if (!useIdb) { writeLS(k, undefined); return Promise.resolve(); }
        return tx('readwrite', function (s) { return s.delete(k); }).catch(function () { writeLS(k, undefined); });
    }
    function dbAll() {
        if (!useIdb) return Promise.resolve(lsAll());
        return tx('readonly', function (s) { return s.getAll(); }).catch(function () { return lsAll(); });
    }

    /* ---------- Сеть ---------- */
    function fetchWithTimeout(url, opts, ms) {
        opts = opts || {};
        return new Promise(function (resolve, reject) {
            var done = false;
            var timer = setTimeout(function () {
                if (done) return;
                done = true;
                reject(new Error('timeout'));
            }, ms || 20000);
            fetch(url, opts).then(function (res) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(res);
            }, function (err) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                reject(err);
            });
        });
    }

    function renderNet() {
        var pill = $('netPill'), txt = $('netText'), ban = $('netBanner'), sub = $('brandSub');
        if (pill) pill.classList.toggle('off', !state.online);
        if (txt) txt.textContent = state.online ? 'Онлайн' : 'Офлайн';
        if (ban) ban.hidden = state.online;
        if (sub) sub.textContent = state.online ? 'Локальное приложение' : 'Офлайн-режим';
    }

    function setOnline(v) {
        v = !!v;
        if (v === state.online) { renderNet(); return; }
        state.online = v;
        renderNet();
        if (v) {
            toast('Соединение восстановлено');
            if (!state.catalog.length || Date.now() - state.catalogAt >= catalogTtl()) loadCatalog(false, true);
            if (getSession() && Date.now() - state.account.at >= ACCOUNT_TTL) loadAccount(false);
        } else {
            toast('Нет подключения к интернету');
        }
        renderAll();
    }

    function initNetwork() {
        window.addEventListener('online', function () { setOnline(true); });
        window.addEventListener('offline', function () { setOnline(false); });
        if (P.Network) {
            try {
                if (P.Network.addListener) {
                    P.Network.addListener('networkStatusChange', function (st) {
                        if (st && typeof st.connected === 'boolean') setOnline(st.connected);
                    });
                }
                if (P.Network.getStatus) {
                    ncall(function () { return P.Network.getStatus(); }).then(function (st) {
                        if (st && typeof st.connected === 'boolean') setOnline(st.connected);
                    }).catch(function () {});
                }
            } catch (e) {}
        }
    }

    /* ---------- Каталог с сайта ---------- */
    function catalogSignature(list) {
        try { return JSON.stringify(list); } catch (e) { return String(list && list.length); }
    }

    function loadCatalog(manual, silent) {
        if (state.catalogLoading) return Promise.resolve();
        if (!state.online) {
            if (manual) toast(state.catalog.length ? 'Нет сети — показан сохранённый каталог' : 'Нет сети, а каталог ещё не сохранён');
            return Promise.resolve();
        }
        state.catalogLoading = true;
        var hasList = state.catalog.length > 0;
        if (!silent || !hasList) {
            renderCatalogStatus();
            if (!hasList) { renderCatalogGrid(); renderHome(); }
        }
        var prevSig = catalogSignature(state.catalog);
        return fetchWithTimeout(SITE + '/api/get-codes/?_=' + Date.now(), {
            headers: { 'Accept': 'application/json' },
            cache: 'no-store'
        }, 20000).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        }).then(function (list) {
            if (!Array.isArray(list)) throw new Error('bad catalog');
            var changed = !hasList || catalogSignature(list) !== prevSig;
            state.catalog = list;
            state.catalogAt = Date.now();
            state.catalogSource = 'network';
            state.catalogLoading = false;
            return dbSet('catalog', { games: list, savedAt: state.catalogAt }).catch(function () { }).then(function () {
                if (changed) {
                    renderAll();
                    if (manual) toast('Каталог обновлён');
                } else {
                    renderCatalogStatus();
                    renderProfileMeta();
                    if (manual) toast('Каталог уже актуален');
                }
            });
        }).catch(function () {
            state.catalogLoading = false;
            if (state.catalog.length) state.catalogSource = 'cache';
            if (!silent) renderAll(); else renderCatalogStatus();
            if (manual) toast(state.catalog.length ? 'Нет связи — показан сохранённый каталог' : 'Не удалось загрузить каталог. Проверьте интернет.');
        });
    }

    /* Автообновление кэша каталога: тихо проверяем раз в минуту.
       Перерисовываем экраны только если каталог на сайте изменился. */
    function autoRefreshTick() {
        if (document.hidden || !state.online || state.catalogLoading || state.player) return;
        if (Date.now() - state.catalogAt >= catalogTtl()) loadCatalog(false, true);
    }
    function startAutoRefresh() {
        if (autoTimer) clearInterval(autoTimer);
        var tick = Math.min(5000, Math.max(300, Math.floor(catalogTtl() / 2)));
        autoTimer = setInterval(autoRefreshTick, tick);
    }

    function findGame(id) {
        for (var i = 0; i < state.catalog.length; i++) if (Number(state.catalog[i].id) === Number(id)) return state.catalog[i];
        return null;
    }

    function filteredCatalog() {
        var q = String(state.filter.q || '').trim().toLowerCase();
        var list = state.catalog.filter(function (g) {
            if (state.filter.cat !== 'all' && g.category !== state.filter.cat) return false;
            if (!q) return true;
            return (String(g.name || '') + ' ' + String(g.author || '') + ' ' + String(g.description || '')).toLowerCase().indexOf(q) !== -1;
        });
        var sort = state.filter.sort;
        list.sort(function (a, b) {
            if (sort === 'popular') return (Number(b.views) || 0) - (Number(a.views) || 0) || Number(b.id) - Number(a.id);
            if (sort === 'rating') return (Number(b.rating_avg) || 0) - (Number(a.rating_avg) || 0) || (Number(b.ratings_count) || 0) - (Number(a.ratings_count) || 0) || Number(b.id) - Number(a.id);
            if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''), 'ru');
            return Number(b.id) - Number(a.id);
        });
        return list;
    }

    /* ---------- Разметка карточек ---------- */
    function emptyHtml(title, text, btnLabel, action) {
        return '<div class="empty"><div class="empty-ico">?</div><b>' + esc(title) + '</b><span>' + esc(text) + '</span>'
            + (btnLabel && action ? '<button type="button" class="btn ghost small" data-action="' + esc(action) + '">' + esc(btnLabel) + '</button>' : '')
            + '</div>';
    }

    function communityCard(g, idx) {
        var acc = accentFor(g);
        var cover = safeUrl(g.cover_image);
        var badges = '';
        if (g.is_godot) badges += '<span class="badge godot">Godot</span>';
        if (g.is_multi_file) badges += '<span class="badge">Проект</span>';
        if (g.multiplayer_enabled) badges += '<span class="badge mp">2 игрока</span>';
        if (state.offline[gKey(g.id)]) badges += '<span class="badge off">Офлайн</span>';
        var rCount = Number(g.ratings_count) || 0;
        var rAvg = Number(g.rating_avg) || 0;
        var rating = rCount
            ? '<span class="g-star">★</span> ' + rAvg.toFixed(1) + ' <i>(' + rCount + ')</i>'
            : '<span class="g-star muted">★</span> <i>нет оценок</i>';
        return '<article class="g-card' + (g.is_multi_file ? ' is-multi' : '') + '" style="--acc:' + acc + ';--n:' + (idx || 0) + '" data-action="open-detail" data-id="' + Number(g.id) + '" role="button" tabindex="0">'
            + '<div class="g-label"><div class="g-cover">'
            + '<span class="g-letter">' + esc(letterOf(g)) + '</span>'
            + (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" onerror="this.remove()">' : '')
            + '<div class="g-badges">' + badges + '</div>'
            + '</div>'
            + '<div class="g-name">' + esc(cap(g.name || 'Без названия')) + '</div>'
            + '<div class="g-author">' + esc(authorOf(g)) + '</div>'
            + '<div class="g-meta"><span class="g-rating">' + rating + '</span><span class="g-cat">' + esc(CATEGORIES[g.category] || 'Игра') + '</span></div>'
            + '</div><div class="g-foot"><span class="g-views">' + (Number(g.views) || 0) + ' просм.</span><span class="g-play">Играть</span></div>'
            + '</article>';
    }

    function builtinCardHtml(b) {
        var off = !!state.offline[bKey(b.key)];
        var label = off ? 'Убрать из скачанных' : 'Скачать для игры без интернета';
        return '<div class="g-card" role="button" tabindex="0" style="--acc:' + b.accent + '" data-action="play-builtin" data-key="' + b.key + '">'
            + '<div class="g-label"><div class="g-cover"><span class="g-letter">' + esc(b.mark) + '</span>'
            + '<button type="button" class="b-dl' + (off ? ' on' : '') + '" data-action="dl-builtin" data-key="' + b.key + '" aria-label="' + label + '" title="' + label + '">' + (off ? ICON.check : ICON.dl) + '</button></div>'
            + '<div class="g-name">' + esc(b.title) + '</div>'
            + '<div class="g-author">' + (off ? 'Доступна офлайн' : esc(b.sub)) + '</div>'
            + '</div><div class="g-foot"><span class="g-views">Встроенная</span><span class="g-play">Играть</span></div>'
            + '</div>';
    }

    function onlineCardHtml(title, sub, mark, accent) {
        return '<div class="g-card" role="button" tabindex="0" style="--acc:' + accent + '" data-action="mg-screen" data-screen="rooms">'
            + '<div class="g-label"><div class="g-cover"><span class="g-letter">' + mark + '</span><div class="g-badges"><span class="badge mp">Онлайн</span></div></div>'
            + '<div class="g-name">' + title + '</div>'
            + '<div class="g-author">' + sub + '</div>'
            + '</div><div class="g-foot"><span class="g-views">2 игрока</span><span class="g-play">Играть</span></div>'
            + '</div>';
    }

    function renderOnline() {
        var el = $('homeOnline');
        if (!el) return;
        var list = state.catalog.filter(function (g) { return g.multiplayer_enabled; }).slice(0, 4);
        el.innerHTML = onlineCardHtml('Крестики-нолики', 'По коду комнаты', 'XO', 'var(--mint)')
            + onlineCardHtml('Четыре в ряд', 'По коду комнаты', '4', 'var(--sun)')
            + list.map(function (g, i) { return communityCard(g, i); }).join('');
    }

    function dailyHtml() {
        var day = Math.floor(Date.now() / 86400000);
        var g = state.catalog.length ? state.catalog[Math.abs(day) % state.catalog.length] : null;
        if (g) {
            var acc = accentFor(g), img = safeUrl(g.cover_image);
            var rCount = Number(g.ratings_count) || 0, rAvg = Number(g.rating_avg) || 0;
            var meta = esc(authorOf(g)) + ' · ' + esc(CATEGORIES[g.category] || 'Игра') + (rCount ? ' · ★ ' + rAvg.toFixed(1) : '');
            return '<article class="daily" style="--acc:' + acc + '">'
                + '<div class="daily-main">'
                + '<div class="daily-kicker">Игра дня</div>'
                + '<div class="daily-title">' + esc(cap(g.name || 'Игра')) + '</div>'
                + '<div class="daily-meta">' + meta + '</div>'
                + '<div class="daily-actions">'
                + '<button type="button" class="btn primary" data-action="play-community" data-id="' + Number(g.id) + '">' + ICON.play + ' Играть</button>'
                + '<button type="button" class="btn ghost" data-action="open-detail" data-id="' + Number(g.id) + '">Подробнее</button>'
                + '</div></div>'
                + '<div class="daily-art">' + esc(letterOf(g)) + (img ? '<img src="' + esc(img) + '" alt="" onerror="this.remove()">' : '') + '</div>'
                + '</article>';
        }
        var b = BUILTIN[Math.abs(day) % BUILTIN.length];
        return '<article class="daily" style="--acc:' + b.accent + '">'
            + '<div class="daily-main">'
            + '<div class="daily-kicker">Игра дня</div>'
            + '<div class="daily-title">' + esc(b.title) + '</div>'
            + '<div class="daily-meta">' + esc(b.sub) + ' · встроенная игра</div>'
            + '<div class="daily-actions"><button type="button" class="btn primary" data-action="play-builtin" data-key="' + b.key + '">' + ICON.play + ' Играть</button></div>'
            + '</div><div class="daily-art">' + esc(b.mark) + '</div></article>';
    }

    /* ---------- Отрисовка экранов ---------- */
    function renderHome() {
        var daily = $('dailySlot');
        if (daily) daily.innerHTML = dailyHtml();
        if (F && F.renderHomeNews) F.renderHomeNews();
        var bg = $('builtinGrid');
        if (bg) bg.innerHTML = BUILTIN.map(builtinCardHtml).join('');
        renderOnline();
        var hc = $('homeCommunity');
        if (!hc) return;
        if (state.catalog.length) {
            hc.innerHTML = state.catalog.slice(0, 4).map(function (g, i) { return communityCard(g, i); }).join('');
        } else if (state.catalogLoading) {
            hc.innerHTML = '<div class="empty" style="grid-column:1/-1"><span class="spin"></span><span>Загружаю игры с сайта…</span></div>';
        } else {
            hc.innerHTML = '<div class="empty" style="grid-column:1/-1"><b>Игры сообщества</b><span>'
                + (state.online ? 'Каталог пока пуст.' : 'Нужен интернет, чтобы загрузить каталог. Скачанные игры доступны во вкладке «Скачанные».')
                + '</span></div>';
        }
    }

    function renderCatalogStatus() {
        var el = $('catalogStatus'), btn = $('refreshBtn'), btn2 = $('catalogRefreshBtn');
        if (btn) btn.classList.toggle('busy', !!state.catalogLoading);
        if (btn2) btn2.classList.toggle('busy', !!state.catalogLoading);
        if (!el) return;
        if (state.catalogLoading) { el.textContent = 'Загружаю каталог…'; return; }
        if (!state.catalog.length) {
            el.textContent = state.online ? 'Каталог пуст' : 'Нет сети — каталог ещё не сохранён';
            return;
        }
        var s = 'Игр: ' + state.catalog.length;
        if (state.catalogSource === 'cache') s += ' · сохранённая копия';
        if (state.catalogAt) s += ' · обновлён ' + fmtDateTime(state.catalogAt);
        el.textContent = s;
    }

    function renderCatalogGrid() {
        var grid = $('catalogGrid');
        if (!grid) return;
        if (state.catalogLoading && !state.catalog.length) {
            grid.innerHTML = '<div class="skeleton-grid"><div class="sk-card"></div><div class="sk-card"></div><div class="sk-card"></div><div class="sk-card"></div></div>';
            return;
        }
        if (!state.catalog.length) {
            grid.innerHTML = emptyHtml(
                state.online ? 'Каталог пуст' : 'Каталога пока нет',
                state.online ? 'Здесь появятся игры сообщества, когда их добавят на сайт.' : 'Подключитесь к интернету хотя бы раз — каталог сохранится в приложении.',
                state.online ? 'Обновить' : '', 'refresh-catalog'
            );
            return;
        }
        var list = filteredCatalog();
        if (!list.length) {
            grid.innerHTML = emptyHtml('Ничего не найдено', 'Измените запрос или выберите другую категорию.');
            return;
        }
        grid.innerHTML = list.map(function (g, i) { return communityCard(g, i); }).join('');
    }

    function renderCatalog() {
        var chips = $('catChips');
        if (chips) {
            var html = '';
            Object.keys(CATEGORIES).forEach(function (k) {
                html += '<button type="button" class="chip' + (state.filter.cat === k ? ' on' : '') + '" data-cat="' + k + '">' + esc(CATEGORIES[k]) + '</button>';
            });
            chips.innerHTML = html;
        }
        var sel = $('sortSelect');
        if (sel && sel.value !== state.filter.sort) sel.value = state.filter.sort;
        var sw = $('searchWrap');
        if (sw) sw.classList.toggle('has-value', !!state.filter.q);
        renderCatalogStatus();
        renderCatalogGrid();
    }

    function fmtSize(entries) {
        var bytes = 0;
        entries.forEach(function (r) { bytes += (r.html ? r.html.length : (r.code ? r.code.length : 0)); });
        if (bytes < 1024) return bytes + ' Б';
        if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' КБ';
        return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
    }

    function offlineCardHtml(rec, idx) {
        var acc, mark, title, sub;
        if (rec.kind === 'builtin') {
            var b = getBuiltin(rec.key);
            acc = rec.accent || (b && b.accent) || 'var(--lime)';
            mark = esc((b && b.mark) || String(rec.key || '?').charAt(0).toUpperCase());
            title = rec.title || (b && b.title) || 'Игра';
            sub = '<span class="ok">Встроенная</span> · офлайн';
        } else {
            acc = rec.accent || accentFor(rec);
            title = rec.name || 'Игра';
            var img = safeUrl(rec.cover || '');
            mark = (img ? '<img src="' + esc(img) + '" alt="" onerror="this.remove()">' : '') + esc(letterOf(rec));
            sub = esc(authorOf(rec)) + ' · ' + esc(CATEGORIES[rec.category] || 'Игра');
        }
        return '<div class="o-card" style="--acc:' + acc + ';--n:' + (idx || 0) + '">'
            + '<div class="o-mark">' + mark + '</div>'
            + '<div class="o-info"><div class="o-name">' + esc(title) + '</div><div class="o-sub">' + sub + '</div></div>'
            + '<div class="o-actions">'
            + '<button type="button" class="o-btn play" data-action="play-offline" data-key="' + esc(rec.k) + '" aria-label="Играть: ' + esc(title) + '" title="Играть">' + ICON.play + '</button>'
            + '<button type="button" class="o-btn del" data-action="remove-offline" data-key="' + esc(rec.k) + '" aria-label="Удалить из скачанных: ' + esc(title) + '" title="Удалить">' + ICON.trash + '</button>'
            + '</div></div>';
    }

    function renderOffline() {
        var entries = Object.keys(state.offline).map(function (k) { return state.offline[k]; }).filter(function (r) { return r && r.k; });
        entries.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
        var badge = $('offlineBadge');
        if (badge) { badge.hidden = !entries.length; badge.textContent = String(entries.length); }
        var builtinDone = BUILTIN.filter(function (b) { return !!state.offline[bKey(b.key)]; }).length;
        var summary = $('offlineSummary');
        if (summary) {
            summary.textContent = entries.length
                ? ('Сохранено: ' + entries.length + ' · встроенных ' + builtinDone + '/' + BUILTIN.length + ' · ≈ ' + fmtSize(entries))
                : 'Пока ничего не сохранено';
        }
        var dlAll = $('dlAllBtn');
        if (dlAll) {
            if (state.downloadingAll) {
                dlAll.disabled = true;
                dlAll.textContent = 'Качаю ' + state.downloadingAll.done + '/' + state.downloadingAll.total + '…';
            } else {
                dlAll.disabled = !state.online;
                dlAll.textContent = builtinDone === BUILTIN.length ? 'Обновить встроенные' : (builtinDone ? 'Докачать встроенные' : 'Скачать встроенные');
            }
        }
        var note = $('offlineNote');
        if (note) {
            note.hidden = state.online;
            note.textContent = state.online ? '' : 'Нет сети: новые игры сейчас не скачать, но сохранённые работают.';
        }
        var list = $('offlineList');
        if (!list) return;
        if (!entries.length) {
            list.innerHTML = '<div class="empty offline-empty"><div class="empty-ico">↓</div><b>Здесь появятся скачанные игры</b>'
                + '<span>Скачайте встроенные игры кнопкой выше или откройте игру из каталога и нажмите «Скачать». После этого они запустятся без интернета.</span>'
                + '<button type="button" class="btn ghost small" data-action="tab" data-tab="catalog">Открыть каталог</button></div>';
            return;
        }
        list.innerHTML = entries.map(function (rec, i) { return offlineCardHtml(rec, i); }).join('');
    }

    function renderProfileMeta() {
        var ver = $('appVersion');
        if (ver) ver.textContent = APP_VERSION;
        var tog = $('hapticsToggle');
        if (tog) tog.checked = !!state.haptics;
        var ci = $('cacheInfo');
        if (ci) ci.textContent = state.catalogAt ? ('Обновлён ' + fmtDateTime(state.catalogAt) + ' · авто раз в 1 мин') : 'Ещё не загружался';
        if (F && F.refreshProfileLinks) F.refreshProfileLinks();
    }

    function renderSheet() {
        if (!state.detailId) return;
        var g = findGame(state.detailId);
        if (!g) return;
        var body = $('sheetBody');
        if (body) {
            body.innerHTML = detailHtml(g);
            if (F && F.afterDetailRender) F.afterDetailRender(g);
        }
    }

    function renderAll() {
        renderNet();
        renderHome();
        renderCatalog();
        renderOffline();
        renderProfileMeta();
        renderSheet();
    }

    /* ---------- Локальная статистика устройства (хранится в localStorage) ---------- */
    var LS_STATS = 'mg_stats_v1';
    function normalizeStats(s) {
        s = (s && typeof s === 'object') ? s : {};
        return {
            opens: Number(s.opens) || 0,
            launches: Number(s.launches) || 0,
            byGame: (s.byGame && typeof s.byGame === 'object' && !Array.isArray(s.byGame)) ? s.byGame : {},
            days: Array.isArray(s.days) ? s.days.slice(-730) : [],
            firstAt: Number(s.firstAt) || 0,
            lastAt: Number(s.lastAt) || 0,
            lastGame: String(s.lastGame || ''),
            downloads: Number(s.downloads) || 0
        };
    }
    function readStats() {
        try {
            var raw = localStorage.getItem(LS_STATS);
            if (raw) { state.localStats = normalizeStats(JSON.parse(raw)); return state.localStats; }
        } catch (e) {}
        if (!state.localStats) state.localStats = normalizeStats(null);
        return state.localStats;
    }
    function saveStats(s) {
        state.localStats = s;
        try { localStorage.setItem(LS_STATS, JSON.stringify(s)); } catch (e) {}
    }
    function dayKey() {
        var d = new Date();
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    function statsMarkOpen() {
        var s = readStats(), now = Date.now(), day = dayKey();
        s.opens++;
        s.lastAt = now;
        if (!s.firstAt) s.firstAt = now;
        if (s.days.indexOf(day) === -1) s.days.push(day);
        saveStats(s);
    }
    function statsRecordLaunch(key, title) {
        var s = readStats();
        s.launches++;
        s.byGame[key] = (Number(s.byGame[key]) || 0) + 1;
        s.lastAt = Date.now();
        s.lastGame = title || key;
        var day = dayKey();
        if (s.days.indexOf(day) === -1) s.days.push(day);
        saveStats(s);
        renderAccount();
    }
    function statsRecordDownload() {
        var s = readStats();
        s.downloads++;
        saveStats(s);
        renderAccount();
    }
    function offlineEntries() {
        return Object.keys(state.offline).map(function (k) { return state.offline[k]; })
            .filter(function (r) { return r && r.k; });
    }
    function offlineSizeLabel() {
        var entries = offlineEntries();
        return entries.length ? fmtSize(entries) : '0 Б';
    }

    /* ---------- Аккаунт: сессия, запросы к API сайта, кэш снимка ---------- */
    function getSession() {
        try {
            var raw = localStorage.getItem('mg_session');
            if (!raw) return null;
            var s = JSON.parse(raw);
            return (s && s.key) ? s : null;
        } catch (e) { return null; }
    }
    function setSession(s) {
        try {
            if (s && s.key) localStorage.setItem('mg_session', JSON.stringify(s));
            else localStorage.removeItem('mg_session');
        } catch (e) {}
    }
    function accountSnapKey(username) { return 'mg_account_snap:' + String(username || ''); }
    function readAccountSnap(username) {
        try {
            var raw = localStorage.getItem(accountSnapKey(username));
            if (!raw) return null;
            var s = JSON.parse(raw);
            return (s && s.data) ? s : null;
        } catch (e) { return null; }
    }
    function writeAccountSnap(username, data) {
        try { localStorage.setItem(accountSnapKey(username), JSON.stringify({ at: Date.now(), data: data })); } catch (e) {}
    }

    /* Запрос к API сайта. В APK идёт через нативный CapacitorHttp: только он умеет
       вручную отправлять заголовок Cookie (WebView его вырезает у fetch).
       Сессия приложения — localStorage['mg_session'] = {key, username, csrf}:
       Cookie: sessionid=<key>; csrftoken=<csrf> и X-CSRFToken: <csrf>.
       opts.auth === false — запрос без сессии (вход, регистрация, публичные GET). */
    function parseApiRes(res) {
        var data = res && res.data;
        if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) {} }
        return { status: Number(res && res.status) || 0, data: data };
    }
    function sessionCookie(s) {
        return 'sessionid=' + s.key + (s.csrf ? '; csrftoken=' + s.csrf : '');
    }
    function apiCall(path, opts) {
        opts = opts || {};
        var url = SITE + path;
        var method = String(opts.method || 'GET').toUpperCase();
        var headers = {};
        var k;
        for (k in (opts.headers || {})) if (Object.prototype.hasOwnProperty.call(opts.headers, k)) headers[k] = opts.headers[k];
        var s = getSession();
        var withAuth = opts.auth !== false && !!s;
        var plugin = (NATIVE && Cap.Plugins && Cap.Plugins.CapacitorHttp) ? Cap.Plugins.CapacitorHttp : null;
        if (withAuth) {
            if (opts.csrf !== false && s.csrf && !headers['X-CSRFToken']) headers['X-CSRFToken'] = s.csrf;
            if (!headers['Cookie'] && !headers['cookie']) {
                if (plugin) headers['Cookie'] = sessionCookie(s);
                else if (s.csrf) headers['X-CSRFToken'] = s.csrf;
            }
            if (!headers['Accept']) headers['Accept'] = 'application/json';
        }
        var body = opts.body;
        if (body != null && typeof body !== 'string' && !(body instanceof FormData)) {
            if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }
        if (plugin && plugin.request) {
            return ncall(function () {
                return plugin.request({
                    url: url, method: method, headers: headers,
                    data: (method === 'GET' || method === 'HEAD') ? undefined : body,
                    connectTimeout: 15000, readTimeout: opts.readTimeout || 25000, responseType: 'json'
                });
            }).then(parseApiRes);
        }
        /* Браузер (тест/отладка) */
        var init = { method: method, headers: headers, credentials: 'include', cache: 'no-store' };
        if (method !== 'GET' && method !== 'HEAD' && body != null) init.body = body;
        return fetchWithTimeout(url, init, opts.readTimeout || 20000).then(function (res) {
            return res.text().then(function (text) {
                var data = text;
                try { data = JSON.parse(text); } catch (e) {}
                return { status: res.status, data: data };
            });
        });
    }

    /* Загрузка файлов на сайт (multipart/form-data): ZIP-проекты, ZIP/файлы Godot.
       CapacitorHttp в Android умеет multipart только через dataType:'formData' и
       массив записей {type:'string'|'base64File', key, value, fileName, contentType}.
       В браузере (тесты) собираем обычный FormData. */
    function fileToBase64(file) {
        return new Promise(function (resolve, reject) {
            try {
                var r = new FileReader();
                r.onload = function () { var str = String(r.result || ''); var i = str.indexOf(','); resolve(i >= 0 ? str.slice(i + 1) : str); };
                r.onerror = function () { reject(r.error || new Error('Не удалось прочитать файл')); };
                r.readAsDataURL(file);
            } catch (e) { reject(e); }
        });
    }
    function apiUpload(path, entries, opts) {
        opts = opts || {};
        var s = getSession();
        var plugin = (NATIVE && Cap.Plugins && Cap.Plugins.CapacitorHttp) ? Cap.Plugins.CapacitorHttp : null;
        var prepared = [];
        var chain = Promise.resolve();
        (entries || []).forEach(function (it) {
            if (it && it.file) {
                chain = chain.then(function () {
                    return fileToBase64(it.file).then(function (b64) {
                        prepared.push({
                            key: it.key, fileName: it.fileName || it.file.name || 'file',
                            contentType: it.contentType || it.file.type || 'application/octet-stream', base64: b64
                        });
                    });
                });
            } else if (it) {
                prepared.push(it);
            }
        });
        var extra = opts.headers || {};
        var makeHeaders = function (withType) {
            var h = { 'Accept': 'application/json' };
            var k;
            for (k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
            if (s) {
                if (s.csrf && !h['X-CSRFToken']) h['X-CSRFToken'] = s.csrf;
                if (plugin) h['Cookie'] = sessionCookie(s);
            }
            if (withType) h['Content-Type'] = withType;
            return h;
        };
        return chain.then(function () {
            if (plugin && plugin.request) {
                var boundary = '----MiniGamesBoundary' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
                var headers = makeHeaders('multipart/form-data; boundary=' + boundary);
                var arr = prepared.map(function (it) {
                    if (it.fileName) return { type: 'base64File', key: it.key, value: it.base64, fileName: it.fileName, contentType: it.contentType };
                    return { type: 'string', key: it.key, value: String(it.value == null ? '' : it.value) };
                });
                return ncall(function () {
                    return plugin.request({
                        url: SITE + path, method: 'POST', headers: headers, dataType: 'formData', data: arr,
                        connectTimeout: 20000, readTimeout: opts.readTimeout || 180000, responseType: 'json'
                    });
                }).then(parseApiRes);
            }
            var fd = new FormData();
            prepared.forEach(function (it) {
                if (it.fileName) {
                    try {
                        var bin = atob(it.base64 || ''); var bytes = new Uint8Array(bin.length);
                        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                        fd.append(it.key, new Blob([bytes], { type: it.contentType || 'application/octet-stream' }), it.fileName);
                    } catch (e) {}
                } else {
                    fd.append(it.key, String(it.value == null ? '' : it.value));
                }
            });
            var bheaders = makeHeaders('');
            return fetchWithTimeout(SITE + path, { method: 'POST', credentials: 'include', headers: bheaders, body: fd, cache: 'no-store' }, opts.readTimeout || 180000).then(function (res) {
                return res.text().then(function (text) {
                    var data = text;
                    try { data = JSON.parse(text); } catch (e) {}
                    return { status: res.status, data: data };
                });
            });
        });
    }

    function accountResetGuest(error) {
        state.account = { status: 'guest', loading: false, error: error || '', data: null, cached: false, at: 0 };
    }

    function loadAccount(manual) {
        var s = getSession();
        if (!s) { accountResetGuest(''); renderAccount(); return Promise.resolve(); }
        if (state.account.loading) return Promise.resolve();
        state.account.loading = true;
        state.account.error = '';
        renderAccount();

        if (!state.online) {
            state.account.loading = false;
            var snapOff = readAccountSnap(s.username);
            if (!state.account.data && snapOff) {
                state.account = { status: 'in', loading: false, error: '', data: snapOff.data, cached: true, at: snapOff.at || 0 };
            } else if (state.account.data) {
                state.account.cached = true;
            } else {
                state.account.error = 'Нет сети — не удалось загрузить статистику аккаунта.';
            }
            renderAccount();
            if (manual) toast('Нет сети — статистика недоступна');
            return Promise.resolve();
        }

        return apiCall('/api/app-account/', {
            headers: { 'Cookie': 'sessionid=' + s.key, 'Accept': 'application/json' },
            csrf: false
        }).then(function (r) {
            state.account.loading = false;
            if (r.status === 200 && r.data && r.data.status === 'success') {
                if (r.data.csrf) { s.csrf = r.data.csrf; setSession(s); }
                state.account = { status: 'in', loading: false, error: '', data: r.data, cached: false, at: Date.now() };
                if (F && F.onAccountUpdated) F.onAccountUpdated(r.data);
                writeAccountSnap(s.username, r.data);
                renderAccount();
                renderAll();
                if (manual) toast('Статистика обновлена');
                return;
            }
            if (r.status === 401 || r.status === 403) {
                var oldUser = state.account.data && state.account.data.user ? state.account.data.user.username : s.username;
                if (oldUser) { try { localStorage.removeItem(accountSnapKey(oldUser)); } catch (e) {} }
                setSession(null);
                accountResetGuest('Сессия истекла — войдите снова.');
                renderAccount();
                return;
            }
            throw new Error((r.data && r.data.message) || ('HTTP ' + r.status));
        }).catch(function () {
            state.account.loading = false;
            var snap = readAccountSnap(s.username);
            if (!state.account.data && snap) {
                state.account = { status: 'in', loading: false, error: '', data: snap.data, cached: true, at: snap.at || 0 };
            } else if (state.account.data) {
                state.account.cached = true;
            }
            if (state.account.data) {
                state.account.error = 'Нет связи с сайтом — показаны сохранённые данные'
                    + (state.account.at ? ' от ' + fmtDateTime(state.account.at) : '') + '.';
            } else {
                state.account.error = 'Не удалось получить данные аккаунта. Проверьте интернет и попробуйте снова.';
            }
            renderAccount();
            if (manual) toast('Не удалось обновить статистику');
        });
    }

    function accountLogin(username, password) {
        username = String(username || '').trim();
        password = String(password || '');
        if (!username || !password) {
            state.account.error = 'Введите логин и пароль.';
            renderAccount();
            return;
        }
        if (!state.online) {
            state.account.error = 'Нужен интернет, чтобы войти в аккаунт.';
            renderAccount();
            return;
        }
        if (state.account.loading) return;
        state.account = { status: 'guest', loading: true, error: '', data: null, cached: false, at: 0 };
        renderAccount();
        apiCall('/api/app-login/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: { username: username, password: password }
        }).then(function (r) {
            if (r.status === 200 && r.data && r.data.status === 'success' && r.data.session) {
                setSession({ key: r.data.session, username: (r.data.user && r.data.user.username) || username, csrf: r.data.csrf || '' });
                state.account = { status: 'in', loading: false, error: '', data: null, cached: false, at: 0 };
                haptic();
                toast('Вход выполнен');
                return loadAccount(false);
            }
            var msg = (r.data && r.data.message) || ((r.status === 400 || r.status === 401 || r.status === 403)
                ? 'Неверный логин или пароль.' : 'Не удалось войти (HTTP ' + r.status + ').');
            throw new Error(msg);
        }).catch(function (e) {
            setSession(null);
            var msg = String((e && e.message) || '');
            if (!msg || /failed to fetch|network|timeout|load failed/i.test(msg)) msg = 'Нет связи с сайтом. Проверьте интернет.';
            accountResetGuest(msg);
            renderAccount();
        });
    }

    function accountLogout() {
        var s = getSession();
        var uname = state.account.data && state.account.data.user ? state.account.data.user.username : (s && s.username);
        if (s && state.online) {
            apiCall('/api/app-logout/', {
                method: 'POST',
                headers: { 'Cookie': 'sessionid=' + s.key, 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: {}
            }).catch(function () {});
        }
        if (uname) { try { localStorage.removeItem(accountSnapKey(uname)); } catch (e) {} }
        setSession(null);
        accountResetGuest('');
        haptic();
        renderAccount();
        if (F && F.onLoggedOut) { try { F.onLoggedOut(); } catch (e) {} }
        toast('Вы вышли из аккаунта');
    }

    /* Выход после удаления аккаунта в экране «Профиль» */
    function accountAfterDelete() {
        var s = getSession();
        var uname = (state.account.data && state.account.data.user && state.account.data.user.username) || (s && s.username);
        if (uname) { try { localStorage.removeItem(accountSnapKey(uname)); } catch (e) {} }
        setSession(null);
        accountResetGuest('');
        renderAccount();
        renderAll();
    }

    /* Отметить уведомления аккаунта прочитанными (кнопка в шторке) */
    function markNotesSeen() {
        var s = getSession();
        if (!s) return;
        var d = state.account.data || {};
        var ids = (Array.isArray(d.notifications) ? d.notifications : []).map(function (n) { return n.id; });
        if (!ids.length) { toast('Новых уведомлений нет'); return; }
        apiCall('/api/notifications/seen/', { method: 'POST', body: { ids: ids } }).then(function (r) {
            if (r.status === 200 && r.data && r.data.status === 'success') {
                toast('Уведомления прочитаны');
                loadAccount(false);
            } else {
                toast('Не удалось отметить уведомления');
            }
        }).catch(function () { toast('Нет связи с сайтом'); });
    }

    /* ---------- Разметка шторки «Об аккаунте» ---------- */
    function accStat(val, label) {
        return '<div class="acc-stat"><b>' + esc(val) + '</b><span>' + esc(label) + '</span></div>';
    }
    function accLink(screen, icon, title, sub) {
        return '<button type="button" class="acc-link" data-action="mg-screen" data-screen="' + esc(screen) + '">'
            + '<span class="acc-link-ico">' + icon + '</span>'
            + '<span class="acc-link-text"><span class="acc-link-title">' + esc(title) + '</span>'
            + '<span class="acc-link-sub">' + esc(sub) + '</span></span>'
            + '<span class="acc-arrow">→</span></button>';
    }
    function accSiteLink(url, title, sub) {
        return '<button type="button" class="acc-link" data-action="open-site" data-url="' + esc(url) + '">'
            + '<span class="acc-link-ico">' + window.MGI.globe + '</span>'
            + '<span class="acc-link-text"><span class="acc-link-title">' + esc(title) + '</span>'
            + '<span class="acc-link-sub">' + esc(sub) + '</span></span>'
            + '<span class="acc-arrow">↗</span></button>';
    }
    function emoIcon(s) {
        return '<span style="font-size:15px;line-height:1" aria-hidden="true">' + s + '</span>';
    }

    function localStatsHtml() {
        var s = readStats();
        var offCount = offlineEntries().length;
        return '<div class="acc-section">'
            + '<div class="acc-sec-head"><h3>На этом устройстве</h3><span>локальная статистика</span></div>'
            + '<div class="acc-stats">'
            + accStat(s.launches, 'запусков игр')
            + accStat(Object.keys(s.byGame).length, 'игр опробовано')
            + accStat(offCount, 'скачано игр')
            + accStat(offlineSizeLabel(), 'офлайн-кэш')
            + accStat(s.days.length, 'дней с приложением')
            + accStat(s.opens, 'открытий приложения')
            + '</div>'
            + (s.lastGame ? '<div class="acc-line">Последняя игра: <b>' + esc(s.lastGame) + '</b>' + (s.lastAt ? ' · ' + fmtDateTime(s.lastAt) : '') + '</div>' : '')
            + '</div>';
    }

    function accountGuestHtml() {
        var a = state.account, loading = !!a.loading;
        return '<div class="acc-guest">'
            + '<div class="acc-welcome"><div class="acc-welcome-mark">' + ICON.user + '</div>'
            + '<div><b>Войдите в аккаунт сайта</b><span>Уровень, серия дней, достижения, задания и рекорды появятся прямо здесь. Логин и пароль — как на iamxaos.pythonanywhere.com.</span></div></div>'
            + (a.error ? '<div class="acc-error">' + esc(a.error) + '</div>' : '')
            + '<form class="acc-form" id="accLoginForm" novalidate>'
            + '<label class="acc-field"><span>Логин</span><input type="text" id="accLoginUser" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Имя пользователя"' + (loading ? ' disabled' : '') + '></label>'
            + '<label class="acc-field"><span>Пароль</span><input type="password" id="accLoginPass" name="password" autocomplete="current-password" placeholder="Пароль"' + (loading ? ' disabled' : '') + '></label>'
            + '<button type="submit" class="btn primary block"' + (loading ? ' disabled' : '') + '>' + (loading ? '<span class="spin sm"></span> Вхожу…' : 'Войти в аккаунт') + '</button>'
            + '</form>'
            + '<div class="acc-note">Логин и пароль отправляются только на сайт iamxaos.pythonanywhere.com по HTTPS и в приложении не сохраняются. Без входа доступны каталог и скачанные игры.</div>'
            + '</div>'
            + localStatsHtml()
            + '<div class="acc-links">'
            + accLink('profile', window.MGI.id, 'Профиль и вход', 'Регистрация, смена пароля, безопасность')
            + accLink('my-games', window.MGI.pad, 'Мои игры', 'Черновики, модерация, правка')
            + accLink('add-game', emoIcon('＋'), 'Добавить игру', 'HTML, Python, ZIP или Godot Web')
            + accLink('rooms', window.MGI.bolt, 'Онлайн-комнаты', 'Крестики-нолики, 4 в ряд, игры на двоих')
            + accLink('lan', window.MGI.lan, 'Игра по локальной сети (LAN)', 'Без интернета — Wi-Fi или точка доступа')
            + accLink('news', window.MGI.news, 'Новости проекта', 'Что нового на сайте и в приложении')
            + accSiteLink('/two/', 'Открыть сайт', 'iamxaos.pythonanywhere.com')
            + '</div>'
            + '<div class="acc-swipe-hint">Свайп вправо по шторке или тап по фону — закрыть</div>';
    }

    function accountInHtml() {
        var a = state.account, d = a.data || {};
        var u = d.user || {}, lvl = d.level || {}, rep = d.reputation || {}, season = d.season || {};
        var ach = d.achievements || {}, games = d.games || {}, me = season.me || {};
        var html = '';

        html += '<div class="acc-hero">'
            + '<div class="acc-avatar">' + esc(String(u.username || '?').charAt(0).toUpperCase()) + '</div>'
            + '<div class="acc-hero-text"><div class="acc-username">' + esc(u.username || 'Игрок') + '</div>'
            + '<div class="acc-role">' + esc(u.role || 'Игрок') + (u.days != null ? ' · на сайте ' + Number(u.days) + ' дн.' : '') + '</div></div>'
            + '<button type="button" class="icon-btn glass-btn' + (a.loading ? ' busy' : '') + '" data-action="account-refresh" aria-label="Обновить статистику" title="Обновить статистику">' + ICON.refresh + '</button>'
            + '</div>';

        if (a.error) html += '<div class="acc-cached">' + esc(a.error) + '</div>';
        else if (a.cached) html += '<div class="acc-cached">Показаны сохранённые данные' + (a.at ? ' от ' + fmtDateTime(a.at) : '') + '.</div>';

        var lvlNum = Number(lvl.level) || 1;
        var pct = Math.max(0, Math.min(100, Number(lvl.pct) || 0));
        html += '<div class="acc-level"><div class="acc-level-top"><span class="acc-lvl-badge">Ур. ' + esc(lvlNum) + '</span>'
            + '<span>' + esc(Number(lvl.xp) || 0) + ' XP'
            + (Number(lvl.to_next) > 0 ? ' · до следующего ' + esc(Number(lvl.to_next)) + ' XP' : ' · максимум')
            + '</span></div>'
            + '<div class="acc-bar"><i style="width:' + pct + '%"></i></div></div>';

        var seasonVal = me.rank ? '#' + me.rank : '—';
        html += '<div class="acc-section"><div class="acc-sec-head"><h3>Статистика</h3><span>' + esc(d.date || '') + '</span></div>'
            + '<div class="acc-stats">'
            + accStat(Number(d.streak) || 0, 'серия дней')
            + accStat(Number(rep.score) || 0, rep.title || 'репутация')
            + accStat((Number(ach.done) || 0) + '/' + (Number(ach.total) || 0), 'достижения')
            + accStat(Number(games.approved) || 0, 'одобрено игр')
            + accStat(Number(games.views) || 0, 'просмотров игр')
            + accStat(seasonVal, 'место в сезоне' + (season.players ? ' из ' + season.players : ''))
            + '</div>'
            + '<div class="acc-line">Очки сезона: <b>' + (Number(me.points) || 0) + '</b>'
            + (season.number ? ' · неделя #' + Number(season.number) : '')
            + (season.days_left ? ' · до конца ' + Number(season.days_left) + ' дн.' : '')
            + ' · репутация: <b>' + esc(rep.title || 'Новичок') + '</b></div>'
            + '<div class="acc-line">Игр автора: <b>' + (Number(games.total) || 0) + '</b> (одобрено ' + (Number(games.approved) || 0)
            + ', на проверке ' + (Number(games.pending) || 0) + ', черновиков ' + (Number(games.draft) || 0) + ')</div>'
            + '</div>';

        var tasks = Array.isArray(d.tasks) ? d.tasks : [];
        if (tasks.length) {
            html += '<div class="acc-section"><div class="acc-sec-head"><h3>Задания на сегодня</h3><span>'
                + (Number(d.tasks_done) || 0) + '/' + (Number(d.tasks_total) || tasks.length) + ' выполнено</span></div>';
            tasks.forEach(function (t) {
                var goal = Math.max(1, Number(t.goal) || 1), done = Number(t.done) || 0;
                var p = Math.min(100, Math.round(done / goal * 100));
                html += '<div class="acc-task' + (done >= goal ? ' done' : '') + '">'
                    + '<div class="acc-task-top"><b>' + esc(t.title || 'Задание') + '</b><span>' + done + '/' + goal + ' · +' + (Number(t.xp) || 0) + ' XP</span></div>'
                    + '<div class="acc-bar sm"><i style="width:' + p + '%"></i></div>'
                    + (t.hint ? '<div class="acc-task-hint">' + esc(t.hint) + '</div>' : '')
                    + '</div>';
            });
            html += '</div>';
        }

        var achItems = Array.isArray(ach.items) ? ach.items : [];
        if (achItems.length) {
            html += '<div class="acc-section"><div class="acc-sec-head"><h3>Достижения</h3><span>'
                + (Number(ach.done) || 0) + ' из ' + (Number(ach.total) || achItems.length) + '</span></div>';
            achItems.forEach(function (x) {
                html += '<div class="acc-ach' + (x.done ? ' done' : '') + '">'
                    + '<span class="acc-ach-dot">' + (x.done ? ICON.check : '') + '</span>'
                    + '<div class="acc-ach-text"><b>' + esc(x.title || '') + '</b><span>' + esc(x.desc || '') + '</span></div>'
                    + (x.multi ? '<em>' + (Number(x.cur) || 0) + '/' + (Number(x.target) || 1) + '</em>' : '')
                    + '</div>';
            });
            html += '</div>';
        }

        var bs = Array.isArray(d.builtin_scores) ? d.builtin_scores : [];
        var cs = Array.isArray(d.custom_scores) ? d.custom_scores : [];
        html += '<div class="acc-section"><div class="acc-sec-head"><h3>Рекорды</h3><span>встроенные и игры сообщества</span></div>';
        if (!bs.length && !cs.length) {
            html += '<div class="acc-empty">Рекордов пока нет. Сыграйте во встроенную игру и попадите в таблицу лидеров.</div>';
        }
        bs.forEach(function (r) {
            html += '<div class="acc-rec"><span class="acc-rec-rank">' + (r.rank ? '#' + Number(r.rank) : '★') + '</span>'
                + '<span class="acc-rec-name">' + esc(r.title || r.game_key || 'Игра') + '</span>'
                + '<span class="acc-rec-score">' + (Number(r.score) || 0) + '</span></div>';
        });
        cs.forEach(function (r) {
            html += '<div class="acc-rec"><span class="acc-rec-rank">' + window.MGI.pad + '</span>'
                + '<span class="acc-rec-name">' + esc(r.name || 'Игра сообщества') + '</span>'
                + '<span class="acc-rec-score">' + (Number(r.score) || 0) + '</span></div>';
        });
        html += '</div>';

        html += localStatsHtml();

        /* Уведомления сайта (отзывы, оценки, ответы, жалобы) */
        var notes = Array.isArray(d.notifications) ? d.notifications : [];
        var unseen = Number(d.notifications_unseen) || 0;
        if (notes.length) {
            html += '<div class="acc-section"><div class="acc-sec-head"><h3>Уведомления</h3>'
                + (unseen ? '<button type="button" class="acc-seen-btn" data-action="mg-seen-notes">Прочитать все (' + unseen + ')</button>' : '<span>все прочитаны</span>')
                + '</div>';
            notes.slice(0, 12).forEach(function (n) {
                html += '<div class="acc-note-item' + (n.seen ? '' : ' unread') + '">'
                    + '<span class="acc-note-dot"></span>'
                    + '<div class="acc-note-text">' + esc(n.text || '') + '<em>' + esc(n.created || '') + '</em></div>'
                    + '</div>';
            });
            html += '</div>';
        }

        var isMod = (u.role === 'Модератор' || u.role === 'Владелец сайта');
        var isOwner = (u.role === 'Владелец сайта');
        html += '<div class="acc-links">'
            + accLink('profile', window.MGI.id, 'Профиль и безопасность', 'Данные аккаунта, пароль, удаление')
            + accLink('my-games', window.MGI.pad, 'Мои игры', 'Черновики, модерация, правка')
            + accLink('add-game', emoIcon('＋'), 'Добавить игру', 'HTML, Python, ZIP или Godot Web')
            + accLink('rooms', window.MGI.bolt, 'Онлайн-комнаты', 'Игры на двоих по коду комнаты')
            + accLink('lan', window.MGI.lan, 'Игра по локальной сети (LAN)', 'Без интернета — Wi-Fi или точка доступа')
            + accLink('news', window.MGI.news, 'Новости проекта', isOwner ? 'Чтение и публикация новостей' : 'Что нового на сайте')
            + (isMod ? accLink('moderation', window.MGI.shield, 'Модерация', isOwner ? 'Проверка игр, жалобы, модераторы' : 'Проверка игр и жалоб') : '')
            + accSiteLink('/two/', 'Открыть сайт', 'iamxaos.pythonanywhere.com')
            + '</div>'
            + '<button type="button" class="btn ghost block acc-logout" data-action="account-logout">Выйти из аккаунта</button>'
            + '<div class="acc-swipe-hint">Свайп вправо по шторке или тап по фону — закрыть</div>';
        return html;
    }

    function renderAccount() {
        var body = $('accountBody'), head = $('accountHeadTitle');
        var s = getSession(), a = state.account;
        var logged = !!(s && a.data);
        var title = (a.data && a.data.user && a.data.user.username) || (s ? (a.loading ? 'Загрузка…' : 'Аккаунт') : 'Гость');
        if (head) head.textContent = title;
        var dot = $('accDot'), btn = $('accountBtn');
        if (dot) dot.hidden = !logged;
        if (btn) btn.classList.toggle('on', logged);

        var tt = $('accTeaserTitle'), ts = $('accTeaserSub');
        if (tt && ts) {
            if (logged) {
                var d = a.data || {}, u = d.user || {}, lvl = d.level || {}, ach = d.achievements || {};
                tt.textContent = (u.username || 'Аккаунт') + ' · Ур. ' + (Number(lvl.level) || 1);
                ts.textContent = 'Серия ' + (Number(d.streak) || 0) + ' дн. · достижения '
                    + (Number(ach.done) || 0) + '/' + (Number(ach.total) || 0) + ' · нажмите, чтобы открыть';
            } else if (s && a.loading) {
                tt.textContent = 'Загрузка аккаунта…';
                ts.textContent = 'Секунду, получаю статистику с сайта';
            } else {
                tt.textContent = 'Об аккаунте';
                ts.textContent = 'Свайп от правого края экрана или нажмите, чтобы открыть';
            }
        }

        if (!body) return;
        var html;
        if (logged) html = accountInHtml();
        else if (s && a.loading) html = '<div class="acc-loading"><span class="spin"></span><span>Загружаю статистику аккаунта…</span></div>';
        else if (s) html = accountFailHtml(s);
        else html = accountGuestHtml();
        body.innerHTML = html;
    }

    function accountFailHtml(s) {
        var a = state.account;
        return '<div class="acc-guest">'
            + '<div class="acc-error">' + esc(a.error || 'Не удалось загрузить статистику аккаунта.') + '</div>'
            + '<div class="acc-note">Вы вошли как <b>' + esc(s.username || 'игрок') + '</b>. Можно повторить загрузку или выйти из аккаунта.</div>'
            + '<button type="button" class="btn primary block' + (a.loading ? ' busy' : '') + '" data-action="account-refresh">' + ICON.refresh + ' Повторить</button>'
            + '<button type="button" class="btn ghost block" data-action="account-logout">Выйти из аккаунта</button>'
            + '</div>'
            + localStatsHtml();
    }

    function openAccount() {
        if (state.player) return;
        closeSheet();
        haptic();
        state.accountOpen = true;
        var d = $('accountDrawer'), b = $('accountBackdrop');
        if (d) { d.classList.add('open'); d.setAttribute('aria-hidden', 'false'); }
        if (b) b.classList.add('open');
        renderAccount();
        if (getSession() && (state.account.loading || !state.account.data || Date.now() - state.account.at >= ACCOUNT_TTL)) loadAccount(false);
    }
    function closeAccount() {
        if (!state.accountOpen) return;
        state.accountOpen = false;
        var d = $('accountDrawer'), b = $('accountBackdrop');
        if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); }
        if (b) b.classList.remove('open');
    }

    /* ---------- Liquid glass: перетекающая капля в нижней панели (порт GlassBar сайта) ---------- */
    function initGlassBar() {
        if (glassBuilt) return;
        var bar = $('tabbar'), ind = $('tabInd');
        if (!bar || !ind) return;
        var tabs = bar.querySelectorAll('.tab');
        if (!tabs.length) return;
        glassBuilt = true;
        var reduce = false;
        try { reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
        var insetV = 5, cur = null;

        function rect(el) {
            return { l: el.offsetLeft, w: el.offsetWidth, t: el.offsetTop + insetV, h: el.offsetHeight - 2 * insetV };
        }
        function put(el) {
            if (!el || !el.offsetWidth) { ind.style.opacity = '0'; cur = null; return; }
            var a = rect(el);
            ind.style.left = a.l + 'px'; ind.style.width = a.w + 'px';
            ind.style.top = a.t + 'px'; ind.style.height = a.h + 'px';
            ind.style.opacity = '1'; cur = el;
        }
        function move(el) {
            if (!el) { ind.style.opacity = '0'; cur = null; return; }
            var b = rect(el);
            if (!cur || cur === el || reduce || !ind.animate) { put(el); return; }
            var a = { l: ind.offsetLeft, w: ind.offsetWidth };
            var l = Math.min(a.l, b.l), rr = Math.max(a.l + a.w, b.l + b.w);
            ind.style.top = b.t + 'px'; ind.style.height = b.h + 'px';
            ind.style.left = b.l + 'px'; ind.style.width = b.w + 'px';
            ind.style.opacity = '1'; cur = el;
            try {
                ind.animate([
                    { left: a.l + 'px', width: a.w + 'px', transform: 'scaleY(1)' },
                    { left: l + 'px', width: (rr - l) + 'px', transform: 'scaleY(.86)', offset: 0.42 },
                    { left: b.l + 'px', width: b.w + 'px', transform: 'scaleY(1.06)', offset: 0.78 },
                    { left: b.l + 'px', width: b.w + 'px', transform: 'scaleY(1)' }
                ], { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)' });
            } catch (e) {}
        }
        function activeTab() { return bar.querySelector('.tab.on') || tabs[0]; }
        function place() { put(activeTab()); }
        function moveActive() { move(activeTab()); }
        tabBar = { move: moveActive, place: place, refresh: place };

        place();
        window.addEventListener('resize', place);
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(place).catch(function () {});
        setTimeout(place, 350);
    }

    /* ---------- Свайп от правого края открывает шторку «Об аккаунте» ---------- */
    var swipe = null;
    function bindAccountSwipe() {
        document.addEventListener('touchstart', function (e) {
            if (!e.touches || e.touches.length !== 1) { swipe = null; return; }
            var t = e.touches[0];
            if (state.player) { swipe = null; return; }
            if (state.accountOpen) {
                var tg = e.target;
                if (tg && tg.closest && tg.closest('input,textarea,select,button,a,label')) { swipe = null; return; }
                swipe = { mode: 'close', x: t.clientX, y: t.clientY };
            } else if (!state.detailId && t.clientX >= (window.innerWidth || 0) - 30) {
                swipe = { mode: 'open', x: t.clientX, y: t.clientY };
            } else {
                swipe = null;
            }
        }, { passive: true });
        document.addEventListener('touchmove', function (e) {
            if (!swipe || !e.touches || !e.touches.length) return;
            var t = e.touches[0];
            var dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
            if (Math.abs(dy) > Math.abs(dx) + 8) { swipe = null; return; }
            if (swipe.mode === 'open' && dx <= -55) { swipe = null; openAccount(); }
            else if (swipe.mode === 'close' && dx >= 55) { swipe = null; closeAccount(); }
        }, { passive: true });
        document.addEventListener('touchend', function () { swipe = null; }, { passive: true });
        document.addEventListener('touchcancel', function () { swipe = null; }, { passive: true });
    }

    /* ---------- Подробности игры (шторка) ---------- */
    function mustOnlineReason(g) { return canDownloadCommunity(g); }

    function canDownloadCommunity(g) {
        if (g.is_godot) return { ok: false, reason: 'Godot-игры запускаются только онлайн: им нужны файлы с сервера.' };
        if (!g.code) return { ok: false, reason: 'У этой игры нет кода для локального запуска.' };
        if (/pyodide/i.test(String(g.code))) return { ok: false, reason: 'Python-играм (Pyodide) нужен интернет — сохранить их офлайн пока нельзя.' };
        return { ok: true, reason: '' };
    }

    function detailHtml(g) {
        var acc = accentFor(g), img = safeUrl(g.cover_image);
        var saved = !!state.offline[gKey(g.id)];
        var chk = canDownloadCommunity(g);
        var rCount = Number(g.ratings_count) || 0, rAvg = Number(g.rating_avg) || 0;
        var badges = '';
        if (g.is_godot) badges += '<span class="badge godot">Godot Web</span>';
        if (g.is_multi_file) badges += '<span class="badge">Проект</span>';
        if (g.multiplayer_enabled) badges += '<span class="badge mp">2 игрока</span>';
        badges += '<span class="badge">' + esc(PLATFORMS[g.compatibility] || 'Любая платформа') + '</span>';
        if (saved) badges += '<span class="badge off">Скачана</span>';

        var dlBtn;
        if (saved) {
            dlBtn = '<button type="button" class="btn coral" data-action="rm-community" data-id="' + Number(g.id) + '">' + ICON.trash + ' Удалить офлайн</button>';
        } else if (chk.ok) {
            dlBtn = '<button type="button" class="btn ghost" data-action="dl-community" data-id="' + Number(g.id) + '">' + ICON.dl + ' Скачать</button>';
        } else {
            dlBtn = '<button type="button" class="btn ghost" disabled>Только онлайн</button>';
        }
        var note = '';
        if (saved) note = '<div class="det-note ok">Игра сохранена на устройстве и запустится без интернета.</div>';
        else if (!chk.ok) note = '<div class="det-note warn">' + esc(chk.reason) + '</div>';
        else if (collectExternal(String(g.code || '')).length) note = '<div class="det-note">В игре есть внешние библиотеки — при скачивании они будут встроены в офлайн-копию (нужен интернет).</div>';
        else note = '<div class="det-note">Скачайте игру, чтобы играть без интернета.</div>';

        var desc = String(g.description || '').trim();
        return '<div class="det-head">'
            + '<div class="det-cover" style="--acc:' + acc + '">' + esc(letterOf(g)) + (img ? '<img src="' + esc(img) + '" alt="" onerror="this.remove()">' : '') + '</div>'
            + '<div class="det-info"><div class="det-title">' + esc(cap(g.name || 'Без названия')) + '</div>'
            + '<div class="det-author">' + esc(authorOf(g)) + '</div>'
            + '<div class="det-badges">' + badges + '</div></div>'
            + '</div>'
            + '<p class="det-desc' + (desc ? '' : ' empty-desc') + '">' + (desc ? esc(desc) : 'Автор не добавил описание.') + '</p>'
            + '<div class="det-stats">'
            + '<div class="stat"><b>' + (rCount ? rAvg.toFixed(1) + ' ★' : '—') + '</b><span>' + (rCount ? 'оценок: ' + rCount : 'нет оценок') + '</span></div>'
            + '<div class="stat"><b>' + (Number(g.views) || 0) + '</b><span>просмотров</span></div>'
            + '<div class="stat"><b>' + (Number(g.comments_count) || 0) + '</b><span>комментариев</span></div>'
            + '</div>'
            + '<div class="det-actions">'
            + '<button type="button" class="btn primary grow" data-action="play-community" data-id="' + Number(g.id) + '">' + ICON.play + ' Играть</button>'
            + dlBtn
            + '</div>'
            + (g.multiplayer_enabled && !g.is_godot
                ? '<button type="button" class="btn ghost block det-lan" data-action="mg-open-lan" data-id="' + Number(g.id) + '">Игра по локальной сети (LAN)</button>'
                : '')
            + note
            + '<div class="det-extra" id="detExtra"></div>'
            + '<button type="button" class="det-site" data-action="open-site" data-url="/game/' + Number(g.id) + '/">Открыть страницу игры на сайте ↗</button>';
    }

    function openDetail(id) {
        var g = findGame(id);
        if (!g) { toast('Игра не найдена — обновите каталог'); return; }
        haptic();
        state.detailId = Number(g.id) || 0;
        renderSheet();
        var sh = $('sheet'), bd = $('sheetBackdrop');
        if (sh) { sh.scrollTop = 0; sh.classList.add('open'); sh.setAttribute('aria-hidden', 'false'); }
        if (bd) bd.classList.add('open');
    }

    function closeSheet() {
        if (!state.detailId) return;
        state.detailId = 0;
        var sh = $('sheet'), bd = $('sheetBackdrop');
        if (sh) { sh.classList.remove('open'); sh.setAttribute('aria-hidden', 'true'); }
        if (bd) bd.classList.remove('open');
    }

    /* ---------- Скачивание и удаление офлайн-игр ---------- */
    function fetchBuiltinHtml(b) {
        return fetchWithTimeout(SITE + b.path + '?_=' + Date.now(), {
            headers: { 'Accept': 'text/html' },
            cache: 'no-store'
        }, 20000).then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.text();
        }).then(function (html) {
            if (!html || html.length < 200 || !/<html/i.test(html)) throw new Error('bad html');
            return html;
        });
    }

    function makeBuiltinRecord(b, html) {
        return { k: bKey(b.key), kind: 'builtin', key: b.key, title: b.title, sub: b.sub, path: b.path, accent: b.accent, mark: b.mark, html: html, savedAt: Date.now() };
    }

    function downloadBuiltin(b) {
        if (!state.online) { toast('Нужен интернет, чтобы скачать игру'); return Promise.resolve(false); }
        return fetchBuiltinHtml(b).then(function (html) {
            var rec = makeBuiltinRecord(b, html);
            return dbSet(rec.k, rec).then(function () {
                state.offline[rec.k] = rec;
                statsRecordDownload();
                haptic();
                renderAll();
                toast('«' + b.title + '» доступна офлайн');
                return true;
            });
        }).catch(function () {
            toast('Не удалось скачать «' + b.title + '». Проверьте интернет.');
            return false;
        });
    }

    function toggleBuiltinOffline(key) {
        var bk = bKey(key), b = getBuiltin(key);
        if (!b) return;
        if (state.offline[bk]) { removeOfflineByKey(bk); return; }
        if (state.downloadingAll) { toast('Подождите, идёт скачивание…'); return; }
        downloadBuiltin(b);
    }

    function downloadAllBuiltin() {
        if (state.downloadingAll) return;
        if (!state.online) { toast('Нужен интернет, чтобы скачать игры'); return; }
        var queue = BUILTIN.slice();
        state.downloadingAll = { done: 0, total: queue.length };
        renderOffline();
        var ok = 0, fail = 0;
        function next() {
            if (!queue.length) {
                state.downloadingAll = null;
                renderAll();
                toast(fail ? ('Сохранено ' + ok + ' из ' + BUILTIN.length + ', не удалось: ' + fail) : 'Все встроенные игры сохранены');
                return;
            }
            var b = queue.shift();
            fetchBuiltinHtml(b).then(function (html) {
                var rec = makeBuiltinRecord(b, html);
                return dbSet(rec.k, rec).then(function () { state.offline[rec.k] = rec; ok++; statsRecordDownload(); });
            }).catch(function () { fail++; }).then(function () {
                state.downloadingAll.done++;
                renderAll();
                next();
            });
        }
        next();
    }

    function removeOfflineByKey(key) {
        return dbDel(key).then(function () {
            delete state.offline[key];
            renderAll();
            if (state.accountOpen) renderAccount();
            toast('Удалено из скачанных');
        }).catch(function () { toast('Не удалось удалить игру'); });
    }

    function saveCommunityOffline(g) {
        var chk = canDownloadCommunity(g);
        if (!chk.ok) { toast(chk.reason); return Promise.resolve(false); }
        if (!state.online) { toast('Нужен интернет, чтобы скачать игру'); return Promise.resolve(false); }
        var id = Number(g.id);
        if (savingCommunity[id]) return Promise.resolve(false);
        savingCommunity[id] = true;
        toast('Готовлю офлайн-копию «' + (g.name || 'Игры') + '»…', 1600);
        return inlineExternalDeps(g.code).then(function (code) {
            var rec = {
                k: gKey(g.id), kind: 'community', id: id,
                name: g.name || 'Игра', author: g.author || 'Аноним', category: g.category || '',
                description: g.description || '', code: code, cover: g.cover_image || '',
                cart_color: g.cart_color || '', accent: accentFor(g), savedAt: Date.now(),
                multiplayer_enabled: !!g.multiplayer_enabled,
                leaderboard_enabled: !!g.leaderboard_enabled
            };
            return dbSet(rec.k, rec).then(function () {
                state.offline[rec.k] = rec;
                statsRecordDownload();
                haptic();
                renderAll();
                toast('«' + rec.name + '» сохранена офлайн');
                return true;
            });
        }).catch(function () {
            toast('Не удалось сохранить «' + (g.name || 'игру') + '» офлайн. Проверьте интернет.');
            return false;
        }).then(function (ok) {
            delete savingCommunity[id];
            return ok;
        });
    }

    /* Внешние библиотеки (CDN) в коде игры встраиваем в офлайн-копию,
       чтобы она запускалась без интернета. */
    function collectExternal(code) {
        var items = [], m;
        var reScript = /<script\b([^>]*?)\bsrc\s*=\s*(["'])(https?:\/\/[^"']+)\2([^>]*)>\s*<\/script>/gi;
        while ((m = reScript.exec(code))) {
            items.push({ start: m.index, end: reScript.lastIndex, kind: 'script', url: m[3], attrs: m[1] + ' ' + m[4] });
        }
        var reLink = /<link\b([^>]*?)href\s*=\s*(["'])(https?:\/\/[^"']+)\2([^>]*?)\/?>/gi;
        while ((m = reLink.exec(code))) {
            if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(m[0])) continue;
            items.push({ start: m.index, end: reLink.lastIndex, kind: 'stylesheet', url: m[3], attrs: m[1] + m[4] });
        }
        items.sort(function (a, b) { return a.start - b.start; });
        return items;
    }

    function inlineExternalDeps(code) {
        code = String(code || '');
        var items = collectExternal(code);
        if (!items.length) return Promise.resolve(code);
        if (items.length > 8) return Promise.reject(new Error('too many external deps'));
        var total = 0, chain = Promise.resolve();
        items.forEach(function (it) {
            chain = chain.then(function () {
                return fetchWithTimeout(it.url, { headers: { 'Accept': '*/*' }, cache: 'force-cache' }, 30000).then(function (res) {
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    return res.text();
                }).then(function (txt) {
                    total += txt.length;
                    if (total > 4 * 1024 * 1024) throw new Error('external deps too large');
                    if (it.kind === 'script') {
                        if (/\btype\s*=\s*["']?module/i.test(it.attrs)) throw new Error('module script');
                        var attrs = it.attrs.replace(/\s+/g, ' ').trim();
                        it.html = '<script' + (attrs ? ' ' + attrs : '') + '>'
                            + String(txt).replace(/<\/script/gi, '<\\/script') + '<\/script>';
                    } else {
                        it.html = '<style data-href="' + esc(it.url) + '">'
                            + String(txt).replace(/<\/style/gi, '<\\/style') + '<\/style>';
                    }
                });
            });
        });
        return chain.then(function () {
            var out = '', pos = 0;
            items.forEach(function (it) { out += code.slice(pos, it.start) + it.html; pos = it.end; });
            return out + code.slice(pos);
        });
    }

    /* ---------- Плеер ---------- */
    function createGameFrame(code, sdkScript) {
        return '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">'
            + (sdkScript || MP_STUB)
            + '<base href="' + SITE + '/">'
            + EXIT_SCRIPT + BRIDGE_SCRIPT
            + '<style>html,body{margin:0;padding:0;height:100%;overflow:auto;background:#000;color:#fff;}</style>'
            + '</head><body>' + String(code || '') + '</body></html>';
    }

    function prepareBuiltinHtml(html, b) {
        var inject = '<base href="' + SITE + '/">' + EXIT_SCRIPT + BRIDGE_SCRIPT;
        var out = String(html || '');
        if (/<head[^>]*>/i.test(out)) out = out.replace(/<head[^>]*>/i, function (m) { return m + inject; });
        else out = inject + out;
        return out;
    }

    function setPlayerBar() {
        if (!state.player) return;
        var t = $('playerTitle'), s = $('playerSub');
        if (t) t.textContent = state.player.title || 'Игра';
        if (s) s.textContent = state.player.subtitle || '';
    }

    function clearPlayerTimer() {
        if (playerTimeout) { clearTimeout(playerTimeout); playerTimeout = null; }
    }

    function armPlayerTimer() {
        clearPlayerTimer();
        playerTimeout = setTimeout(function () {
            if (!state.player || playerDone) return;
            var t = $('playerLoaderText');
            if (t) t.textContent = 'Долго загружается… Проверьте подключение к интернету.';
        }, 15000);
    }

    function showPlayerLoading(text) {
        playerDone = false;
        var l = $('playerLoader');
        if (l) l.classList.remove('hide');
        var e = $('playerError');
        if (e) e.hidden = true;
        var t = $('playerLoaderText');
        if (t) t.textContent = text || 'Загрузка игры…';
        armPlayerTimer();
    }

    function openPlayer(opts) {
        opts = opts || {};
        state.player = { title: opts.title || 'Игра', subtitle: opts.subtitle || '', shareUrl: opts.shareUrl || SITE + '/two/', waiting: false };
        playerDone = false;
        setPlayerBar();
        var err = $('playerError');
        if (err) err.hidden = true;
        var toastEl = $('toast');
        if (toastEl) toastEl.classList.add('top');
        var pl = $('player');
        if (pl) { pl.classList.add('open'); pl.setAttribute('aria-hidden', 'false'); }
        if (window.MGPacmanBg) window.MGPacmanBg.setPaused(true);
        if (state.accountOpen) closeAccount();
        showPlayerLoading(opts.subtitle === 'Загрузка с сайта…' ? 'Загружаю игру с сайта…' : 'Загрузка игры…');
    }

    function setFrameHtml(html) {
        var f = $('gameFrame');
        if (!f) return;
        showPlayerLoading('Загрузка игры…');
        state.player.waiting = true;
        f.removeAttribute('src');
        f.srcdoc = html;
    }

    function setFrameUrl(url) {
        var f = $('gameFrame');
        if (!f) return;
        showPlayerLoading('Загрузка игры…');
        state.player.waiting = true;
        f.removeAttribute('srcdoc');
        f.src = url;
    }

    function showPlayerError(text) {
        clearPlayerTimer();
        playerDone = true;
        if (state.player) state.player.waiting = false;
        var l = $('playerLoader');
        if (l) l.classList.add('hide');
        var e = $('playerError');
        if (e) { var t = $('playerErrorText'); if (t) t.textContent = text; e.hidden = false; }
    }

    function closePlayer() {
        if (!state.player) return;
        state.player = null;
        clearPlayerTimer();
        if (F && F.onPlayerClosed) { try { F.onPlayerClosed(); } catch (e) {} }
        var pl = $('player'), toastEl = $('toast');
        if (pl) { pl.classList.remove('open'); pl.setAttribute('aria-hidden', 'true'); }
        if (toastEl) toastEl.classList.remove('top');
        if (window.MGPacmanBg) window.MGPacmanBg.setPaused(false);
        setTimeout(function () {
            if (state.player) return;
            var f = $('gameFrame');
            if (f) { try { f.removeAttribute('srcdoc'); f.src = 'about:blank'; } catch (e) {} }
            var l = $('playerLoader');
            if (l) l.classList.add('hide');
            var e = $('playerError');
            if (e) e.hidden = true;
        }, 330);
    }

    function playBuiltin(key) {
        var b = getBuiltin(key);
        if (!b) return;
        haptic();
        var rec = state.offline[bKey(key)];
        if (rec && rec.html) {
            statsRecordLaunch('builtin:' + b.key, b.title);
            openPlayer({ title: b.title, subtitle: 'Офлайн-копия', shareUrl: SITE + b.path });
            setFrameHtml(prepareBuiltinHtml(rec.html, b));
            return;
        }
        if (!state.online) {
            toast('Нет интернета. Скачайте игру заранее — кнопка ↓ на карточке.');
            return;
        }
        statsRecordLaunch('builtin:' + b.key, b.title);
        openPlayer({ title: b.title, subtitle: 'Загрузка с сайта…', shareUrl: SITE + b.path });
        fetchBuiltinHtml(b).then(function (html) {
            if (!state.player) return;
            state.player.subtitle = 'Онлайн';
            setPlayerBar();
            setFrameHtml(prepareBuiltinHtml(html, b));
        }).catch(function () {
            if (!state.player) return;
            showPlayerError('Не удалось загрузить игру. Проверьте интернет и попробуйте снова. Или скачайте её заранее — кнопка ↓ на карточке.');
        });
    }

    function playCommunity(g, opts) {
        if (!g) return;
        haptic();
        closeSheet();
        var shareUrl = SITE + '/game/' + Number(g.id) + '/';
        if (g.is_godot) {
            if (!state.online) { toast('Godot-игра запускается только онлайн'); return; }
            var url = g.godot_url ? (SITE + (String(g.godot_url).charAt(0) === '/' ? g.godot_url : '/' + g.godot_url)) : '';
            if (!url) { toast('У игры не указан адрес Godot-экспорта'); return; }
            statsRecordLaunch(gKey(g.id), g.name || 'Godot-игра');
            openPlayer({ title: g.name || 'Godot-игра', subtitle: 'Godot Web · онлайн', shareUrl: shareUrl });
            setFrameUrl(url);
            return;
        }
        var code = g.code || '';
        if (!code) { toast('У игры нет кода для запуска'); return; }
        var offline = !!(opts && opts.offline);
        statsRecordLaunch(gKey(g.id), g.name || 'Игра');
        var subtitle = (opts && opts.subtitle) || (offline ? 'Офлайн-копия' : 'Онлайн');
        openPlayer({ title: g.name || 'Игра', subtitle: subtitle, shareUrl: shareUrl });
        /* LAN-режим: вместо заглушки Multiplayer подставляем SDK, который
           общается с родительским окном (см. mgs-lan.js). */
        if (opts && opts.lan) state.player.lan = true;
        setFrameHtml(createGameFrame(code, opts && opts.sdk));
    }

    function playCommunityById(id) {
        var g = findGame(id);
        if (!g) { toast('Игра не найдена — обновите каталог'); return; }
        playCommunity(g);
    }

    function playOfflineByKey(key) {
        var rec = state.offline[key];
        if (!rec) { toast('Игра не найдена в скачанных'); return; }
        if (rec.kind === 'builtin') playBuiltin(rec.key);
        else if (rec.kind === 'community') playCommunity(rec, { offline: true });
    }

    /* ---------- Поделиться и открыть сайт ---------- */
    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
        }
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return Promise.resolve(!!ok);
        } catch (e) { return Promise.resolve(false); }
    }

    function shareData(data) {
        if (P.Share && P.Share.share) {
            ncall(function () { return P.Share.share(data); }).catch(function () {});
            return;
        }
        if (navigator.share) {
            navigator.share(data).catch(function () {});
            return;
        }
        copyText(data.url || data.text || '').then(function (ok) { toast(ok ? 'Ссылка скопирована' : (data.url || '')); });
    }

    function shareCurrent() {
        if (!state.player) return;
        haptic();
        shareData({
            title: 'Mini Игры — ' + (state.player.title || 'Игра'),
            text: 'Играй в «' + (state.player.title || 'Mini Игры') + '»',
            url: state.player.shareUrl || SITE + '/two/'
        });
    }

    function openSite(path) {
        var url = SITE + (String(path || '/two/').charAt(0) === '/' ? path : '/' + path);
        haptic();
        if (P.Browser && P.Browser.open) {
            ncall(function () { return P.Browser.open({ url: url, toolbarColor: '#0c0e18' }); }).catch(function () {
                try { window.open(url, '_blank', 'noopener'); } catch (e) {}
            });
        } else {
            window.open(url, '_blank', 'noopener');
        }
    }

    /* ---------- Вкладки и навигация ---------- */
    function switchView(name) {
        if (!document.getElementById('view-' + name)) return;
        if (name === state.view) { window.scrollTo(0, 0); return; }
        state.view = name;
        var views = document.querySelectorAll('.view');
        for (var i = 0; i < views.length; i++) views[i].classList.toggle('active', views[i].id === 'view-' + name);
        var tabs = document.querySelectorAll('#tabbar .tab');
        for (var j = 0; j < tabs.length; j++) tabs[j].classList.toggle('on', tabs[j].getAttribute('data-tab') === name);
        window.scrollTo(0, 0);
        haptic();
        if (tabBar) tabBar.move();
        if (name === 'catalog' && state.online && (!state.catalog.length || Date.now() - state.catalogAt >= catalogTtl())) loadCatalog(false, true);
    }

    /* Возврат в приложение: тихо обновляем устаревший каталог и статистику аккаунта */
    function onAppResume() {
        if (document.hidden) return;
        if (state.online) {
            if (!state.catalog.length || Date.now() - state.catalogAt >= catalogTtl()) loadCatalog(false, true);
            if (getSession() && Date.now() - state.account.at >= ACCOUNT_TTL) loadAccount(false);
        }
        if (F && F.onResume) { try { F.onResume(); } catch (e) {} }
    }

    function onBackButton() {
        if (state.player) { closePlayer(); return; }
        if (F && F.onBack) { try { if (F.onBack()) return; } catch (e) {} }
        if (state.accountOpen) { closeAccount(); return; }
        if (state.detailId) { closeSheet(); return; }
        if (state.view !== 'home') { switchView('home'); return; }
        var now = Date.now();
        if (now - lastBackAt < 2000) {
            lastBackAt = 0;
            if (P.App && P.App.exitApp) { try { P.App.exitApp(); } catch (e) {} }
            return;
        }
        lastBackAt = now;
        toast('Нажмите «Назад» ещё раз, чтобы выйти');
    }

    /* ---------- Запросы из iframe через родителя (см. BRIDGE_SCRIPT) ---------- */
    function frameFetchReply(source, id, payload) {
        try {
            var msg = { type: 'mg:fetch-result', id: id };
            for (var k in payload) if (Object.prototype.hasOwnProperty.call(payload, k)) msg[k] = payload[k];
            source.postMessage(msg, '*');
        } catch (e) {}
    }

    function handleFrameFetch(source, d) {
        var id = d.id, url = String(d.url || '');
        if (!id || url.indexOf(SITE + '/') !== 0) { frameFetchReply(source, id, { error: 'bad url' }); return; }
        var method = String(d.method || 'GET').toUpperCase();
        var opts = { method: method, headers: d.headers || {}, cache: 'no-store' };
        if (method !== 'GET' && method !== 'HEAD' && typeof d.body === 'string') opts.body = d.body;
        fetchWithTimeout(url, opts, 20000).then(function (res) {
            return res.text().then(function (text) {
                var ct = '';
                try { ct = res.headers.get('content-type') || ''; } catch (e) {}
                var noBody = res.status === 101 || res.status === 204 || res.status === 205 || res.status === 304;
                var status = (res.status >= 200 && res.status <= 599) ? res.status : 502;
                frameFetchReply(source, id, {
                    status: status, statusText: res.statusText || '', contentType: ct,
                    body: noBody ? null : text
                });
            });
        }).catch(function (err) {
            frameFetchReply(source, id, { error: String((err && err.message) || err || 'network') });
        });
    }

    function initNative() {
        if (P.StatusBar) {
            try {
                if (P.StatusBar.setOverlaysWebView) ncall(function () { return P.StatusBar.setOverlaysWebView({ overlay: false }); }).catch(function () {});
                if (P.StatusBar.setBackgroundColor) ncall(function () { return P.StatusBar.setBackgroundColor({ color: '#0c0e18' }); }).catch(function () {});
                if (P.StatusBar.setStyle) ncall(function () { return P.StatusBar.setStyle({ style: 'DARK' }); }).catch(function () {});
            } catch (e) {}
        }
        if (P.App && P.App.addListener) {
            try {
                P.App.addListener('backButton', onBackButton);
                P.App.addListener('appStateChange', function (st) {
                    if (st && st.isActive) onAppResume();
                });
            } catch (e) {}
        }
    }

    /* ---------- События ---------- */
    function bindEvents() {
        document.addEventListener('click', function (e) {
            var t = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
            if (!t) return;
            var act = t.getAttribute('data-action');
            if (act === 'tab') { switchView(t.getAttribute('data-tab')); return; }
            if (act === 'play-builtin') { playBuiltin(t.getAttribute('data-key')); return; }
            if (act === 'dl-builtin') { e.preventDefault(); e.stopPropagation(); toggleBuiltinOffline(t.getAttribute('data-key')); return; }
            if (act === 'open-detail') { openDetail(Number(t.getAttribute('data-id'))); return; }
            if (act === 'play-community') { playCommunityById(Number(t.getAttribute('data-id'))); return; }
            if (act === 'dl-community') {
                var g = findGame(Number(t.getAttribute('data-id')));
                if (g) saveCommunityOffline(g);
                return;
            }
            if (act === 'rm-community') {
                var gm = findGame(Number(t.getAttribute('data-id')));
                if (gm) removeOfflineByKey(gKey(gm.id));
                return;
            }
            if (act === 'close-sheet') { closeSheet(); return; }
            if (act === 'close-player') { closePlayer(); return; }
            if (act === 'share-current') { shareCurrent(); return; }
            if (act === 'play-offline') { playOfflineByKey(t.getAttribute('data-key')); return; }
            if (act === 'remove-offline') {
                var key = t.getAttribute('data-key'), rec = state.offline[key];
                var name = rec ? (rec.title || rec.name || 'игру') : 'игру';
                if (window.confirm('Удалить «' + name + '» из скачанных?')) removeOfflineByKey(key);
                return;
            }
            if (act === 'dl-all-builtin') { downloadAllBuiltin(); return; }
            if (act === 'refresh-catalog') { loadCatalog(true); return; }
            if (act === 'open-account') { openAccount(); return; }
            if (act === 'close-account') { closeAccount(); return; }
            if (act === 'account-refresh') { loadAccount(true); return; }
            if (act === 'account-logout') { accountLogout(); return; }
            if (act === 'mg-screen') { if (F && F.open) F.open(t.getAttribute('data-screen'), { id: Number(t.getAttribute('data-id')) || 0 }); return; }
            if (act === 'mg-open-lan') { if (F && F.open) F.open('lan', { id: Number(t.getAttribute('data-id')) || 0 }); return; }
            if (act === 'mg-seen-notes') { markNotesSeen(); return; }
            if (act === 'open-site') { openSite(t.getAttribute('data-url')); return; }
            if (act === 'clear-cache') {
                if (!window.confirm('Очистить сохранённый каталог? Скачанные игры останутся.')) return;
                dbDel('catalog').then(function () {
                    state.catalog = [];
                    state.catalogAt = 0;
                    state.catalogSource = '';
                    state.filter.q = '';
                    state.filter.cat = 'all';
                    var si = $('searchInput');
                    if (si) si.value = '';
                    renderAll();
                    toast('Кэш каталога очищен');
                    if (state.online) loadCatalog(false);
                });
                return;
            }
        });

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') {
                var el = e.target;
                if (el && el.getAttribute && el.getAttribute('role') === 'button' && el.getAttribute('data-action')) {
                    e.preventDefault();
                    el.click();
                }
                return;
            }
            if (e.key === 'Escape') {
                if (state.player) closePlayer();
                else if (F && F.onBack && F.onBack()) { /* экран обработал возврат */ }
                else if (state.accountOpen) closeAccount();
                else if (state.detailId) closeSheet();
            }
        });

        /* Вход в аккаунт из шторки (форма перерисовывается, поэтому слушаем submit на документе) */
        document.addEventListener('submit', function (e) {
            var f = e.target;
            if (!f || f.id !== 'accLoginForm') return;
            e.preventDefault();
            var u = $('accLoginUser'), pw = $('accLoginPass');
            accountLogin(u ? u.value : '', pw ? pw.value : '');
        });

        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) onAppResume();
        });

        /* Поиск и фильтры каталога */
        var si = $('searchInput');
        if (si) {
            si.addEventListener('input', function () {
                state.filter.q = si.value;
                var sw = $('searchWrap');
                if (sw) sw.classList.toggle('has-value', !!si.value);
                renderCatalogGrid();
            });
        }
        var sc = $('searchClear');
        if (sc) {
            sc.addEventListener('click', function () {
                var inp = $('searchInput');
                if (inp) { inp.value = ''; inp.focus(); }
                state.filter.q = '';
                var sw = $('searchWrap');
                if (sw) sw.classList.remove('has-value');
                renderCatalogGrid();
            });
        }
        var chips = $('catChips');
        if (chips) {
            chips.addEventListener('click', function (e) {
                var c = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
                if (!c) return;
                state.filter.cat = c.getAttribute('data-cat');
                haptic();
                renderCatalog();
            });
        }
        var sort = $('sortSelect');
        if (sort) {
            sort.addEventListener('change', function () {
                state.filter.sort = sort.value || 'new';
                renderCatalogGrid();
            });
        }
        var hap = $('hapticsToggle');
        if (hap) {
            hap.addEventListener('change', function () {
                state.haptics = !!hap.checked;
                try { localStorage.setItem('mg_haptics', state.haptics ? '1' : '0'); } catch (e) {}
                if (state.haptics) haptic();
                toast(state.haptics ? 'Вибрация включена' : 'Вибрация выключена');
            });
        }

        /* Плеер: конец загрузки iframe и сообщения из игр */
        var frame = $('gameFrame');
        if (frame) {
            frame.addEventListener('load', function () {
                if (!state.player || !state.player.waiting) return;
                state.player.waiting = false;
                playerDone = true;
                clearPlayerTimer();
                var l = $('playerLoader');
                if (l) l.classList.add('hide');
                try { frame.contentWindow.focus(); } catch (e) {}
            });
        }
        window.addEventListener('message', function (e) {
            var f = $('gameFrame');
            if (!state.player || !f || e.source !== f.contentWindow) return;
            var d = e.data;
            if (d === 'mg:exit' || (d && typeof d === 'object' && d.type === 'mg:exit')) { closePlayer(); return; }
            if (d && typeof d === 'object' && d.type === 'mg:fetch') { handleFrameFetch(e.source, d); return; }
            /* Протокол Multiplayer из игры (LAN-режим и онлайн-комнаты) */
            if (d && typeof d === 'object' && typeof d.type === 'string' && d.type.indexOf('mp') === 0 && F && F.onPlayerMessage) {
                try { F.onPlayerMessage(d, f.contentWindow); } catch (err) {}
            }
        });
    }

    function hideBoot() {
        var boot = $('boot');
        if (boot) boot.classList.add('hide');
        if (P.SplashScreen && P.SplashScreen.hide) {
            setTimeout(function () { ncall(function () { return P.SplashScreen.hide(); }).catch(function () {}); }, 60);
        }
    }

    function primeAccount() {
        var s = getSession();
        if (!s) return;
        var snap = readAccountSnap(s.username);
        if (snap) state.account = { status: 'in', loading: false, error: '', data: snap.data, cached: true, at: snap.at || 0 };
        renderAccount();
    }

    function init() {
        try { state.haptics = localStorage.getItem('mg_haptics') !== '0'; } catch (e) { state.haptics = true; }
        statsMarkOpen();
        bindEvents();
        bindAccountSwipe();
        initGlassBar();
        startAutoRefresh();
        initNetwork();
        initNative();
        primeAccount();
        renderAll();

        /* Сначала показываем то, что уже сохранено на устройстве, потом — сеть. */
        Promise.all([dbGet('catalog'), dbAll()]).then(function (res) {
            var cat = res[0];
            if (cat && Array.isArray(cat.games)) {
                state.catalog = cat.games;
                state.catalogAt = cat.savedAt || 0;
                state.catalogSource = 'cache';
            }
            var rows = res[1] || [];
            for (var i = 0; i < rows.length; i++) {
                var v = rows[i] && rows[i].v;
                if (v && v.k && String(v.k).indexOf('offline:') === 0) state.offline[v.k] = v;
            }
            renderAll();
            hideBoot();
            if (state.online) {
                if (!state.catalog.length || Date.now() - state.catalogAt >= catalogTtl()) loadCatalog(false, true);
                if (getSession() && Date.now() - state.account.at >= ACCOUNT_TTL) loadAccount(false);
            }
        }).catch(function () {
            hideBoot();
            if (state.online) loadCatalog(false, true);
        });
    }

    /* ---------- Публичный интерфейс для встроенных экранов (screens.js) ---------- */
    var appApi = {
        $: $, esc: esc, toast: toast, haptic: haptic, SITE: SITE, NATIVE: NATIVE, P: P, ncall: ncall,
        state: state, apiCall: apiCall, apiUpload: apiUpload, fileToBase64: fileToBase64,
        getSession: getSession, setSession: setSession, loadAccount: loadAccount,
        renderAll: renderAll, renderAccount: renderAccount, accountLogin: accountLogin,
        accountAfterDelete: accountAfterDelete, findGame: findGame, loadCatalog: loadCatalog,
        playCommunity: playCommunity, closePlayer: closePlayer, openSite: openSite,
        createGameFrame: createGameFrame,
        copyText: copyText, safeUrl: safeUrl, accentFor: accentFor, letterOf: letterOf,
        emoIcon: emoIcon, fmtDateTime: fmtDateTime, goodDate: function (iso) {
            if (!iso) return '';
            var d = new Date(iso);
            if (isNaN(d.getTime())) return String(iso);
            return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + fmtTime(d.getTime());
        },
        ICON: ICON, CATEGORIES: CATEGORIES, PLATFORMS: PLATFORMS, APP_VERSION: APP_VERSION,
        isLoggedIn: function () { return !!getSession(); },
        currentUsername: function () {
            var s = getSession();
            if (!s) return '';
            return (state.account.data && state.account.data.user && state.account.data.user.username) || s.username || '';
        },
        currentRole: function () {
            return (state.account.data && state.account.data.user && state.account.data.user.role) || '';
        },
        getGameFrame: function () { return $('gameFrame'); }
    };
    window.MGApp = appApi;
    try {
        if (typeof window.MGScreens === 'function') F = window.MGScreens(appApi);
    } catch (e) {
        F = null;
        try { console.error('MGScreens init failed', e); } catch (e2) {}
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();

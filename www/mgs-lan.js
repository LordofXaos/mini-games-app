/* Mini Игры — игра по локальной сети (LAN) без интернета.
   Оба игрока офлайн, игра скачана заранее; телефоны в одной Wi-Fi сети
   (или один раздаёт точку доступа). Связь — нативный плагин Capacitor
   LanGame (Java): TCP-соединение + UDP-поиск хоста; в браузере можно
   подставить мок window.MGLanBridge с тем же интерфейсом. */
(function () {
    'use strict';

    var DISCOVERY_HINT = 'Оба телефона в одной Wi-Fi сети или один раздаёт точку доступа; интернет не нужен.';
    var DEFAULT_PORT = 42800;

    var host = null;   /* интерфейс оверлея из mgs.js */
    var api = null;
    var L = null;      /* состояние LAN-режима */

    /* Нативный плагин Android отдаёт очередь событий через poll(); оборачиваем
       его в тот же интерфейс addListener, что и мок MGLanBridge. */
    var nativeAdapter = null;
    function makeNativeAdapter(p) {
        var listeners = {};
        var timer = null, polling = false;
        function emit(evt, data) {
            var list = (listeners[evt] || []).slice();
            for (var i = 0; i < list.length; i++) { try { list[i](data); } catch (e) {} }
        }
        function alive() {
            for (var k in listeners) if (listeners[k] && listeners[k].length) return true;
            return false;
        }
        function tick() {
            if (polling) return;
            polling = true;
            Promise.resolve().then(function () { return p.poll({}); }).then(function (r) {
                polling = false;
                var evs = (r && r.events) || [];
                for (var i = 0; i < evs.length; i++) {
                    var e = evs[i] || {};
                    if (e.type === 'message') emit('message', { data: e.data });
                    else if (e.type === 'connected') emit('peerConnected', { name: e.name || '' });
                    else if (e.type === 'disconnected') emit('peerDisconnected', {});
                }
            }).catch(function () { polling = false; });
        }
        function call(method, opts) {
            return Promise.resolve().then(function () { return p[method](opts || {}); });
        }
        var adapter = {
            startServer: function (o) { return call('startServer', o); },
            stopServer: function (o) { return call('stopServer', o); },
            scan: function (o) { return call('scan', o); },
            connect: function (o) { return call('connect', o); },
            send: function (o) { return call('send', o); },
            close: function (o) { return call('close', o); },
            addListener: function (evt, fn) {
                (listeners[evt] = listeners[evt] || []).push(fn);
                if (!timer) timer = setInterval(tick, 100);
                return { remove: function () {
                    var a = listeners[evt] || [];
                    var i = a.indexOf(fn);
                    if (i >= 0) a.splice(i, 1);
                    if (!alive() && timer) { clearInterval(timer); timer = null; }
                } };
            }
        };
        return adapter;
    }

    function bridge() {
        try {
            if (window.MGLanBridge) return window.MGLanBridge;
            var p = (api && api.P && api.P.LanGame) || null;
            if (!p) return null;
            if (!nativeAdapter) nativeAdapter = makeNativeAdapter(p);
            return nativeAdapter;
        } catch (e) { return null; }
    }

    function bcall(method, opts) {
        var b = bridge();
        if (!b || typeof b[method] !== 'function') return Promise.reject(new Error('Плагин LanGame недоступен'));
        return api.ncall(function () { return b[method](opts || {}); });
    }

    function listen(evt, fn) {
        if (!L) return;
        var b = bridge();
        if (!b || typeof b.addListener !== 'function') return;
        try {
            var h = b.addListener(evt, function (data) {
                if (!L) return;
                try { fn(data || {}); } catch (e) {}
            });
            if (h && typeof h.then === 'function') h.then(function (x) { if (x && x.remove) L.handles.push(x); }).catch(function () {});
            else if (h && h.remove) L.handles.push(h);
        } catch (e) {}
    }

    function errText(e) {
        var m = String((e && e.message) || e || '');
        if (!m) return 'неизвестная ошибка';
        if (/failed to fetch|network|load failed/i.test(m)) return 'нет связи с плагином';
        return m;
    }

    /* ---------- жизненный цикл ---------- */
    function freshState() {
        return {
            game: null, key: '', role: null, status: 'idle', view: 'menu',
            port: 0, addrs: [], myName: '', peerName: '', peerHost: '', players: [],
            frame: null, frameReady: false, queueIn: [], handles: [], found: null,
            scanning: false, connecting: false, err: '', busy: false, mock: false
        };
    }

    function show(h, opts) {
        host = h; api = h.api; opts = opts || {};
        detach();
        L = freshState();
        host.setTitle('Игра по локальной сети');
        if (!bridge()) { renderNoPlugin(); return; }
        attach();
        L.myName = api.currentUsername() || 'Игрок';
        var id = Number(opts.id) || 0;
        var note = '';
        if (id) {
            var rec = api.state.offline['offline:game:' + id];
            if (rec && rec.kind === 'community' && rec.code) {
                if (!rec.multiplayer_enabled) { toastHost('В этой игре не включён режим «на двоих» — LAN недоступна. Выберите другую.'); }
                else { pickGame(rec, ''); return; }
            } else if (api.state.online) {
                note = 'Чтобы играть по локальной сети без интернета, скачайте игру заранее: откройте её в каталоге и нажмите кнопку скачивания ↓.';
            } else {
                note = 'Эта игра ещё не скачана на устройство. Скачайте её, когда есть интернет, — потом она запустится по Wi-Fi без сети.';
            }
        }
        renderPick(note);
    }

    function pickGame(rec, note) {
        if (!L) return;
        L.game = rec; L.key = rec.k || '';
        toastHost('');
        renderMenu(note || '');
    }

    function attach() {
        if (!L) return;
        listen('message', function (data) { if (data && data.data != null) handleLine(data.data); });
        listen('peerConnected', onPeerConnected);
        listen('peerDisconnected', onPeerDisconnected);
    }

    function detach() {
        if (!L) return;
        try { window.removeEventListener('message', onFrameMessage); } catch (e) {}
        (L.handles || []).forEach(function (h) { try { h.remove(); } catch (e) {} });
        L.handles = [];
        L.frame = null;
        L.frameReady = false;
    }

    /* Полностью отпустить соединение (без перерисовки экрана). */
    function release() {
        if (!L) return;
        detach();
        var role = L.role;
        try { if (role === 'host') bcall('stopServer').catch(function () {}); } catch (e) {}
        try { bcall('close').catch(function () {}); } catch (e) {}
        L.role = null; L.status = 'idle'; L.port = 0; L.addrs = []; L.peerName = '';
        L.players = []; L.queueIn = []; L.frameReady = false;
    }

    function close() {
        release();
        L = null;
    }

    function back() {
        if (!L) return false;
        if (L.view === 'stage') {
            var msg = L.role === 'host'
                ? 'Закрыть комнату? Соперник потеряет соединение.'
                : 'Отключиться от игры?';
            if (L.status === 'playing' && !window.confirm(msg)) return true;
            disconnectToMenu();
            return true;
        }
        return false;
    }

    function onResume() { /* сеть локальная, переподключение не требуется */ }

    function disconnectToMenu() {
        if (!L) return;
        var game = L.game, key = L.key, myName = L.myName;
        release();
        L = freshState();
        L.game = game; L.key = key; L.myName = myName;
        host.body.classList.remove('mgs-stage-mode');
        attach();
        renderMenu('');
    }

    function toastHost(msg) { if (host) host.toast(msg); }

    /* ---------- экраны ---------- */
    function renderNoPlugin() {
        host.body.classList.remove('mgs-stage-mode');
        host.body.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.lan + '</div><b>LAN-игра доступна в приложении для Android</b>'
            + '<span>В браузере нет доступа к локальной сети (TCP/UDP), поэтому игра по Wi-Fi работает только в APK: там встроен нативный плагин LanGame. Скачайте игру заранее и откройте LAN на телефоне.</span></div>';
    }

    function offlineMultiplayerGames() {
        var out = [];
        var off = api.state.offline || {};
        Object.keys(off).forEach(function (k) {
            var r = off[k];
            if (r && r.kind === 'community' && r.code && r.multiplayer_enabled) out.push(r);
        });
        out.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
        return out;
    }

    function renderPick(note) {
        host.body.classList.remove('mgs-stage-mode');
        host.setTitle('Игра по локальной сети');
        var list = offlineMultiplayerGames();
        var html = '<div class="lan-wrap">';
        if (note) html += '<div class="mgs-err show">' + api.esc(note) + '</div>';
        html += '<div class="mgs-card"><h3>Выберите скачанную игру на двоих</h3>'
            + '<p class="mgs-hint">' + api.esc(DISCOVERY_HINT) + '</p>';
        if (!list.length) {
            html += '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.inbox + '</div><b>Пока нет скачанных игр с режимом «на двоих»</b>'
                + '<span>Откройте каталог, найдите игру с меткой «2 игрока» и скачайте её (кнопка ↓ в подробностях игры), пока есть интернет. После этого она появится здесь и запустится без сети.</span>'
                + '<button type="button" class="btn primary" data-lan="gocatalog">Перейти в каталог</button></div>';
        } else {
            html += '<div class="lan-list">' + list.map(function (r) {
                var img = api.safeUrl(r.cover || '');
                return '<button type="button" class="lan-game" data-lan-pick="' + api.esc(r.k) + '">'
                    + '<span class="lan-game-mark" style="--acc:' + api.esc(api.accentFor(r)) + '">' + (img ? '<img src="' + api.esc(img) + '" alt="">' : api.esc(String(r.name || 'И').charAt(0).toUpperCase())) + '</span>'
                    + '<span class="lan-game-text"><b>' + api.esc(r.name || 'Игра') + '</b><span>' + api.esc(r.author || 'Аноним') + ' · 2 игрока</span></span>'
                    + '<span class="lan-game-arrow">→</span></button>';
            }).join('') + '</div>';
        }
        html += '</div></div>';
        host.body.innerHTML = html;
        host.body.querySelectorAll('[data-lan-pick]').forEach(function (b) {
            b.addEventListener('click', function () {
                var rec = api.state.offline[b.getAttribute('data-lan-pick')];
                if (rec) pickGame(rec, '');
            });
        });
        var gc = host.body.querySelector('[data-lan="gocatalog"]');
        if (gc) gc.addEventListener('click', function () { host.close(); try { document.querySelector('[data-action="tab"][data-tab="catalog"]').click(); } catch (e) {} });
    }

    function renderMenu(note) {
        if (!L || !L.game) { renderPick(''); return; }
        L.view = 'menu';
        host.body.classList.remove('mgs-stage-mode');
        host.setTitle('Игра по локальной сети');
        var g = L.game;
        host.body.innerHTML = '<div class="lan-wrap">'
            + '<div class="lan-head"><span class="lan-game-mark" style="--acc:' + api.esc(api.accentFor(g)) + '">'
            + api.esc(String(g.name || 'И').charAt(0).toUpperCase()) + '</span>'
            + '<span class="lan-head-text"><b>' + api.esc(g.name || 'Игра') + '</b><span>скачана на устройство · запустится без интернета</span></span>'
            + '<button type="button" class="btn small ghost" data-lan="pick">Другая</button></div>'
            + (note ? '<div class="mgs-err show">' + api.esc(note) + '</div>' : '')
            + '<div class="mgs-card"><h3>1. Создать игру — вы хост</h3>'
            + '<p class="mgs-hint">' + api.esc(DISCOVERY_HINT) + ' Нажмите «Создать», затем продиктуйте сопернику адрес с экрана (или он найдёт вас сам).</p>'
            + '<button type="button" class="btn primary block" id="lanHostBtn">Создать игру</button></div>'
            + '<div class="mgs-card"><h3>2. Подключиться к хосту</h3>'
            + '<p class="mgs-hint">Если хост уже создал игру — найдите её в сети или введите адрес вручную.</p>'
            + '<button type="button" class="btn primary block" id="lanScanBtn"' + (L.scanning ? ' disabled' : '') + '>' + (L.scanning ? 'Ищу игры в сети…' : 'Найти игру в Wi-Fi') + '</button>'
            + '<div id="lanFound" class="lan-found"></div>'
            + '<form id="lanManualForm" class="lan-manual">'
            + '<input type="text" id="lanManualAddr" placeholder="192.168.43.1:' + DEFAULT_PORT + '" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url">'
            + '<button type="submit" class="btn ghost" id="lanManualBtn">Подключиться</button>'
            + '</form>'
            + '<p class="mgs-hint">Адрес показывается у хоста после нажатия «Создать игру», например 192.168.43.1:' + DEFAULT_PORT + '. Порт можно не писать — подставим ' + DEFAULT_PORT + '.</p>'
            + '</div>'
            + '</div>';
        var pick = host.body.querySelector('[data-lan="pick"]');
        if (pick) pick.addEventListener('click', function () { release(); attach(); renderPick(''); });
        var hb = host.body.querySelector('#lanHostBtn');
        if (hb) hb.addEventListener('click', startHost);
        var sb = host.body.querySelector('#lanScanBtn');
        if (sb) sb.addEventListener('click', startScan);
        var mf = host.body.querySelector('#lanManualForm');
        if (mf) mf.addEventListener('submit', function (e) {
            e.preventDefault();
            var inp = host.body.querySelector('#lanManualAddr');
            var parsed = parseAddr(inp && inp.value);
            if (!parsed) { renderMenu('Введите адрес хоста, например 192.168.43.1:' + DEFAULT_PORT); return; }
            connectTo(parsed.host, parsed.port);
        });
        renderFound();
    }

    function parseAddr(raw) {
        var s = String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
        if (!s) return null;
        var hostPart = s, port = DEFAULT_PORT;
        var m = s.match(/^\[([^\]]+)\](?::(\d+))?$/);
        if (m) { hostPart = m[1]; if (m[2]) port = Number(m[2]); }
        else if (s.indexOf(':') >= 0 && s.split(':').length === 2) {
            var parts = s.split(':');
            hostPart = parts[0]; port = Number(parts[1]) || DEFAULT_PORT;
        }
        if (!hostPart || !/^[a-zA-Z0-9.\-_]+$/.test(hostPart) || !(port > 0 && port < 65536)) return null;
        return { host: hostPart, port: port };
    }

    function renderFound() {
        var box = host && host.body && host.body.querySelector('#lanFound');
        if (!box || !L) return;
        var list = L.found || [];
        if (!list.length) { box.innerHTML = ''; return; }
        box.innerHTML = list.map(function (f, i) {
            return '<div class="rm-row"><div class="rm-row-text"><b>' + api.esc(f.name || 'Игра') + '</b>'
                + '<span>' + api.esc(f.host + ':' + f.port) + '</span></div>'
                + '<button type="button" class="btn small primary" data-lan-join="' + i + '">Подключиться</button></div>';
        }).join('');
        box.querySelectorAll('[data-lan-join]').forEach(function (b) {
            b.addEventListener('click', function () {
                var f = list[Number(b.getAttribute('data-lan-join'))];
                if (f) connectTo(f.host, f.port);
            });
        });
    }

    /* ---------- хост и гость ---------- */
    function startHost() {
        if (!L || L.busy) return;
        L.busy = true;
        toastHost('');
        bcall('startServer', { name: L.myName, port: DEFAULT_PORT }).then(function (res) {
            L.busy = false;
            if (!L) return;
            res = res || {};
            L.role = 'host';
            L.port = Number(res.port) || DEFAULT_PORT;
            L.addrs = Array.isArray(res.addrs) ? res.addrs : [];
            L.players = [L.myName, null];
            L.status = 'waiting';
            L.peerName = '';
            openStage();
            sendLine({ t: 'hello', name: L.myName });
        }).catch(function (e) {
            L.busy = false;
            if (L && L.view === 'menu') renderMenu('Не удалось запустить сервер: ' + errText(e));
        });
    }

    function startScan() {
        if (!L || L.scanning) return;
        L.scanning = true;
        L.found = null;
        if (L.view === 'menu') renderMenu(L.err || '');
        bcall('scan', { timeoutMs: 1800 }).then(function (res) {
            if (!L) return;
            L.scanning = false;
            var found = (res && res.found) || [];
            var seen = {}, uniq = [];
            found.forEach(function (f) {
                if (!f || !f.host) return;
                var k = f.host + ':' + Number(f.port || DEFAULT_PORT);
                if (seen[k]) return;
                seen[k] = 1;
                uniq.push({ name: f.name || 'Игра', host: f.host, port: Number(f.port) || DEFAULT_PORT });
            });
            L.found = uniq;
            if (L.view === 'menu') renderMenu(uniq.length ? '' : 'Хост не найден. Проверьте, что вы в одной Wi-Fi сети (или подключены к точке доступа хоста), и введите адрес вручную.');
        }).catch(function (e) {
            if (!L) return;
            L.scanning = false;
            if (L.view === 'menu') renderMenu('Поиск не удался: ' + errText(e));
        });
    }

    function connectTo(ip, port) {
        if (!L || L.busy) return;
        L.busy = true;
        L.connecting = true;
        L.role = 'guest';
        L.peerHost = ip;
        L.peerName = '';
        L.port = port;
        bcall('connect', { host: ip, port: port, name: L.myName }).then(function () {
            if (!L) return;
            L.busy = false;
            L.connecting = false;
            L.players = [L.peerName || 'Хост', L.myName];
            L.status = 'connecting';
            openStage();
            sendLine({ t: 'hello', name: L.myName });
        }).catch(function (e) {
            if (!L) return;
            L.busy = false;
            L.connecting = false;
            L.role = null;
            renderMenu('Не удалось подключиться к ' + ip + ':' + port + ' — ' + errText(e) + '. Проверьте адрес и Wi-Fi сеть.');
        });
    }

    function sendLine(obj) {
        var b = bridge();
        if (!b) return;
        var line = JSON.stringify(obj);
        api.ncall(function () { return b.send({ data: line }); }).catch(function () {});
    }

    /* ---------- сцена с игрой ---------- */
    function openStage() {
        if (!L || !L.game) return;
        L.view = 'stage';
        L.frame = null; L.frameReady = false; L.queueIn = [];
        host.body.classList.add('mgs-stage-mode');
        host.body.innerHTML = '<div class="lan-stage">'
            + '<div class="rm-stage-bar">'
            + '<button type="button" class="btn small ghost" id="lanLeaveBtn">← Выйти</button>'
            + '<span class="rm-stage-names"><i class="p0"></i><b id="lanP0"></b><em>vs</em><i class="p1"></i><b id="lanP1"></b></span>'
            + '</div>'
            + '<div class="lan-status" id="lanStatus"></div>'
            + '<div class="lan-stage-wrap">'
            + '<iframe id="lanFrame" class="rm-stage-frame" title="Игра по локальной сети" allow="fullscreen; autoplay; gamepad" allowfullscreen sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation"></iframe>'
            + '</div>'
            + '</div>';
        var lv = host.body.querySelector('#lanLeaveBtn');
        if (lv) lv.addEventListener('click', function () {
            if (L && L.status === 'playing' && !window.confirm(L.role === 'host' ? 'Закрыть комнату? Соперник потеряет соединение.' : 'Отключиться от игры?')) return;
            disconnectToMenu();
        });
        var ifr = host.body.querySelector('#lanFrame');
        L.frame = ifr;
        window.addEventListener('message', onFrameMessage);
        if (ifr && L.game.code) ifr.srcdoc = api.createGameFrame(L.game.code, window.MG_MP_SDK || '');
        updateStage();
    }

    function addrList() {
        if (!L) return '';
        var port = L.port || DEFAULT_PORT;
        var addrs = (L.addrs || []).filter(function (a) { return a && a !== '127.0.0.1' && !/^0\./.test(a); });
        if (!addrs.length) return 'порт ' + port;
        return addrs.slice(0, 3).map(function (a) { return a + ':' + port; }).join(' / ');
    }

    function updateStage() {
        if (!L || L.view !== 'stage' || !host) return;
        var p0 = host.body.querySelector('#lanP0'), p1 = host.body.querySelector('#lanP1');
        var names = [L.players[0] || (L.role === 'host' ? L.myName : 'Хост'), L.players[1] || (L.role === 'guest' ? L.myName : 'соперник')];
        if (p0) p0.textContent = names[0] + (L.role === 'host' ? ' (вы)' : '');
        if (p1) p1.textContent = (L.players[1] ? names[1] : 'ждём соперника') + (L.role === 'guest' ? ' (вы)' : '');
        var s = host.body.querySelector('#lanStatus');
        if (s) {
            s.className = 'lan-status';
            var text = '';
            if (L.role === 'host' && L.status === 'waiting') {
                text = 'Ваш адрес: ' + addrList() + ' · ждём соперника…';
                s.classList.add('wait');
            } else if (L.role === 'host' && L.status === 'playing') {
                text = 'Соперник подключился · игра идёт';
                s.classList.add('ok');
            } else if (L.role === 'host' && L.status === 'finished') {
                text = 'Соперник отключился · ждём нового подключения…';
                s.classList.add('wait');
            } else if (L.role === 'guest' && L.status === 'connecting') {
                text = 'Подключение к ' + L.peerHost + ':' + L.port + '…';
                s.classList.add('wait');
            } else if (L.role === 'guest' && L.status === 'playing') {
                text = 'Подключено к хосту ' + (L.peerName || L.peerHost) + ' · игра идёт';
                s.classList.add('ok');
            } else if (L.role === 'guest' && L.status === 'finished') {
                text = 'Соединение с хостом потеряно — нажмите «Выйти» и подключитесь снова';
                s.classList.add('bad');
            }
            s.textContent = text;
        }
    }

    function setStatus(status) {
        if (!L || L.status === status) return;
        L.status = status;
        updateStage();
        pushStatus();
    }

    function pushStatus() {
        if (!L) return;
        postToFrame({
            type: 'mpStatus',
            status: L.status === 'finished' ? 'finished' : (L.status === 'playing' ? 'playing' : 'waiting'),
            players: L.players.slice()
        });
    }

    function postToFrame(msg) {
        if (!L || !L.frame || !L.frame.contentWindow) return;
        try { L.frame.contentWindow.postMessage(msg, '*'); } catch (e) {}
    }

    function handleHello(name) {
        if (!L) return;
        L.peerName = String(name || 'Соперник').slice(0, 40);
        if (L.role === 'host') L.players = [L.myName, L.peerName];
        else L.players = [L.peerName, L.myName];
        setStatus('playing');
    }

    function handleLine(raw) {
        if (!L) return;
        var msg;
        try { msg = JSON.parse(String(raw)); } catch (e) { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'hello') { handleHello(msg.name); return; }
        if (msg.t === 'msg') {
            if (L.frameReady) postToFrame({ type: 'mpMessage', data: msg.d });
            else L.queueIn.push(msg.d);
        }
    }

    function onPeerConnected() {
        if (!L) return;
        if (L.role === 'host') sendLine({ t: 'hello', name: L.myName });
    }

    function onPeerDisconnected() {
        if (!L) return;
        if (L.role === 'guest') {
            if (L.status === 'playing' || L.status === 'connecting') {
                setStatus('finished');
                toastHost('Соединение с хостом потеряно');
            }
        } else if (L.role === 'host') {
            if (L.status === 'playing') {
                L.players = [L.myName, null];
                setStatus('finished');
                pushStatus();
            }
        }
    }

    function onFrameMessage(e) {
        if (!L || L.view !== 'stage' || !L.frame || e.source !== L.frame.contentWindow) return;
        var d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 'mpHello') {
            L.frameReady = true;
            var you = L.role === 'host' ? 0 : 1;
            var sdkStatus = L.status === 'playing' ? 'playing' : (L.status === 'finished' ? 'finished' : 'waiting');
            postToFrame({ type: 'mpInit', you: you, players: L.players.slice(), status: sdkStatus, code: 'LAN' });
            var queued = L.queueIn.splice(0);
            queued.forEach(function (data) { postToFrame({ type: 'mpMessage', data: data }); });
        } else if (d.type === 'mpSend') {
            if (L.status === 'playing') sendLine({ t: 'msg', d: d.data });
        }
    }

    window.MGLan = {
        show: show, close: close, back: back, onResume: onResume,
        onPlayerClosed: function () {}, onPlayerMessage: function () {}
    };
})();

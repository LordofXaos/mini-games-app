/* Mini Игры — онлайн-комнаты (крестики-нолики, четыре в ряд и игры на двоих).
   Работает внутри оверлея из mgs.js (host) и общается с JSON-API сайта
   /api/rooms/...: лобби, создание комнаты, вход по коду, ходы, реванш, выход,
   а для пользовательских игр — ретрансляция сообщений через SDK Multiplayer. */
(function () {
    'use strict';

    /* SDK window.Multiplayer — автоматически добавляется в пользовательскую игру
       (как в room_custom.html на сайте). Игра общается с родительским окном
       через postMessage: mpHello -> mpInit, mpSend -> mpMessage. */
    var SDK = '<script>(function () {'
        + 'var listeners = { ready: [], message: [], status: [] };'
        + 'var queue = [];'
        + 'var M = window.Multiplayer = {'
        + 'ready: false, you: null, isHost: false, players: [], status: "waiting", code: null,'
        + 'send: function (data) { try { window.parent.postMessage({ type: "mpSend", data: data }, "*"); } catch (e) {} },'
        + 'onReady: function (fn) { listeners.ready.push(fn); if (M.ready) { try { fn(M); } catch (e) {} } },'
        + 'onStatus: function (fn) { listeners.status.push(fn); },'
        + 'onMessage: function (fn) { listeners.message.push(fn); queue.splice(0).forEach(function (d) { try { fn(d); } catch (e) {} }); }'
        + '};'
        + 'window.addEventListener("message", function (e) {'
        + 'if (e.source !== window.parent || !e.data) return;'
        + 'var m = e.data;'
        + 'if (m.type === "mpInit") { M.ready = true; M.you = m.you; M.isHost = m.you === 0; M.players = m.players || []; M.status = m.status; M.code = m.code;'
        + 'listeners.ready.forEach(function (fn) { try { fn(M); } catch (e) {} }); }'
        + 'else if (m.type === "mpStatus") { M.status = m.status; M.players = m.players || [];'
        + 'listeners.status.forEach(function (fn) { try { fn(m.status, m.players); } catch (e) {} }); }'
        + 'else if (m.type === "mpMessage") { if (listeners.message.length) listeners.message.forEach(function (fn) { try { fn(m.data); } catch (e) {} }); else queue.push(m.data); }'
        + '});'
        + 'try { window.parent.postMessage({ type: "mpHello" }, "*"); } catch (e) {}'
        + '})();<\/script>';
    window.MG_MP_SDK = SDK;

    var host = null;   /* интерфейс оверлея из mgs.js */
    var api = null;    /* MGApp */
    var st = null;     /* состояние экрана комнат */

    /* ---------- вспомогательное ---------- */
    function clearTimers() {
        if (!st) return;
        (st.timers || []).forEach(function (t) { clearInterval(t); });
        st.timers = [];
        if (st.msgTimer) { clearInterval(st.msgTimer); st.msgTimer = null; }
    }

    function teardownFrame() {
        if (!st) return;
        st.frame = null;
        st.frameReady = false;
        st.gameReady = false;
        st.lastMsgId = 0;
        st.sendChain = Promise.resolve();
        st.lastStatusKey = '';
        st.customGame = null;
        st.customId = 0;
        st.customLoading = false;
    }

    function destroy() {
        if (!st) return;
        st.leaving = true;
        clearTimers();
        teardownFrame();
        window.removeEventListener('message', onWindowMessage);
        st = null;
    }

    function apiErr(r, fallback) {
        var d = r && r.data;
        if (d && typeof d === 'object' && (d.error || d.message)) return String(d.error || d.message);
        if (r && r.status === 401) return 'Нужно войти в аккаунт.';
        if (r && r.status === 403) return 'Нет доступа.';
        return fallback || 'Ошибка связи';
    }

    /* ---------- вход в модуль ---------- */
    function show(h, opts) {
        host = h; api = h.api; opts = opts || {};
        if (!api.isLoggedIn()) { renderLogin(); return; }
        st = {
            view: 'lobby', code: '', game: '', data: null, prevBoard: null, drawnVersion: -1,
            busy: false, leaving: false, timers: [], frame: null, frameReady: false, gameReady: false,
            lastMsgId: 0, sendChain: Promise.resolve(), lastStatusKey: '', customGame: null, customId: 0,
            customGames: null, customLoading: false, msgTimer: null, drawnStage: ''
        };
        window.addEventListener('message', onWindowMessage);
        renderLobby();
    }

    function renderLogin() {
        host.setTitle('Онлайн-комнаты');
        host.body.classList.remove('mgs-stage-mode');
        host.body.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.bolt + '</div><b>Нужно войти в аккаунт</b>'
            + '<span>Онлайн-комнаты привязаны к аккаунту: соперник входит по коду комнаты, а сервер проверяет каждый ход.</span>'
            + '<button type="button" class="btn primary" data-mgs-open="profile">Войти или зарегистрироваться</button></div>';
    }

    /* Оверлей закрыли крестиком или ушли на другой экран — убираем таймеры. */
    function close() {
        destroy();
    }

    /* Кнопка «Назад»: из комнаты возвращаемся в лобби (и выходим из комнаты). */
    function back() {
        if (!st) return false;
        if (st.view === 'room') {
            var playing = st.data && st.data.status === 'playing';
            if (playing && !window.confirm('Выйти из комнаты? Выйти можно в любой момент'
                + (st.game === 'custom' ? '.' : '; при выходе посреди партии вам засчитается поражение.'))) return true;
            leaveRoom(false);
            return true;
        }
        return false;
    }

    /* ---------- лобби ---------- */
    function renderLobby() {
        if (!st) return;
        st.view = 'lobby';
        clearTimers();
        teardownFrame();
        st.code = ''; st.data = null; st.busy = false; st.leaving = false;
        host.setTitle('Онлайн-комнаты');
        host.body.classList.remove('mgs-stage-mode');
        host.body.innerHTML = ''
            + '<div class="rm-lobby">'
            + '<div class="mgs-card">'
            + '<h3>Создать комнату</h3>'
            + '<p class="mgs-hint">Вы создаёте комнату и получаете код — второй игрок вводит его в разделе «Войти по коду».</p>'
            + '<div class="rm-make">'
            + '<button type="button" class="btn primary" data-rm-make="ttt">Крестики-нолики</button>'
            + '<button type="button" class="btn primary" data-rm-make="c4">Четыре в ряд</button>'
            + '</div>'
            + '<div class="rm-custom">'
            + '<select id="rmCustomGame" aria-label="Своя игра на двоих"><option value="">Загружаю игры…</option></select>'
            + '<button type="button" class="btn ghost" id="rmMakeCustom">Создать комнату для своей игры</button>'
            + '</div>'
            + '</div>'
            + '<div class="mgs-card">'
            + '<h3>Войти по коду</h3>'
            + '<form id="rmJoinForm" class="rm-join">'
            + '<input type="text" id="rmJoinCode" maxlength="8" placeholder="КОД" autocomplete="off" autocapitalize="characters" spellcheck="false">'
            + '<button type="submit" class="btn primary">Войти</button>'
            + '</form>'
            + '<div class="mgs-err" id="rmErr" hidden></div>'
            + '</div>'
            + '<div class="mgs-card"><h3>Мои комнаты</h3><div id="rmMine" class="rm-rows"><div class="mgs-hint">Загрузка…</div></div></div>'
            + '<div class="mgs-card"><h3>Открытые комнаты</h3><div id="rmOpen" class="rm-rows"><div class="mgs-hint">Загрузка…</div></div></div>'
            + '</div>';

        host.body.querySelectorAll('[data-rm-make]').forEach(function (b) {
            b.addEventListener('click', function () { createRoom({ game: b.getAttribute('data-rm-make') }); });
        });
        var makeCustom = host.body.querySelector('#rmMakeCustom');
        if (makeCustom) makeCustom.addEventListener('click', function () {
            var sel = host.body.querySelector('#rmCustomGame');
            var id = Number(sel && sel.value) || 0;
            if (!id) { showLobbyErr('Сначала выберите свою игру на двоих (или включите режим «на двоих» в её настройках).'); return; }
            createRoom({ game: 'custom', user_game_id: id });
        });
        var form = host.body.querySelector('#rmJoinForm');
        if (form) form.addEventListener('submit', function (e) {
            e.preventDefault();
            var inp = host.body.querySelector('#rmJoinCode');
            var code = String((inp && inp.value) || '').trim().toUpperCase();
            if (!/^[A-Z0-9]{3,8}$/.test(code)) { showLobbyErr('Введите код комнаты (5 символов).'); return; }
            joinRoom(code);
        });
        var codeInp = host.body.querySelector('#rmJoinCode');
        if (codeInp) codeInp.addEventListener('input', function () { codeInp.value = codeInp.value.toUpperCase(); });

        loadLobby();
        loadCustomGames();
        st.timers.push(setInterval(function () {
            if (st && st.view === 'lobby' && !document.hidden) loadLobby();
        }, 3000));
    }

    function showLobbyErr(msg) {
        var e = host && host.body && host.body.querySelector('#rmErr');
        if (!e) { host.toast(msg); return; }
        e.textContent = msg || '';
        e.hidden = !msg;
    }

    function loadCustomGames() {
        if (!st) return;
        var seen = {}, list = [];
        function add(g) {
            if (g && g.multiplayer_enabled && !g.is_godot && g.code && !seen[g.id]) { seen[g.id] = 1; list.push(g); }
        }
        (api.state.catalog || []).forEach(add);
        api.apiCall('/api/get-my-codes/', { csrf: false }).then(function (r) {
            if (Array.isArray(r.data)) r.data.forEach(add);
            if (!st || st.view !== 'lobby') return;
            fillCustomSelect(list);
        }).catch(function () {
            if (st && st.view === 'lobby') fillCustomSelect(list);
        });
    }

    function fillCustomSelect(list) {
        var sel = host.body.querySelector('#rmCustomGame');
        if (!sel) return;
        st.customGames = list;
        if (!list.length) {
            sel.innerHTML = '<option value="">Нет игр с режимом «на двоих»</option>';
            return;
        }
        sel.innerHTML = list.map(function (g) {
            return '<option value="' + Number(g.id) + '">' + api.esc(g.name || ('Игра #' + g.id)) + '</option>';
        }).join('');
    }

    function loadLobby() {
        if (!st || st.view !== 'lobby') return;
        api.apiCall('/api/rooms/', { csrf: false }).then(function (r) {
            if (!st || st.view !== 'lobby') return;
            var d = r.data || {};
            if (r.status === 401) { renderLogin(); return; }
            if (r.status !== 200 || !d.ok) return;
            fillRooms('rmMine', d.mine || [], 'У вас нет активных комнат.', true);
            fillRooms('rmOpen', d.open || [], 'Сейчас никто не ждёт соперника — создайте свою комнату.', false);
        }).catch(function () {});
    }

    function fillRooms(boxId, rooms, emptyText, mine) {
        var box = host.body.querySelector('#' + boxId);
        if (!box) return;
        if (!rooms.length) { box.innerHTML = '<div class="mgs-hint">' + api.esc(emptyText) + '</div>'; return; }
        box.innerHTML = rooms.map(function (r) {
            var sub = mine
                ? ('Код ' + r.code + ' · ' + (r.guest ? (r.host + ' vs ' + r.guest) : 'ждём соперника'))
                : ('Создал ' + r.host);
            return '<div class="rm-row"><div class="rm-row-text"><b>' + api.esc(r.title || 'Игра') + '</b>'
                + '<span>' + api.esc(sub) + '</span></div>'
                + '<button type="button" class="btn small primary" data-rm-open="' + api.esc(r.code) + '" data-rm-game="' + api.esc(r.game || '') + '">' + (mine ? 'Открыть' : 'Играть') + '</button></div>';
        }).join('');
        box.querySelectorAll('[data-rm-open]').forEach(function (b) {
            b.addEventListener('click', function () {
                var code = b.getAttribute('data-rm-open');
                var game = b.getAttribute('data-rm-game') || '';
                if (mine) enterRoom(code, game); else joinRoom(code);
            });
        });
    }

    function createRoom(payload) {
        if (!st || st.busy) return;
        st.busy = true;
        showLobbyErr('');
        api.apiCall('/api/rooms/create/', { method: 'POST', body: payload }).then(function (r) {
            if (!st) return;
            st.busy = false;
            var d = r.data || {};
            if (r.status === 200 && d.ok && d.code) { enterRoom(d.code, payload.game === 'custom' ? 'custom' : payload.game); return; }
            if (r.status === 401) { renderLogin(); return; }
            showLobbyErr(apiErr(r, 'Не удалось создать комнату'));
        }).catch(function () {
            if (!st) return;
            st.busy = false;
            showLobbyErr('Нет связи с сайтом. Проверьте интернет.');
        });
    }

    function joinRoom(code) {
        if (!st || st.busy) return;
        st.busy = true;
        showLobbyErr('');
        api.apiCall('/api/rooms/' + encodeURIComponent(code) + '/join/', { method: 'POST', body: {} }).then(function (r) {
            if (!st) return;
            st.busy = false;
            var d = r.data || {};
            if (r.status === 200 && d.ok) { enterRoom(d.code || code, ''); return; }
            if (r.status === 401) { renderLogin(); return; }
            showLobbyErr(apiErr(r, 'Не удалось войти в комнату'));
        }).catch(function () {
            if (!st) return;
            st.busy = false;
            showLobbyErr('Нет связи с сайтом. Проверьте интернет.');
        });
    }

    /* ---------- комната ---------- */
    function enterRoom(code, game) {
        if (!st) return;
        clearTimers();
        teardownFrame();
        st.view = 'room';
        st.code = String(code || '').toUpperCase();
        st.game = game || '';
        st.data = null; st.prevBoard = null; st.drawnVersion = -1; st.busy = false; st.leaving = false;
        st.drawnStage = '';
        host.setTitle('Комната ' + st.code);
        host.body.classList.remove('mgs-stage-mode');
        host.body.innerHTML = '<div class="mgs-empty"><span class="spin"></span><span>Подключаюсь к комнате…</span></div>';
        st.timers.push(setInterval(pollState, 1000));
        pollState();
    }

    function pollState() {
        if (!st || st.view !== 'room' || st.leaving || !st.code) return;
        api.apiCall('/api/rooms/' + encodeURIComponent(st.code) + '/state/', { csrf: false }).then(function (r) {
            if (!st || st.view !== 'room' || st.leaving) return;
            var d = r.data || {};
            if (r.status === 200 && d.ok) {
                st.game = d.game || st.game;
                applyState(d);
            } else if (r.status === 404 || r.status === 403) {
                host.toast(apiErr(r, 'Комната больше недоступна'));
                leaveToLobby(false);
            }
        }).catch(function () {});
    }

    function applyState(d) {
        if (!st) return;
        if (st.data && Number(d.version) < Number(st.data.version)) return;
        var prev = st.data;
        var changed = Number(d.version) !== Number(st.drawnVersion);
        st.data = d;
        var game = d.game || st.game;
        if (game === 'custom') {
            st.game = 'custom';
            applyCustomState(d, prev, changed);
            return;
        }
        if (!host.body.querySelector('#rmBoard')) buildRoomDom();
        renderRoomHeader();
        if (changed) {
            var board = (d.state && d.state.board) || [];
            var allEmpty = board.every(function (v) { return v === null || v === undefined; });
            if (allEmpty) st.prevBoard = null;
            renderBoard();
            st.drawnVersion = Number(d.version);
        } else {
            renderBoard();
        }
    }

    function roomShellHtml(inner) {
        return '<div class="rm-room">'
            + '<div class="rm-top">'
            + '<div class="rm-players">'
            + '<div class="rm-pl p0" id="rmPl0"><i></i><span class="nm"></span></div>'
            + '<div class="rm-pl p1" id="rmPl1"><i></i><span class="nm"></span></div>'
            + '</div>'
            + '<div class="rm-status" id="rmStatus"></div>'
            + '</div>'
            + '<div class="rm-invite" id="rmInvite" hidden>'
            + '<div class="rm-code" id="rmCode"></div>'
            + '<p>Передайте код сопернику — он открывает «Онлайн-комнаты» → «Войти по коду» и вводит его. Или отправьте ссылку на комнату.</p>'
            + '<div class="rm-invite-btns">'
            + '<button type="button" class="btn small ghost" id="rmCopyCode">Скопировать код</button>'
            + '<button type="button" class="btn small ghost" id="rmCopyLink">Скопировать ссылку</button>'
            + '</div>'
            + '</div>'
            + inner
            + '</div>';
    }

    function buildRoomDom() {
        host.body.classList.remove('mgs-stage-mode');
        host.body.innerHTML = roomShellHtml(
            '<div class="rm-board" id="rmBoard"></div>'
            + '<div class="rm-actions">'
            + '<button type="button" class="btn primary" id="rmRematch" hidden>Реванш</button>'
            + '<button type="button" class="btn ghost" id="rmLeave">Выйти из комнаты</button>'
            + '</div>'
        );
        var board = host.body.querySelector('#rmBoard');
        if (board) board.addEventListener('click', function (e) {
            var b = e.target && e.target.closest ? e.target.closest('[data-mv]') : null;
            if (!b || b.disabled) return;
            sendMove(Number(b.getAttribute('data-mv')));
        });
        var leave = host.body.querySelector('#rmLeave');
        if (leave) leave.addEventListener('click', function () {
            var playing = st && st.data && st.data.status === 'playing';
            if (playing && !window.confirm('Выйти из комнаты? При выходе посреди партии вам засчитается поражение.')) return;
            leaveRoom(false);
        });
        var rem = host.body.querySelector('#rmRematch');
        if (rem) rem.addEventListener('click', rematch);
        var cc = host.body.querySelector('#rmCopyCode');
        if (cc) cc.addEventListener('click', function () {
            api.copyText(st.code).then(function (ok) { host.toast(ok ? 'Код скопирован' : st.code); });
        });
        var cl = host.body.querySelector('#rmCopyLink');
        if (cl) cl.addEventListener('click', function () {
            var url = api.SITE + '/room/' + st.code + '/';
            api.copyText(url).then(function (ok) { host.toast(ok ? 'Ссылка скопирована' : url); });
        });
    }

    function renderRoomHeader() {
        var d = st && st.data;
        if (!d) return;
        var stt = d.state || {};
        var players = d.players || [];
        for (var i = 0; i < 2; i++) {
            var box = host.body.querySelector('#rmPl' + i);
            if (!box) continue;
            var nm = players[i];
            var nmEl = box.querySelector('.nm');
            if (nmEl) nmEl.textContent = nm ? (nm + (d.you === i ? ' (вы)' : '')) : 'ждём соперника';
            box.classList.toggle('empty', !nm);
            box.classList.toggle('turn', d.status === 'playing' && stt.turn === i);
        }
        var s = host.body.querySelector('#rmStatus');
        if (s) {
            s.className = 'rm-status';
            if (d.status === 'waiting') s.textContent = 'Ждём соперника…';
            else if (d.status === 'playing') s.textContent = stt.turn === d.you ? 'Ваш ход' : ('Ходит ' + (players[stt.turn] || 'соперник'));
            else if (stt.winner === 'draw') s.textContent = 'Ничья';
            else if (stt.winner === d.you) {
                s.textContent = stt.reason === 'left' ? 'Соперник вышел — вы победили' : 'Вы победили!';
                s.classList.add('win');
            } else {
                s.textContent = 'Победил ' + (players[stt.winner] || 'соперник');
                s.classList.add('lose');
            }
        }
        var inv = host.body.querySelector('#rmInvite');
        if (inv) inv.hidden = d.status !== 'waiting';
        var codeEl = host.body.querySelector('#rmCode');
        if (codeEl) codeEl.textContent = st.code;
        var rb = host.body.querySelector('#rmRematch');
        if (rb) rb.hidden = !(d.status === 'finished' && stt.reason !== 'left' && st.game !== 'custom');
    }

    function canMove() {
        return !!(st && st.data && st.data.status === 'playing' && st.data.you !== null && st.data.you !== undefined
            && st.data.state && st.data.state.turn === st.data.you && !st.busy);
    }

    function renderBoard() {
        var box = host.body.querySelector('#rmBoard');
        if (!box || !st || !st.data) return;
        var s = st.data.state || {};
        var enabled = canMove(), prev = st.prevBoard, line = s.line || [];
        if (st.game === 'ttt') {
            var html = '<div class="ttt-grid">';
            (s.board || []).forEach(function (v, i) {
                var cls = 'ttt-cell';
                var empty = v === null || v === undefined;
                if (!empty) cls += ' m' + v + (prev && (prev[i] === null || prev[i] === undefined) ? ' new' : '');
                if (line.indexOf(i) >= 0) cls += ' win';
                var free = empty && enabled;
                if (free) cls += ' can';
                html += '<button type="button" class="' + cls + '"' + (free ? ' data-mv="' + i + '"' : ' disabled') + '>'
                    + (v === 0 ? '✕' : (v === 1 ? '○' : '')) + '</button>';
            });
            box.innerHTML = html + '</div>';
        } else if (st.game === 'c4') {
            var h2 = '<div class="c4-grid">';
            (s.board || []).forEach(function (v, i) {
                var col = i % 7;
                var cls = 'c4-cell';
                var empty = v === null || v === undefined;
                if (!empty) cls += ' p' + v + (prev && (prev[i] === null || prev[i] === undefined) ? ' new' : '');
                if (line.indexOf(i) >= 0) cls += ' win';
                if (enabled) cls += ' can';
                h2 += '<button type="button" class="' + cls + '"' + (enabled ? ' data-mv="' + col + '"' : ' disabled') + '></button>';
            });
            box.innerHTML = h2 + '</div>';
        }
        st.prevBoard = (s.board || []).slice();
    }

    function sendMove(move) {
        if (!canMove()) return;
        st.busy = true;
        api.apiCall('/api/rooms/' + encodeURIComponent(st.code) + '/move/', { method: 'POST', body: { move: move } }).then(function (r) {
            if (!st) return;
            st.busy = false;
            var d = r.data || {};
            if (r.status === 200 && d.ok) applyState(d);
            else { host.toast(apiErr(r, 'Ход не принят')); renderBoard(); }
        }).catch(function () {
            if (!st) return;
            st.busy = false;
            host.toast('Нет связи с сайтом');
            renderBoard();
        });
    }

    function rematch() {
        if (!st || st.busy) return;
        st.busy = true;
        api.apiCall('/api/rooms/' + encodeURIComponent(st.code) + '/rematch/', { method: 'POST', body: {} }).then(function (r) {
            if (!st) return;
            st.busy = false;
            var d = r.data || {};
            if (r.status === 200 && d.ok) applyState(d);
            else host.toast(apiErr(r, 'Не удалось начать реванш'));
        }).catch(function () {
            if (!st) return;
            st.busy = false;
            host.toast('Нет связи с сайтом');
        });
    }

    function leaveToLobby(sendLeave) {
        if (!st) return;
        var code = st.code;
        if (sendLeave && code) api.apiCall('/api/rooms/' + encodeURIComponent(code) + '/leave/', { method: 'POST', body: {} }).catch(function () {});
        st.code = ''; st.data = null; st.game = ''; st.leaving = false;
        host.body.classList.remove('mgs-stage-mode');
        renderLobby();
    }

    function leaveRoom(byBack) {
        if (!st) return;
        if (!st.code) { renderLobby(); return; }
        var code = st.code;
        st.leaving = true;
        clearTimers();
        teardownFrame();
        api.apiCall('/api/rooms/' + encodeURIComponent(code) + '/leave/', { method: 'POST', body: {} }).catch(function () {});
        leaveToLobby(false);
        if (!byBack) host.toast('Вы вышли из комнаты');
    }

    /* ---------- пользовательская игра (custom): SDK + ретранслятор ---------- */
    function applyCustomState(d, prev, changed) {
        var stt = d.state || {};
        var players = d.players || [];
        if (d.status === 'waiting') {
            if (!host.body.querySelector('#rmInvite') || st.drawnStage) {
                st.drawnStage = '';
                host.body.classList.remove('mgs-stage-mode');
                host.body.innerHTML = roomShellHtml(
                    '<div class="rm-custom-wait"><div class="mgs-hint">Игра начнётся, как только соперник войдёт по коду комнаты.</div>'
                    + '<button type="button" class="btn ghost" id="rmLeave">Выйти из комнаты</button></div>'
                );
                var lv = host.body.querySelector('#rmLeave');
                if (lv) lv.addEventListener('click', function () { leaveRoom(false); });
                var cc = host.body.querySelector('#rmCopyCode');
                if (cc) cc.addEventListener('click', function () {
                    api.copyText(st.code).then(function (ok) { host.toast(ok ? 'Код скопирован' : st.code); });
                });
                var cl = host.body.querySelector('#rmCopyLink');
                if (cl) cl.addEventListener('click', function () {
                    var url = api.SITE + '/room/' + st.code + '/';
                    api.copyText(url).then(function (ok) { host.toast(ok ? 'Ссылка скопирована' : url); });
                });
            }
            renderRoomHeader();
            return;
        }
        if (!st.drawnStage || st.drawnStage === 'waiting') {
            buildCustomStage();
        }
        updateCustomStage();
        var key = d.status + '|' + players.join('|') + '|' + d.you;
        if (key !== st.lastStatusKey) {
            st.lastStatusKey = key;
            if (st.gameReady) postToFrame({ type: 'mpStatus', status: d.status, players: players });
        }
        if (changed) st.drawnVersion = Number(d.version);
    }

    function buildCustomStage() {
        st.drawnStage = 'stage';
        st.frame = null; st.frameReady = false; st.gameReady = false; st.lastMsgId = 0;
        st.sendChain = Promise.resolve(); st.lastStatusKey = '';
        clearInterval(st.msgTimer); st.msgTimer = null;
        host.body.classList.add('mgs-stage-mode');
        host.body.innerHTML = '<div class="rm-stage">'
            + '<div class="rm-stage-bar">'
            + '<span class="rm-stage-names"><i class="p0"></i><b id="rmStageP0"></b><em>vs</em><i class="p1"></i><b id="rmStageP1"></b></span>'
            + '<button type="button" class="btn small ghost" id="rmStageLeave">Выйти</button>'
            + '</div>'
            + '<div class="rm-stage-wrap">'
            + '<iframe id="rmStageFrame" class="rm-stage-frame" title="Игра" allow="fullscreen; autoplay; gamepad" allowfullscreen sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation"></iframe>'
            + '<div class="rm-stage-msg" id="rmStageMsg"><span class="spin"></span><span>Загрузка игры…</span></div>'
            + '</div>'
            + '</div>';
        var leave = host.body.querySelector('#rmStageLeave');
        if (leave) leave.addEventListener('click', function () {
            if (st && st.data && st.data.status === 'playing' && !window.confirm('Выйти из комнаты?')) return;
            leaveRoom(false);
        });
        var ifr = host.body.querySelector('#rmStageFrame');
        st.frame = ifr;
        if (!ifr) return;
        ifr.addEventListener('load', function () {
            if (st && st.frame === ifr) {
                var m = host.body.querySelector('#rmStageMsg');
                if (m) m.classList.add('hide');
            }
        });
        var gid = Number(st.data.user_game_id) || 0;
        st.customId = gid;
        st.customLoading = true;
        resolveGame(gid).then(function (g) {
            if (!st || st.frame !== ifr) return;
            st.customLoading = false;
            if (!g || !g.code) {
                var m = host.body.querySelector('#rmStageMsg');
                if (m) m.innerHTML = '<span>Не удалось загрузить код игры.</span>';
                return;
            }
            st.customGame = g;
            ifr.srcdoc = api.createGameFrame(g.code, SDK);
            /* Достижения игры: при входе в комнату помечаем «играет» */
            api.apiCall('/api/achievements/u-' + gid + '/?play=1', { csrf: false }).catch(function () {});
        });
    }

    function resolveGame(id) {
        if (!id) return Promise.resolve(null);
        if (st.customGame && st.customGame.id === id) return Promise.resolve(st.customGame);
        var g = api.findGame(id);
        if (g && g.code) return Promise.resolve(g);
        return api.apiCall('/api/game/' + id + '/', { csrf: false }).then(function (r) {
            if (r.status === 200 && r.data && r.data.id) return r.data;
            return null;
        }).catch(function () { return null; });
    }

    function updateCustomStage() {
        var d = st && st.data;
        if (!d) return;
        var players = d.players || [];
        var a = host.body.querySelector('#rmStageP0'), b = host.body.querySelector('#rmStageP1');
        if (a) a.textContent = (players[0] || '—') + (d.you === 0 ? ' (вы)' : '');
        if (b) b.textContent = (players[1] || '—') + (d.you === 1 ? ' (вы)' : '');
    }

    function postToFrame(msg) {
        if (!st || !st.frame || !st.frame.contentWindow) return;
        try { st.frame.contentWindow.postMessage(msg, '*'); } catch (e) {}
    }

    function initPayload() {
        var d = st.data || {};
        return { type: 'mpInit', you: d.you, players: d.players || [], status: d.status, code: st.code };
    }

    function queueSend(data) {
        if (!st) return;
        var code = st.code;
        st.sendChain = st.sendChain.then(function () {
            return api.apiCall('/api/rooms/' + encodeURIComponent(code) + '/send/', { method: 'POST', body: { data: data } });
        }).catch(function () {});
    }

    function startMessagePoll() {
        if (!st || st.msgTimer) return;
        st.msgTimer = setInterval(pullMessages, 250);
        pullMessages();
    }

    function pullMessages() {
        if (!st || st.leaving || !st.gameReady || !st.frame || document.hidden) return;
        if (st.pulling) return;
        st.pulling = true;
        var code = st.code;
        api.apiCall('/api/rooms/' + encodeURIComponent(code) + '/messages/?after=' + Number(st.lastMsgId || 0), { csrf: false }).then(function (r) {
            st.pulling = false;
            if (!st || st.leaving || !st.frame) return;
            var d = r.data || {};
            if (r.status !== 200 || !d.ok) return;
            (d.messages || []).forEach(function (m) {
                st.lastMsgId = Math.max(Number(st.lastMsgId) || 0, Number(m.id) || 0);
                postToFrame({ type: 'mpMessage', data: m.data });
            });
        }).catch(function () { if (st) st.pulling = false; });
    }

    function onWindowMessage(e) {
        if (!st || st.view !== 'room' || st.game !== 'custom' || !st.frame) return;
        if (e.source !== st.frame.contentWindow) return;
        var d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 'mpHello') {
            st.gameReady = true;
            if (st.data) postToFrame(initPayload());
            startMessagePoll();
        } else if (d.type === 'mpSend') {
            if (st.data && st.data.status === 'playing') queueSend(d.data);
        } else if (d.type === 'gameScore' && st.customId && st.customGame && st.customGame.leaderboard_enabled) {
            var sc = Math.floor(Number(d.score));
            if (sc > 0) api.apiCall('/api/usergame-leaderboard/' + st.customId + '/submit/', { method: 'POST', body: { score: sc } }).catch(function () {});
        } else if (d.type === 'achievement' && st.customId) {
            api.apiCall('/api/achievements/u-' + st.customId + '/unlock/', { method: 'POST', body: { id: d.id } }).then(function (r) {
                var res = r.data || {};
                if (res && res.new) host.toast('Достижение: ' + (res.title || 'получено'));
            }).catch(function () {});
        } else if (d.type === 'achievements_define' && st.customId) {
            api.apiCall('/api/achievements/u-' + st.customId + '/define/', { method: 'POST', body: { list: d.list } }).catch(function () {});
        }
    }

    /* Возврат в приложение: сразу опрашиваем комнату, не дожидаясь таймера. */
    function onResume() {
        if (!st) return;
        if (st.view === 'room') { pollState(); if (st.game === 'custom' && st.gameReady) pullMessages(); }
        else if (st.view === 'lobby') loadLobby();
    }

    window.MGRooms = {
        show: show, close: close, back: back, onResume: onResume,
        onPlayerClosed: function () {}, onPlayerMessage: function () {}
    };
})();

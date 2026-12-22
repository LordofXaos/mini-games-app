/* Mini Игры — встроенные экраны приложения (2.2.0): профиль и безопасность,
   мои игры, добавление/правка игр, модерация, новости, отзывы/рейтинг/рекорды
   в карточке игры. Онлайн-комнаты (mgs-rooms.js) и LAN-режим (mgs-lan.js)
   открываются через этот же оверлей (#mgsScreen).
   Все запросы идут на JSON-API сайта через MGApp.apiCall / apiUpload. */
(function () {
    'use strict';

    window.MGScreens = function (api) {
        var APP_HDR = { 'X-MG-App': '1' };
        var NEWS_CACHE_KEY = 'mg_news_cache_v1';
        var NEWS_TTL = 120000;
        var STATUS_LABEL = { draft: 'Черновик', pending: 'На проверке', approved: 'Одобрено', rejected: 'Отклонено' };
        var CATS = [
            ['arcade', 'Аркада'], ['action', 'Экшен'], ['puzzle', 'Головоломка'], ['strategy', 'Стратегия'],
            ['adventure', 'Приключения'], ['rpg', 'RPG'], ['other', 'Другое']
        ];
        var PLATS = [['both', 'ПК и мобильные'], ['pc', 'Только ПК'], ['mobile', 'Только мобильные']];
        var SCREEN_TITLES = {
            profile: 'Профиль и безопасность', 'my-games': 'Мои игры', 'add-game': 'Добавить игру',
            'edit-game': 'Редактировать игру', moderation: 'Модерация', news: 'Новости проекта',
            rooms: 'Онлайн-комнаты', lan: 'Игра по локальной сети'
        };

        /* ---------- вспомогательное ---------- */
        function $(id) { return document.getElementById(id); }
        function esc(s) { return api.esc(s == null ? '' : String(s)); }
        function val(id) { var e = $(id); return e ? String(e.value == null ? '' : e.value) : ''; }
        function checked(id) { var e = $(id); return !!(e && e.checked); }
        function backSvg() {
            return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
        }
        function closeSvg() {
            return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
        }
        function errText(r, fallback) {
            var d = r && r.data;
            if (d && typeof d === 'object') {
                if (d.message) return String(d.message);
                if (d.error) return String(d.error);
            }
            if (r && r.status === 401) return 'Сессия истекла — войдите снова.';
            if (r && r.status === 403) return 'Нет доступа.';
            if (r && r.status === 404) return 'Не найдено.';
            if (r && r.status === 429) return 'Слишком часто. Подождите пару секунд.';
            return (fallback || 'Ошибка связи') + (r && r.status ? ' (HTTP ' + r.status + ')' : '');
        }
        function netErr(e) {
            var m = String((e && e.message) || e || '');
            if (!m || /failed to fetch|network|timeout|load failed|abort/i.test(m)) {
                return 'Нет связи с сайтом. Проверьте интернет и попробуйте снова.';
            }
            return m;
        }
        function setText(id, text) { var e = $(id); if (e) e.textContent = text || ''; }
        function showBox(id, msg) { var e = $(id); if (!e) return; e.textContent = msg || ''; e.hidden = !msg; }
        function showAuthError(msg) { showBox('mgAuthErr', msg); }
        function setBusy(btn, busy, label) {
            if (!btn) return;
            if (busy) {
                if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
                btn.disabled = true;
                if (label) btn.textContent = label;
            } else {
                btn.disabled = false;
                var l = btn.getAttribute('data-label');
                if (l) { btn.textContent = l; btn.removeAttribute('data-label'); }
            }
        }
        function roleOf(u) {
            if (!u) return api.currentRole() || '';
            if (u.role) return u.role;
            if (u.is_superuser) return 'Владелец сайта';
            if (u.is_moderator) return 'Модератор';
            return 'Игрок';
        }
        function updateCsrf(csrf) {
            if (!csrf) return;
            var s = api.getSession();
            if (s && s.csrf !== csrf) { s.csrf = csrf; api.setSession(s); }
        }

        /* ---------- оверлей экранов ---------- */
        var ov = null, headEl = null, bodyEl = null, hostObj = null;
        var active = { screen: '', opts: {}, mod: null, timers: [], token: 0 };
        var stack = [];

        function clearTimers() {
            for (var i = 0; i < active.timers.length; i++) { clearInterval(active.timers[i]); clearTimeout(active.timers[i]); }
            active.timers = [];
        }
        function addInterval(fn, ms) { var id = setInterval(fn, ms); active.timers.push(id); return id; }

        function ensureOverlay() {
            if (ov) return;
            ov = document.createElement('section');
            ov.id = 'mgsScreen';
            ov.className = 'mgs-screen';
            ov.setAttribute('aria-hidden', 'true');
            ov.setAttribute('role', 'dialog');
            ov.innerHTML = '<div class="mgs-top">'
                + '<button type="button" class="mgs-tbtn" data-mgs-nav="back" aria-label="Назад" title="Назад">' + backSvg() + '</button>'
                + '<div class="mgs-title" id="mgsTitle"></div>'
                + '<button type="button" class="mgs-tbtn" data-mgs-nav="close" aria-label="Закрыть" title="Закрыть">' + closeSvg() + '</button>'
                + '</div><div class="mgs-body" id="mgsBody"></div>';
            document.body.appendChild(ov);
            headEl = ov.querySelector('#mgsTitle');
            bodyEl = ov.querySelector('#mgsBody');
            ov.addEventListener('click', onOverlayClick);
            ov.addEventListener('submit', onOverlaySubmit);
            ov.addEventListener('change', onOverlayChange);
            ov.addEventListener('input', onOverlayInput);
            hostObj = {
                api: api, body: bodyEl,
                setTitle: function (t) { if (headEl) headEl.textContent = t || ''; },
                toast: function (m) { api.toast(m); },
                close: function () { closeOverlay(); }
            };
        }

        function closeDrawers() {
            try {
                var ab = $('accountBackdrop');
                if (ab && ab.classList.contains('open')) ab.click();
                var sb = $('sheetBackdrop');
                if (sb && sb.classList.contains('open')) sb.click();
            } catch (e) {}
        }

        function closeOverlay() {
            if (active.mod) {
                var m = active.mod; active.mod = null;
                try { m.close(); } catch (e) {}
            }
            clearTimers();
            active.token++;
            active.screen = ''; active.opts = {};
            stack = [];
            if (ov) { ov.classList.remove('open'); ov.setAttribute('aria-hidden', 'true'); }
            if (bodyEl) { bodyEl.classList.remove('mgs-stage-mode'); bodyEl.innerHTML = ''; }
        }

        function open(screen, opts) {
            if (!api) return;
            opts = opts || {};
            closeDrawers();
            ensureOverlay();
            var wasOpen = ov.classList.contains('open');
            if (!wasOpen) stack = [];
            else if (active.screen && !(active.screen === 'profile' && screen === 'profile')) {
                stack.push({ screen: active.screen, opts: active.opts });
            }
            ov.classList.add('open');
            ov.setAttribute('aria-hidden', 'false');
            show(screen, opts);
        }

        function show(screen, opts) {
            opts = opts || {};
            if (active.mod) { var old = active.mod; active.mod = null; try { old.close(); } catch (e) {} }
            clearTimers();
            active.token++;
            active.screen = screen; active.opts = opts;
            if (!bodyEl) return;
            bodyEl.classList.remove('mgs-stage-mode');
            bodyEl.scrollTop = 0;
            bodyEl.innerHTML = '';
            if (headEl) headEl.textContent = SCREEN_TITLES[screen] || 'Mini Игры';

            if (screen === 'profile') renderProfileScreen(opts);
            else if (screen === 'my-games') renderMyGamesScreen();
            else if (screen === 'add-game') renderAddGameScreen(opts);
            else if (screen === 'edit-game') renderEditGameScreen(opts);
            else if (screen === 'moderation') renderModerationScreen();
            else if (screen === 'news') renderNewsScreen(opts);
            else if (screen === 'rooms') openModule(window.MGRooms, opts);
            else if (screen === 'lan') openModule(window.MGLan, opts);
            else renderNeedLogin('Раздел');
        }

        function openModule(mod, opts) {
            if (!mod || !mod.show) {
                bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.warn + '</div><b>Модуль недоступен</b><span>Не удалось загрузить этот раздел приложения.</span></div>';
                return;
            }
            active.mod = mod;
            try { mod.show(hostObj, opts || {}); }
            catch (e) {
                active.mod = null;
                bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.warn + '</div><b>Ошибка раздела</b><span>' + esc(netErr(e)) + '</span></div>';
            }
        }

        function onBack() {
            if (!ov || !ov.classList.contains('open')) return false;
            if (active.mod) {
                var m = active.mod;
                try { if (m.back && m.back()) return true; } catch (e) {}
                closeOverlay();
                return true;
            }
            if (stack.length) {
                var p = stack.pop();
                show(p.screen, p.opts || {});
                return true;
            }
            closeOverlay();
            return true;
        }

        /* ---------- общие экраны-заглушки ---------- */
        function renderNeedLogin(title) {
            bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.lock + '</div><b>Нужно войти в аккаунт</b>'
                + '<span>Раздел «' + esc(title) + '» привязан к аккаунту сайта: войдите или зарегистрируйтесь прямо в приложении.</span>'
                + '<button type="button" class="btn primary" data-mgs-open="profile">Войти или зарегистрироваться</button></div>';
        }
        function renderScreenErr(title, msg, retryAct) {
            bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.warn + '</div><b>' + esc(title) + '</b>'
                + '<span>' + esc(msg || 'Ошибка') + '</span>'
                + (retryAct ? '<button type="button" class="btn primary" data-mg-act="' + esc(retryAct) + '">Повторить</button>' : '')
                + '</div>';
        }
        function sessionExpired(msg) {
            msg = msg || 'Сессия истекла — войдите снова.';
            api.setSession(null);
            api.state.account = { status: 'guest', loading: false, error: '', data: null, cached: false, at: 0 };
            try { api.renderAccount(); api.renderAll(); } catch (e) {}
            stack = [];
            api.toast('Сессия истекла — войдите снова');
            ensureOverlay();
            ov.classList.add('open'); ov.setAttribute('aria-hidden', 'false');
            show('profile', { msg: msg });
        }

        /* ================================================================
           ПРОФИЛЬ И БЕЗОПАСНОСТЬ (вход, регистрация, смена пароля, удаление)
           ================================================================ */
        var profUser = null;

        function renderProfileScreen(opts) {
            opts = opts || {};
            if (!api.isLoggedIn()) {
                renderAuth(opts.tab === 'register' ? 'register' : 'login', opts.msg || '');
                return;
            }
            loadProfile();
        }

        function renderAuth(tab, msg) {
            if (headEl) headEl.textContent = 'Профиль и безопасность';
            var login = tab !== 'register';
            var h = '<div class="mgs-auth">'
                + '<div class="mgs-card">'
                + '<h3>Аккаунт Mini Игры</h3>'
                + '<p class="mgs-hint">Единый аккаунт сайта и приложения: здесь хранятся ваши игры, рейтинги, достижения, онлайн-комнаты и уведомления.</p>'
                + '<div class="mgs-tabs">'
                + '<button type="button" class="mgs-tab' + (login ? ' on' : '') + '" data-mg-act="auth-tab" data-tab="login">Вход</button>'
                + '<button type="button" class="mgs-tab' + (!login ? ' on' : '') + '" data-mg-act="auth-tab" data-tab="register">Регистрация</button>'
                + '</div>'
                + '<div class="mgs-err' + (msg ? ' show' : '') + '" id="mgAuthErr"' + (msg ? '' : ' hidden') + '>' + esc(msg) + '</div>';
            if (login) {
                h += '<form id="mgLoginForm" class="mgs-form" novalidate>'
                    + '<label class="mgs-field"><span>Логин</span><input type="text" id="mgLoginUser" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Ваш логин"></label>'
                    + '<label class="mgs-field"><span>Пароль</span><input type="password" id="mgLoginPass" autocomplete="current-password" placeholder="Пароль"></label>'
                    + '<button type="submit" class="btn primary block" id="mgLoginBtn">Войти</button>'
                    + '<p class="mgs-hint center">Нет аккаунта? <button type="button" class="mgs-link" data-mg-act="auth-tab" data-tab="register">Зарегистрируйтесь</button></p>'
                    + '</form>';
            } else {
                h += '<form id="mgRegForm" class="mgs-form" novalidate>'
                    + '<label class="mgs-field"><span>Логин</span><input type="text" id="mgRegUser" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="Латиница, цифры, @ . + - _"></label>'
                    + '<div class="mgs-ferr" id="mgRegErrUser" hidden></div>'
                    + '<label class="mgs-field"><span>Пароль</span><input type="password" id="mgRegPass1" autocomplete="new-password" placeholder="Не короче 8 символов"></label>'
                    + '<div class="mgs-ferr" id="mgRegErrP1" hidden></div>'
                    + '<label class="mgs-field"><span>Пароль ещё раз</span><input type="password" id="mgRegPass2" autocomplete="new-password" placeholder="Повторите пароль"></label>'
                    + '<div class="mgs-ferr" id="mgRegErrP2" hidden></div>'
                    + '<button type="submit" class="btn primary block" id="mgRegBtn">Создать аккаунт</button>'
                    + '<p class="mgs-hint center">Уже есть аккаунт? <button type="button" class="mgs-link" data-mg-act="auth-tab" data-tab="login">Войти</button></p>'
                    + '</form>';
            }
            h += '</div></div>';
            bodyEl.innerHTML = h;
        }

        function doLogin() {
            var u = val('mgLoginUser').trim(), p = val('mgLoginPass');
            if (!u || !p) { showAuthError('Введите логин и пароль.'); return; }
            showAuthError('');
            var btn = $('mgLoginBtn');
            setBusy(btn, true, 'Вход…');
            api.apiCall('/api/app-login/', { method: 'POST', auth: false, body: { username: u, password: p } }).then(function (r) {
                if (active.screen !== 'profile') return;
                if (r.status === 200 && r.data && r.data.status === 'success' && r.data.session) {
                    api.setSession({
                        key: r.data.session,
                        username: (r.data.user && r.data.user.username) || u,
                        csrf: r.data.csrf || ''
                    });
                    api.state.account = { status: 'guest', loading: false, error: '', data: null, cached: false, at: 0 };
                    try { api.haptic(); } catch (e) {}
                    api.toast('Вход выполнен');
                    stack = [];
                    show('profile', {});
                    api.loadAccount(false);
                    return;
                }
                setBusy(btn, false);
                var msg = (r.data && r.data.message) || ((r.status === 400 || r.status === 401) ? 'Неверный логин или пароль.' : ('Не удалось войти (HTTP ' + r.status + ').'));
                showAuthError(msg);
            }).catch(function (e) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                showAuthError(netErr(e));
            });
        }

        function doRegister() {
            var u = val('mgRegUser').trim(), p1 = val('mgRegPass1'), p2 = val('mgRegPass2');
            showAuthError(''); showBox('mgRegErrUser', ''); showBox('mgRegErrP1', ''); showBox('mgRegErrP2', '');
            if (!u) { showBox('mgRegErrUser', 'Придумайте логин.'); return; }
            if (!p1) { showBox('mgRegErrP1', 'Придумайте пароль.'); return; }
            if (p1 !== p2) { showBox('mgRegErrP2', 'Пароли не совпадают.'); return; }
            var btn = $('mgRegBtn');
            setBusy(btn, true, 'Создаю аккаунт…');
            api.apiCall('/api/app-register/', { method: 'POST', auth: false, body: { username: u, password1: p1, password2: p2 } }).then(function (r) {
                if (active.screen !== 'profile') return;
                if (r.status === 200 && r.data && r.data.status === 'success' && r.data.session) {
                    api.setSession({
                        key: r.data.session,
                        username: (r.data.user && r.data.user.username) || u,
                        csrf: r.data.csrf || ''
                    });
                    api.state.account = { status: 'guest', loading: false, error: '', data: null, cached: false, at: 0 };
                    try { api.haptic(); } catch (e) {}
                    api.toast('Аккаунт создан — вы вошли');
                    stack = [];
                    show('profile', {});
                    api.loadAccount(false);
                    return;
                }
                setBusy(btn, false);
                var d = r.data || {};
                var errs = d.errors || {};
                var first = '';
                if (errs.username && errs.username[0]) { showBox('mgRegErrUser', errs.username[0]); first = first || errs.username[0]; }
                if (errs.password1 && errs.password1[0]) { showBox('mgRegErrP1', errs.password1[0]); first = first || errs.password1[0]; }
                if (errs.password2 && errs.password2[0]) { showBox('mgRegErrP2', errs.password2[0]); first = first || errs.password2[0]; }
                showAuthError(d.message || first || ('Не удалось зарегистрироваться (HTTP ' + r.status + ').'));
            }).catch(function (e) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                showAuthError(netErr(e));
            });
        }

        function loadProfile() {
            if (headEl) headEl.textContent = 'Профиль и безопасность';
            bodyEl.innerHTML = '<div class="mgs-loading"><span class="spin"></span><span>Загружаю профиль…</span></div>';
            var token = active.token;
            api.apiCall('/api/app-profile/', { csrf: false }).then(function (r) {
                if (token !== active.token || active.screen !== 'profile') return;
                if (r.status === 200 && r.data && r.data.ok && r.data.user) {
                    if (r.data.csrf) updateCsrf(r.data.csrf);
                    renderProfileIn(r.data.user);
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                renderScreenErr('Не удалось загрузить профиль', errText(r), 'profile-retry');
            }).catch(function (e) {
                if (token !== active.token || active.screen !== 'profile') return;
                renderScreenErr('Не удалось загрузить профиль', netErr(e), 'profile-retry');
            });
        }

        function renderProfileIn(u) {
            profUser = u;
            var role = roleOf(u);
            var letter = String(u.username || 'И').charAt(0).toUpperCase();
            var h = '<div class="mgs-stack">'
                + '<div class="mgs-card mgs-prof-head">'
                + '<div class="mgs-avatar">' + esc(letter) + '</div>'
                + '<div class="mgs-prof-info"><b>' + esc(u.username || 'Игрок') + '</b>'
                + '<span class="mgs-role">' + esc(role) + '</span>'
                + '<span class="mgs-prof-meta">' + (u.email ? esc(u.email) + ' · ' : '') + 'на сайте ' + (Number(u.days) || 0) + ' дн.</span>'
                + '</div></div>'
                + '<form class="mgs-card mgs-form" id="mgProfileForm" novalidate>'
                + '<h3>Данные аккаунта</h3>'
                + '<label class="mgs-field"><span>Логин</span><input type="text" id="mgProfUser" value="' + esc(u.username || '') + '" autocomplete="username" autocapitalize="off" spellcheck="false"></label>'
                + '<div class="mgs-ferr" id="mgProfErrUser" hidden></div>'
                + '<label class="mgs-field"><span>Электронная почта</span><input type="email" id="mgProfEmail" value="' + esc(u.email || '') + '" autocomplete="email" spellcheck="false" placeholder="необязательно"></label>'
                + '<div class="mgs-ferr" id="mgProfErrEmail" hidden></div>'
                + '<div class="mgs-ok" id="mgProfOk" hidden></div>'
                + '<div class="mgs-err" id="mgProfErr" hidden></div>'
                + '<button type="submit" class="btn primary block" id="mgProfBtn">Сохранить данные</button>'
                + '</form>'
                + '<form class="mgs-card mgs-form" id="mgPassForm" novalidate>'
                + '<h3>Смена пароля</h3>'
                + '<p class="mgs-hint">После смены пароля остальные устройства потребуют войти заново — эта сессия сохранится.</p>'
                + '<label class="mgs-field"><span>Текущий пароль</span><input type="password" id="mgPassOld" autocomplete="current-password"></label>'
                + '<div class="mgs-ferr" id="mgPassErrOld" hidden></div>'
                + '<label class="mgs-field"><span>Новый пароль</span><input type="password" id="mgPassNew1" autocomplete="new-password"></label>'
                + '<div class="mgs-ferr" id="mgPassErrNew1" hidden></div>'
                + '<label class="mgs-field"><span>Новый пароль ещё раз</span><input type="password" id="mgPassNew2" autocomplete="new-password"></label>'
                + '<div class="mgs-ferr" id="mgPassErrNew2" hidden></div>'
                + '<div class="mgs-err" id="mgPassErr" hidden></div>'
                + '<div class="mgs-ok" id="mgPassOk" hidden></div>'
                + '<button type="submit" class="btn primary block" id="mgPassBtn">Изменить пароль</button>'
                + '</form>'
                + '<div class="mgs-card">'
                + '<h3>Сессия</h3>'
                + '<p class="mgs-hint">Вход выполнен под аккаунтом ' + esc(u.username || '') + '. Выйти можно в любой момент — скачанные игры и каталог останутся на устройстве.</p>'
                + '<button type="button" class="btn ghost block" data-mg-act="logout">Выйти из аккаунта</button>'
                + '</div>'
                + '<div class="mgs-card mgs-danger">'
                + '<h3>Удаление аккаунта</h3>'
                + '<p class="mgs-hint">Аккаунт, ваши игры, рейтинги и комментарии удаляются навсегда. Это действие нельзя отменить.</p>'
                + '<form id="mgDelForm" class="mgs-form" novalidate>'
                + '<label class="mgs-field"><span>Пароль для подтверждения</span><input type="password" id="mgDelPass" autocomplete="current-password" placeholder="Текущий пароль"></label>'
                + '<div class="mgs-err" id="mgDelErr" hidden></div>'
                + '<button type="submit" class="btn coral block" id="mgDelBtn">Удалить аккаунт навсегда</button>'
                + '</form></div>'
                + '</div>';
            bodyEl.innerHTML = h;
        }

        function saveProfile() {
            showBox('mgProfOk', ''); showBox('mgProfErr', ''); showBox('mgProfErrUser', ''); showBox('mgProfErrEmail', '');
            var username = val('mgProfUser').trim(), email = val('mgProfEmail').trim();
            if (!username) { showBox('mgProfErrUser', 'Логин не может быть пустым.'); return; }
            var btn = $('mgProfBtn');
            setBusy(btn, true, 'Сохраняю…');
            api.apiCall('/api/app-profile/', { method: 'POST', headers: APP_HDR, body: { action: 'profile', username: username, email: email } }).then(function (r) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                if (r.status === 200 && r.data && r.data.ok) {
                    if (r.data.csrf) updateCsrf(r.data.csrf);
                    if (r.data.user) {
                        profUser = r.data.user;
                        var hu = bodyEl.querySelector('.mgs-prof-info b');
                        if (hu) hu.textContent = r.data.user.username || '';
                        var hm = bodyEl.querySelector('.mgs-prof-meta');
                        if (hm) hm.textContent = (r.data.user.email ? r.data.user.email + ' · ' : '') + 'на сайте ' + Number(r.data.user.days || 0) + ' дн.';
                    }
                    showBox('mgProfOk', r.data.message || 'Данные аккаунта сохранены.');
                    api.toast(r.data.message || 'Данные аккаунта сохранены');
                    api.loadAccount(false);
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                var errs = (r.data && r.data.errors) || {};
                if (errs.username && errs.username[0]) showBox('mgProfErrUser', errs.username[0]);
                if (errs.email && errs.email[0]) showBox('mgProfErrEmail', errs.email[0]);
                var other = errs.__all__ ? errs.__all__[0] : '';
                showBox('mgProfErr', (r.data && r.data.message) || other || errText(r));
            }).catch(function (e) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                showBox('mgProfErr', netErr(e));
            });
        }

        function savePassword() {
            showBox('mgPassOk', ''); showBox('mgPassErr', ''); showBox('mgPassErrOld', ''); showBox('mgPassErrNew1', ''); showBox('mgPassErrNew2', '');
            var o = val('mgPassOld'), n1 = val('mgPassNew1'), n2 = val('mgPassNew2');
            if (!o) { showBox('mgPassErrOld', 'Введите текущий пароль.'); return; }
            if (!n1) { showBox('mgPassErrNew1', 'Введите новый пароль.'); return; }
            if (n1 !== n2) { showBox('mgPassErrNew2', 'Пароли не совпадают.'); return; }
            var btn = $('mgPassBtn');
            setBusy(btn, true, 'Сохраняю…');
            api.apiCall('/api/app-profile/', { method: 'POST', headers: APP_HDR, body: { action: 'password', old_password: o, new_password1: n1, new_password2: n2 } }).then(function (r) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                if (r.status === 200 && r.data && r.data.ok) {
                    var s = api.getSession() || {};
                    if (r.data.session) s.key = r.data.session;
                    if (r.data.csrf) s.csrf = r.data.csrf;
                    if (s.key) api.setSession(s);
                    $('mgPassOld').value = ''; $('mgPassNew1').value = ''; $('mgPassNew2').value = '';
                    showBox('mgPassOk', r.data.message || 'Пароль изменён.');
                    api.toast(r.data.message || 'Пароль изменён');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                var errs = (r.data && r.data.errors) || {};
                if (errs.old_password && errs.old_password[0]) showBox('mgPassErrOld', errs.old_password[0]);
                if (errs.new_password1 && errs.new_password1[0]) showBox('mgPassErrNew1', errs.new_password1[0]);
                if (errs.new_password2 && errs.new_password2[0]) showBox('mgPassErrNew2', errs.new_password2[0]);
                var other = errs.__all__ ? errs.__all__[0] : '';
                showBox('mgPassErr', other || (errs.new_password1 ? '' : ((r.data && r.data.message) || errText(r))));
            }).catch(function (e) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                showBox('mgPassErr', netErr(e));
            });
        }

        function doLogout() {
            if (!window.confirm('Выйти из аккаунта?')) return;
            var s = api.getSession();
            var uname = api.currentUsername() || (s && s.username) || '';
            if (s) api.apiCall('/api/app-logout/', { method: 'POST', body: {} }).catch(function () {});
            if (uname) { try { localStorage.removeItem('mg_account_snap:' + uname); } catch (e) {} }
            api.setSession(null);
            api.state.account = { status: 'guest', loading: false, error: '', data: null, cached: false, at: 0 };
            try { api.renderAccount(); api.renderAll(); } catch (e) {}
            api.toast('Вы вышли из аккаунта');
            stack = [];
            show('profile', { msg: 'Вы вышли из аккаунта.' });
        }

        function deleteAccount() {
            showBox('mgDelErr', '');
            var pw = val('mgDelPass');
            if (!pw) { showBox('mgDelErr', 'Введите пароль для подтверждения.'); return; }
            if (!window.confirm('Удалить аккаунт навсегда? Это действие нельзя отменить.')) return;
            var btn = $('mgDelBtn');
            setBusy(btn, true, 'Удаляю…');
            api.apiCall('/api/app-profile/', { method: 'POST', headers: APP_HDR, body: { action: 'delete', password: pw } }).then(function (r) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                if (r.status === 200 && r.data && r.data.ok) {
                    api.accountAfterDelete();
                    try { api.renderAll(); } catch (e) {}
                    api.toast('Аккаунт удалён');
                    stack = [];
                    show('profile', { tab: 'login', msg: 'Аккаунт удалён.' });
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                showBox('mgDelErr', errText(r, 'Не удалось удалить аккаунт'));
            }).catch(function (e) {
                if (active.screen !== 'profile') return;
                setBusy(btn, false);
                showBox('mgDelErr', netErr(e));
            });
        }

        /* === PART2 === */
        /* ================================================================
           МОИ ИГРЫ
           ================================================================ */
        var myg = { list: null, loading: false, err: '' };

        function renderMyGamesScreen() {
            if (!api.isLoggedIn()) { renderNeedLogin('Мои игры'); return; }
            if (headEl) headEl.textContent = 'Мои игры';
            loadMyGames();
        }

        function loadMyGames() {
            if (headEl) headEl.textContent = 'Мои игры';
            bodyEl.innerHTML = '<div class="mgs-loading"><span class="spin"></span><span>Загружаю ваши игры…</span></div>';
            var token = active.token;
            api.apiCall('/api/get-my-codes/', { csrf: false }).then(function (r) {
                if (token !== active.token || active.screen !== 'my-games') return;
                if (r.status === 401 || r.status === 403) { sessionExpired(); return; }
                if (r.status === 200 && Array.isArray(r.data)) {
                    myg.list = r.data;
                    paintMyGames();
                    return;
                }
                bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.warn + '</div><b>Не удалось загрузить ваши игры</b>'
                    + '<span>Проверьте интернет или войдите в аккаунт заново — возможно, сессия истекла.</span>'
                    + '<button type="button" class="btn primary" data-mg-act="mygames-retry">Повторить</button>'
                    + '<button type="button" class="btn ghost" data-mgs-open="profile">Профиль и вход</button></div>';
            }).catch(function (e) {
                if (token !== active.token || active.screen !== 'my-games') return;
                bodyEl.innerHTML = '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.warn + '</div><b>Не удалось загрузить ваши игры</b>'
                    + '<span>' + esc(netErr(e)) + '</span>'
                    + '<button type="button" class="btn primary" data-mg-act="mygames-retry">Повторить</button></div>';
            });
        }

        function catLabel(c) {
            for (var i = 0; i < CATS.length; i++) if (CATS[i][0] === c) return CATS[i][1];
            return 'Игра';
        }
        function platLabel(p) {
            for (var i = 0; i < PLATS.length; i++) if (PLATS[i][0] === p) return PLATS[i][1];
            return 'Любая платформа';
        }
        function gameTypeLabel(g) {
            if (g.is_godot) return 'Godot Web';
            if (g.is_multi_file) return 'Проект';
            if (String(g.code || '').indexOf('id="pyFiles"') !== -1) return 'Python';
            return 'HTML';
        }
        function extractPy(g) {
            if (!g || g.is_multi_file || typeof g.code !== 'string') return null;
            if (g.code.indexOf('id="pyFiles"') === -1) return null;
            try {
                var m = g.code.match(/<script type="application\/json" id="pyFiles">([\s\S]*?)<\/script>/);
                var pf = m ? JSON.parse(m[1]) : null;
                if (pf && typeof pf['main.py'] === 'string' && Object.keys(pf).length === 1) return pf['main.py'];
            } catch (e) {}
            return null;
        }
        function findMyGame(id) {
            var list = myg.list || [];
            for (var i = 0; i < list.length; i++) if (Number(list[i].id) === Number(id)) return list[i];
            return null;
        }

        function paintMyGames() {
            if (active.screen !== 'my-games') return;
            var list = myg.list || [];
            var h = '<div class="mgs-mygames">'
                + '<div class="mgs-rowhead"><span class="mgs-hint">' + (list.length ? ('Ваших игр: ' + list.length + '. Новые и изменённые игры сохраняются черновиком и отправляются на модерацию вручную.') : 'Здесь появятся ваши игры.') + '</span>'
                + '<button type="button" class="btn primary small" data-mgs-open="add-game">＋ Добавить игру</button></div>';
            if (!list.length) {
                h += '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.pad + '</div><b>У вас пока нет игр</b>'
                    + '<span>Добавьте HTML-код, Python-игру, ZIP-проект или Godot Web-экспорт. После проверки игра появится в общем каталоге.</span>'
                    + '<button type="button" class="btn primary" data-mgs-open="add-game">Добавить первую игру</button></div>';
            } else {
                h += list.map(mgCardHtml).join('');
            }
            h += '</div>';
            bodyEl.innerHTML = h;
        }

        function mgCardHtml(g) {
            var st = g.status || 'draft';
            var stLabel = g.status_display || STATUS_LABEL[st] || st;
            var type = gameTypeLabel(g);
            var badges = '<span class="mgs-b mgs-b-' + esc(st) + '">' + esc(stLabel) + '</span>'
                + '<span class="mgs-b">' + esc(type) + '</span>'
                + '<span class="mgs-b">' + esc(catLabel(g.category)) + '</span>'
                + '<span class="mgs-b">' + esc(platLabel(g.compatibility)) + '</span>';
            if (g.multiplayer_enabled && !g.is_godot) badges += '<span class="mgs-b mint">2 игрока</span>';
            if (g.leaderboard_enabled) badges += '<span class="mgs-b sun">Рекорды</span>';
            var meta = [];
            if (g.date) meta.push('создана ' + g.date);
            if (g.updated && g.updated !== g.date) meta.push('изменена ' + g.updated);
            if (g.views != null) meta.push('просмотров: ' + Number(g.views || 0));
            if (g.rating_avg) meta.push('★ ' + Number(g.rating_avg).toFixed(1) + ' (' + Number(g.ratings_count || 0) + ')');
            var note = '';
            if (st === 'rejected' && g.moderation_comment) {
                note = '<div class="mgs-note bad"><b>Причина отклонения:</b> ' + esc(g.moderation_comment) + '</div>';
            } else if (st === 'pending') {
                note = '<div class="mgs-note">Игра ждёт проверки модератором. После одобрения она появится в каталоге.</div>';
            } else if (st === 'draft') {
                note = '<div class="mgs-note">Черновик видны только вам. Протестируйте игру и отправьте её на модерацию.</div>';
            } else if (st === 'approved') {
                note = '<div class="mgs-note ok">Игра опубликована в каталоге.</div>';
            }
            var acts = '<div class="mgs-card-actions">'
                + '<button type="button" class="btn small primary" data-mg-act="mg-test" data-id="' + Number(g.id) + '">▶ Тест</button>';
            if (st === 'draft' || st === 'rejected') {
                acts += '<button type="button" class="btn small ghost" data-mg-act="mg-submit" data-id="' + Number(g.id) + '">На модерацию</button>';
            }
            acts += '<button type="button" class="btn small ghost" data-mg-act="mg-edit" data-id="' + Number(g.id) + '">Изменить</button>'
                + '<button type="button" class="btn small coral" data-mg-act="mg-del" data-id="' + Number(g.id) + '">Удалить</button>'
                + '</div>';
            return '<article class="mgs-card mgs-gamecard">'
                + '<div class="mgs-gamecard-top"><b class="mgs-gamecard-name">' + esc(g.name || 'Без названия') + '</b><span class="mgs-gamecard-id">#' + Number(g.id) + '</span></div>'
                + '<div class="mgs-badges">' + badges + '</div>'
                + (note || '')
                + (meta.length ? '<div class="mgs-gamecard-meta">' + esc(meta.join(' · ')) + '</div>' : '')
                + acts + '</article>';
        }

        function mgTest(id) {
            var g = findMyGame(id);
            if (!g) { api.toast('Игра не найдена — обновите список'); return; }
            api.playCommunity(g, { offline: true, subtitle: 'Тест · ваша игра' });
        }
        function mgSubmit(id) {
            var g = findMyGame(id);
            if (!g) return;
            if (!window.confirm('Отправить игру «' + (g.name || '') + '» на проверку модератору?')) return;
            api.apiCall('/api/submit-for-moderation/' + Number(id) + '/', { method: 'POST', body: {} }).then(function (r) {
                if (active.screen !== 'my-games') return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    if (r.data.game) {
                        var idx = (myg.list || []).map(function (x) { return Number(x.id); }).indexOf(Number(id));
                        if (idx >= 0) myg.list[idx] = r.data.game;
                    } else { loadMyGames(); return; }
                    paintMyGames();
                    api.toast('Игра отправлена на модерацию');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось отправить на модерацию'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function mgDelete(id) {
            var g = findMyGame(id);
            if (!g) return;
            if (!window.confirm('Удалить игру «' + (g.name || '') + '» безвозвратно? Вместе с ней удалятся рекорды и достижения.')) return;
            api.apiCall('/api/delete-game/' + Number(id) + '/', { method: 'DELETE' }).then(function (r) {
                if (active.screen !== 'my-games') return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    myg.list = (myg.list || []).filter(function (x) { return Number(x.id) !== Number(id); });
                    paintMyGames();
                    api.toast('Игра удалена');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось удалить игру'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }

        /* ================================================================
           ДОБАВЛЕНИЕ И РЕДАКТИРОВАНИЕ ИГРЫ
           ================================================================ */
        var fg = null;
        var INDEX_TPL = '<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="UTF-8">\n  <title>Моя игра</title>\n</head>\n<body>\n\n</body>\n</html>';

        function isSuperRole() { return api.currentRole() === 'Владелец сайта'; }

        function renderAddGameScreen() {
            if (!api.isLoggedIn()) { renderNeedLogin('Добавить игру'); return; }
            openGameForm(null);
        }
        function renderEditGameScreen(opts) {
            if (!api.isLoggedIn()) { renderNeedLogin('Редактировать игру'); return; }
            opts = opts || {};
            var g = opts.game || null;
            if (!g && opts.id) g = findMyGame(opts.id);
            if (!g) { renderScreenErr('Игра не найдена', 'Откройте «Мои игры» и выберите игру заново.', 'mygames-retry'); return; }
            openGameForm(g);
        }

        function openGameForm(g) {
            var isEdit = !!g;
            var kind = 'simple';
            if (g) {
                if (g.is_godot) kind = 'godot';
                else if (g.is_multi_file) kind = 'multi';
                else if (extractPy(g) !== null) kind = 'python';
            }
            var code = '';
            if (g && !g.is_godot && !g.is_multi_file) {
                code = kind === 'python' ? extractPy(g) : (g.code || '');
            }
            fg = {
                mode: isEdit ? 'edit' : 'add', id: g ? Number(g.id) : 0, game: g || null,
                kind: kind, cover: (g && g.cover_image) || '',
                shots: (g && Array.isArray(g.screenshots)) ? g.screenshots.slice(0, 6) : [],
                files: (g && g.is_multi_file && g.files && typeof g.files === 'object') ? g.files : {},
                zipFile: null, godotFiles: [], busy: false
            };
            if (headEl) headEl.textContent = isEdit ? 'Редактировать игру' : 'Добавить игру';

            var isGodot = kind === 'godot';
            var cats = CATS.map(function (c) {
                return '<option value="' + c[0] + '"' + (((g && g.category) || 'other') === c[0] ? ' selected' : '') + '>' + esc(c[1]) + '</option>';
            }).join('');
            var plats = PLATS.map(function (p) {
                return '<option value="' + p[0] + '"' + (((g && g.compatibility) || 'both') === p[0] ? ' selected' : '') + '>' + esc(p[1]) + '</option>';
            }).join('');
            var kindBtns = '';
            if (isGodot) {
                kindBtns = '<div class="mgs-kinds"><span class="mgs-b sun">Godot Web</span><span class="mgs-hint">Тип Godot-игры изменить нельзя — можно поменять название, описание, обложку и оформление.</span></div>';
            } else {
                var kinds = [['simple', 'HTML-код'], ['python', 'Python'], ['multi', 'Проект'], ['zip', 'ZIP-архив']];
                if (!isEdit) kinds.push(['godot', 'Godot Web']);
                kindBtns = '<div class="mgs-kinds">' + kinds.map(function (k) {
                    return '<button type="button" class="mgs-kind' + (k[0] === kind ? ' on' : '') + '" data-mg-act="kind" data-kind="' + k[0] + '">' + esc(k[1]) + '</button>';
                }).join('') + '</div>';
            }
            var hasColor = !!(g && g.cart_color);
            var colorVal = (g && g.cart_color) || '#c6ff3d';
            var h = '<form id="mgGameForm" class="mgs-form mgs-gameform" novalidate>'
                + '<div class="mgs-card"><h3>Основное</h3>'
                + '<div class="mgs-grid2">'
                + '<label class="mgs-field"><span>Название игры</span><input type="text" id="mgName" maxlength="100" value="' + esc((g && g.name) || '') + '" placeholder="Например, Космический тир" autocomplete="off"></label>'
                + '<label class="mgs-field"><span>Категория</span><select id="mgCat">' + cats + '</select></label>'
                + '</div>'
                + '<label class="mgs-field"><span>Платформа</span><select id="mgPlat">' + plats + '</select></label>'
                + '<label class="mgs-field"><span>Описание</span><textarea id="mgDesc" rows="3" placeholder="Коротко расскажите, как играть и чем она интересна">' + esc((g && g.description) || '') + '</textarea></label>'
                + '</div>'
                + '<div class="mgs-card"><h3>Тип игры</h3>' + kindBtns
                + '<div class="mgs-block" id="mgBlockCode"' + ((kind === 'simple' || kind === 'python') ? '' : ' hidden') + '>'
                + '<label class="mgs-field"><span id="mgCodeLabel">Исходный код (HTML / JS / CSS)</span><textarea id="mgCode" class="mgs-code" rows="10" spellcheck="false" placeholder="&lt;div&gt;Вставь свой готовый HTML/JS код игры сюда...&lt;/div&gt;">' + esc(code) + '</textarea></label>'
                + '<div class="mgs-row2"><label class="btn ghost small mgs-filebtn">Загрузить файл<input type="file" id="mgCodeFile" accept=".html,.htm,.txt,.py,.js,.css" hidden></label><span class="mgs-hint" id="mgCodeFileInfo"></span></div>'
                + '<p class="mgs-hint">Код запускается в песочнице приложения. Для Python понадобится интернет (Pyodide).</p>'
                + '</div>'
                + '<div class="mgs-block" id="mgBlockMulti"' + (kind === 'multi' ? '' : ' hidden') + '>'
                + '<p class="mgs-hint">Файлы проекта (обязателен index.html). CSS, JS, картинки и звуки доступны игре через <code>window.GAME_ASSETS["имя_файла"]</code>.</p>'
                + '<div id="mgFiles" class="mgs-files"></div>'
                + '<button type="button" class="btn ghost small" data-mg-act="file-add">＋ Добавить файл</button></div>'
                + '<div class="mgs-block" id="mgBlockZip"' + (kind === 'zip' ? '' : ' hidden') + '>'
                + '<label class="mgs-field"><span>' + (isEdit ? 'Новый ZIP-архив проекта (заменит текущие файлы)' : 'ZIP-архив проекта') + '</span><input type="file" id="mgZip" accept=".zip"></label>'
                + '<p class="mgs-hint" id="mgZipInfo">Внутри обязателен index.html. Лимит — 25 МБ после распаковки.</p></div>'
                + '<div class="mgs-block" id="mgBlockGodot"' + (isGodot ? '' : ' hidden') + '>'
                + '<p class="mgs-hint">В Godot выберите Project → Export → Web и отключите Thread Support. Экспортируйте игру и прикрепите ZIP папки экспорта или сразу файлы index.html, index.js, index.wasm, index.pck. Лимит — <b>30 МБ</b>.</p>'
                + (isGodot
                    ? '<p class="mgs-note">Файлы Godot-игры заменяются только загрузкой новой игры; здесь меняются название, описание, обложка и оформление.</p>'
                    : '<label class="mgs-field"><span>ZIP-архив папки экспорта или файлы экспорта</span><input type="file" id="mgGodotFiles" multiple accept=".zip,.html,.htm,.js,.mjs,.wasm,.gz,.pck,.png,.svg,.jpg,.jpeg,.webp,.ico,.json,.css,.ogg,.wav,.mp3"></label><div class="mgs-hint" id="mgGodotInfo"></div>')
                + '<p class="mgs-hint">Рекорды из Godot 4: <code>JavaScriptBridge.eval("window.parent.postMessage({type:\'gameScore\', score: %d}, \'*\')" % score)</code></p>'
                + ((isEdit || isSuperRole())
                    ? '<label class="mgs-field"><span>Папка экспорта на сервере (main/static/godot/)' + (isSuperRole() ? '' : ' — только для владельца') + '</span><input type="text" id="mgGodotDir" maxlength="60" autocapitalize="off" spellcheck="false" value="' + esc((g && g.godot_dir) || '') + '"' + (isSuperRole() ? '' : ' disabled') + ' placeholder="например, my_game"></label>'
                    : '')
                + '</div>'
                + '</div>'
                + '<div class="mgs-card"><h3>Оформление</h3>'
                + '<div class="mgs-cover-row"><div class="mgs-cover-prev" id="mgCoverPrev"></div>'
                + '<div class="mgs-cover-btns"><label class="btn ghost small mgs-filebtn">Выбрать обложку<input type="file" id="mgCover" accept="image/*" hidden></label>'
                + '<button type="button" class="btn ghost small" id="mgCoverDel" data-mg-act="cover-del"' + (fg.cover ? '' : ' hidden') + '>Убрать</button>'
                + '<span class="mgs-hint">До 3 МБ</span></div></div>'
                + '<label class="mgs-field"><span>Скриншоты (до 6, до 3 МБ каждый)</span><input type="file" id="mgShots" accept="image/*" multiple></label>'
                + '<div class="mgs-shots" id="mgShotsPrev"></div>'
                + '<label class="mgs-check"><input type="checkbox" id="mgColorAuto"' + (hasColor ? '' : ' checked') + '><span>Цвет карточки автоматически</span></label>'
                + '<label class="mgs-field mgs-color-field"><span>Свой цвет карточки</span><input type="color" id="mgColor" value="' + esc(colorVal) + '"' + (hasColor ? '' : ' disabled') + '></label>'
                + '</div>'
                + '<div class="mgs-card"><h3>Дополнительно</h3>'
                + '<label class="mgs-check"><input type="checkbox" id="mgLeader"' + (g && g.leaderboard_enabled ? ' checked' : '') + '><span>Таблица рекордов — игра отправляет <code>postMessage</code> с типом <code>gameScore</code></span></label>'
                + '<label class="mgs-check" id="mgMultiWrap"><input type="checkbox" id="mgMulti"' + (g && g.multiplayer_enabled ? ' checked' : '') + '><span>Режим на двоих — онлайн-комнаты и игра по локальной сети (LAN)</span></label>'
                + '</div>'
                + '<div class="mgs-err" id="mgFormErr" hidden></div>'
                + '<button type="submit" class="btn primary block" id="mgFormSubmit">Сохранить в черновик</button>'
                + '</form>';
            bodyEl.innerHTML = h;
            if (kind === 'multi') fillFileRows();
            paintCoverPrev();
            paintShotsPrev();
            syncKindBlocks();
        }

        function fillFileRows() {
            var box = $('mgFiles');
            if (!box) return;
            var files = fg.files || {};
            var keys = Object.keys(files);
            if (!keys.length) {
                if (fg.mode === 'add') files = { 'index.html': INDEX_TPL, 'style.css': '', 'script.js': '' };
                else files = { 'index.html': '' };
                fg.files = files; keys = Object.keys(files);
            }
            box.innerHTML = keys.map(function (name) {
                return '<div class="mgs-file-row">'
                    + '<div class="mgs-file-head"><input type="text" class="mgs-fname" value="' + esc(name) + '" placeholder="index.html" autocapitalize="off" spellcheck="false">'
                    + '<button type="button" class="mgs-fdel" data-mg-act="file-del" aria-label="Убрать файл">✕</button></div>'
                    + '<textarea class="mgs-fcontent" rows="4" spellcheck="false" placeholder="Содержимое файла…">' + esc(files[name] || '') + '</textarea>'
                    + '</div>';
            }).join('');
        }
        function addFileRow() {
            var box = $('mgFiles');
            if (!box) return;
            var div = document.createElement('div');
            div.className = 'mgs-file-row';
            div.innerHTML = '<div class="mgs-file-head"><input type="text" class="mgs-fname" value="" placeholder="например, game.js" autocapitalize="off" spellcheck="false">'
                + '<button type="button" class="mgs-fdel" data-mg-act="file-del" aria-label="Убрать файл">✕</button></div>'
                + '<textarea class="mgs-fcontent" rows="4" spellcheck="false" placeholder="Содержимое файла…"></textarea>';
            box.appendChild(div);
            var inp = div.querySelector('.mgs-fname'); if (inp) inp.focus();
        }

        function paintCoverPrev() {
            var box = $('mgCoverPrev');
            if (!box) return;
            if (fg.cover) box.innerHTML = '<img src="' + esc(fg.cover) + '" alt="">';
            else {
                var n = val('mgName').trim() || 'И';
                box.textContent = n.charAt(0).toUpperCase();
            }
            var del = $('mgCoverDel');
            if (del) del.hidden = !fg.cover;
        }
        function paintShotsPrev() {
            var box = $('mgShotsPrev');
            if (!box) return;
            if (!fg.shots.length) { box.innerHTML = ''; return; }
            box.innerHTML = fg.shots.map(function (src, i) {
                return '<div class="mgs-shot"><img src="' + esc(src) + '" alt=""><button type="button" data-mg-act="shot-del" data-i="' + i + '" aria-label="Убрать скриншот">✕</button></div>';
            }).join('');
        }
        function syncKindBlocks() {
            if (!fg) return;
            var k = fg.kind;
            var map = { simple: 'mgBlockCode', python: 'mgBlockCode', multi: 'mgBlockMulti', zip: 'mgBlockZip', godot: 'mgBlockGodot' };
            ['mgBlockCode', 'mgBlockMulti', 'mgBlockZip', 'mgBlockGodot'].forEach(function (id) {
                var el = $(id); if (el) el.hidden = (map[k] !== id);
            });
            var btns = bodyEl.querySelectorAll('[data-mg-act="kind"]');
            for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-kind') === k);
            var lbl = $('mgCodeLabel'), ta = $('mgCode');
            if (lbl) lbl.textContent = k === 'python' ? 'Код игры на Python (main.py)' : 'Исходный код (HTML / JS / CSS)';
            if (ta) ta.placeholder = k === 'python' ? '# Вставь Python-код игры сюда…' : '<div>Вставь свой готовый HTML/JS код игры сюда...</div>';
            var mc = $('mgMulti'), mw = $('mgMultiWrap');
            if (mc && mw) {
                if (k === 'godot') { mc.checked = false; mc.disabled = true; mw.hidden = true; }
                else { mc.disabled = false; mw.hidden = false; }
            }
        }
        function setFormBusy(busy, label) {
            if (!fg) return;
            fg.busy = !!busy;
            var btn = $('mgFormSubmit');
            setBusy(btn, busy, label || 'Сохраняю…');
        }
        function readCoverFile(file) {
            if (!file) return;
            if (file.size > 3 * 1024 * 1024) { api.toast('Фото слишком большое (максимум ~3 МБ)'); return; }
            try {
                var r = new FileReader();
                r.onload = function () { if (!fg) return; fg.cover = String(r.result || ''); paintCoverPrev(); };
                r.readAsDataURL(file);
            } catch (e) { api.toast('Не удалось прочитать файл'); }
        }
        function readShotsFiles(fileList) {
            var files = Array.prototype.slice.call(fileList || []).slice(0, 6);
            if (!fg) return;
            var kept = files.filter(function (f) { if (f.size > 3 * 1024 * 1024) { api.toast('Скриншот «' + f.name + '» больше 3 МБ — пропущен'); return false; } return true; });
            fg.shots = [];
            var left = kept.length;
            if (!left) { paintShotsPrev(); return; }
            kept.forEach(function (file) {
                try {
                    var r = new FileReader();
                    r.onload = function () {
                        if (!fg) return;
                        // сохраняем порядок, даже если файлы прочитались не по очереди
                        var idx = kept.indexOf(file);
                        fg.shots[idx] = String(r.result || '');
                        left--;
                        if (left <= 0) { fg.shots = fg.shots.filter(Boolean).slice(0, 6); paintShotsPrev(); }
                    };
                    r.onerror = function () { left--; if (left <= 0) { fg.shots = fg.shots.filter(Boolean); paintShotsPrev(); } };
                    r.readAsDataURL(file);
                } catch (e) { left--; }
            });
        }
        function readCodeFile(file) {
            if (!file) return;
            try {
                var r = new FileReader();
                r.onload = function () {
                    var ta = $('mgCode'); if (!ta) return;
                    ta.value = String(r.result || '');
                    setText('mgCodeFileInfo', 'Загружено: ' + file.name + ', ' + ta.value.length + ' символов');
                };
                r.readAsText(file);
            } catch (e) { api.toast('Не удалось открыть файл'); }
        }

        function collectFiles() {
            var files = {};
            var rows = bodyEl.querySelectorAll('#mgFiles .mgs-file-row');
            for (var i = 0; i < rows.length; i++) {
                var nm = rows[i].querySelector('.mgs-fname'), ct = rows[i].querySelector('.mgs-fcontent');
                var name = String((nm && nm.value) || '').trim();
                if (name) files[name] = String((ct && ct.value) || '');
            }
            return files;
        }

        function submitGameForm() {
            if (!fg || fg.busy) return;
            showBox('mgFormErr', '');
            var name = val('mgName').trim();
            var category = val('mgCat') || 'other';
            var platform = val('mgPlat') || 'both';
            var description = val('mgDesc');
            var kind = fg.kind;
            var isEdit = fg.mode === 'edit';
            var cartColor = checked('mgColorAuto') ? '' : (val('mgColor') || '');
            var leader = checked('mgLeader');
            var multiplayer = kind === 'godot' ? false : checked('mgMulti');
            var cover = fg.cover || '';
            var shots = (fg.shots || []).filter(Boolean).slice(0, 6);

            function fail(msg) {
                showBox('mgFormErr', msg);
                var e = $('mgFormErr'); if (e && e.scrollIntoView) { try { e.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (x) {} }
            }
            function str(k, v) { return { key: k, value: String(v == null ? '' : v) }; }
            function finish(promise) {
                setFormBusy(true, kind === 'godot' || kind === 'zip' ? 'Загрузка на сервер…' : 'Сохраняю…');
                return promise.then(function (r) {
                    setFormBusy(false);
                    if (active.screen !== 'add-game' && active.screen !== 'edit-game') return;
                    if (r.status === 200 && r.data && r.data.status === 'success') {
                        api.toast((r.data && r.data.message) || 'Игра сохранена в черновик');
                        fg = null;
                        stack = [];
                        show('my-games', {});
                        return;
                    }
                    if (r.status === 401) { sessionExpired(); return; }
                    fail(errText(r, 'Не удалось сохранить игру'));
                }).catch(function (e) {
                    setFormBusy(false);
                    if (active.screen !== 'add-game' && active.screen !== 'edit-game') return;
                    fail(netErr(e));
                });
            }

            if (!name) { fail('Укажите название игры.'); return; }

            if (kind === 'simple' || kind === 'python' || kind === 'multi') {
                var body = {
                    name: name, category: category, platform: platform, description: description,
                    cover_image: cover, screenshots: shots,
                    leaderboard_enabled: leader, multiplayer_enabled: multiplayer, cart_color: cartColor
                };
                if (kind === 'multi') {
                    var files = collectFiles();
                    if (!Object.keys(files).length) { fail('Добавьте хотя бы один файл проекта.'); return; }
                    if (!files['index.html'] && !files['main.py']) { fail('Нужен файл index.html (или main.py для Python-игры) — это точка входа проекта.'); return; }
                    body.is_multi_file = true;
                    body.files = files;
                } else {
                    var code = val('mgCode');
                    if (!code.trim()) { fail(kind === 'python' ? 'Вставьте Python-код игры.' : 'Вставьте код игры.'); return; }
                    body.is_multi_file = false;
                    body.code = code;
                    if (kind === 'python') body.language = 'python';
                }
                finish(api.apiCall(isEdit ? ('/api/edit-game/' + fg.id + '/') : '/api/add-code/', { method: 'POST', body: body }));
                return;
            }

            if (kind === 'zip') {
                var zf = fg.zipFile;
                if (!zf) { fail('Выберите ZIP-файл проекта.'); return; }
                var zentries = [
                    str('name', name), str('category', category), str('platform', platform), str('description', description),
                    str('cover_image', cover)
                ];
                shots.forEach(function (s) { zentries.push(str('screenshots', s)); });
                zentries.push(str('leaderboard_enabled', leader ? 'true' : 'false'));
                zentries.push(str('multiplayer_enabled', multiplayer ? 'true' : 'false'));
                zentries.push(str('cart_color', cartColor));
                zentries.push({ key: 'zip_file', file: zf, fileName: zf.name || 'game.zip', contentType: zf.type || 'application/zip' });
                finish(api.apiUpload(isEdit ? ('/api/edit-game-zip/' + fg.id + '/') : '/api/add-code-zip/', zentries));
                return;
            }

            // Godot Web
            if (isEdit) {
                var dir = val('mgGodotDir').trim().toLowerCase() || ((fg.game && fg.game.godot_dir) || '');
                if (!dir) { fail('Укажите папку с экспортом Godot.'); return; }
                finish(api.apiCall('/api/edit-godot-game/' + fg.id + '/', {
                    method: 'POST',
                    body: {
                        name: name, category: category, platform: platform, description: description,
                        godot_dir: dir, cover_image: cover, screenshots: shots,
                        leaderboard_enabled: leader, cart_color: cartColor
                    }
                }));
                return;
            }
            var gfiles = fg.godotFiles || [];
            var gdir = val('mgGodotDir').trim().toLowerCase();
            if (!gfiles.length) {
                if (!gdir) { fail('Прикрепите ZIP-архив папки экспорта Godot или выберите файлы экспорта (index.html, index.js, index.wasm, index.pck).'); return; }
                finish(api.apiCall('/api/add-godot-game/', {
                    method: 'POST',
                    body: {
                        name: name, category: category, platform: platform, description: description,
                        godot_dir: gdir, cover_image: cover, screenshots: shots,
                        leaderboard_enabled: leader, cart_color: cartColor
                    }
                }));
                return;
            }
            var total = 0;
            for (var i = 0; i < gfiles.length; i++) total += Number(gfiles[i].size) || 0;
            if (total > 30 * 1024 * 1024) { fail('Файлы Godot-игры весят больше 30 МБ — уменьшите игру.'); return; }
            var gentries = [
                str('name', name), str('category', category), str('platform', platform), str('description', description),
                str('cover_image', cover)
            ];
            shots.forEach(function (s) { gentries.push(str('screenshots', s)); });
            gentries.push(str('leaderboard_enabled', leader ? 'true' : 'false'));
            gentries.push(str('cart_color', cartColor));
            if (gfiles.length === 1 && /\.zip$/i.test(gfiles[0].name || '')) {
                gentries.push({ key: 'zip_file', file: gfiles[0], fileName: gfiles[0].name, contentType: gfiles[0].type || 'application/zip' });
            } else {
                gfiles.forEach(function (f) {
                    gentries.push({ key: 'files', file: f, fileName: f.name, contentType: f.type || 'application/octet-stream' });
                });
            }
            finish(api.apiUpload('/api/upload-godot-game/', gentries));
        }

        /* === PART3 === */
        /* ================================================================
           МОДЕРАЦИЯ (игры на проверке, жалобы на комментарии, модераторы)
           ================================================================ */
        var modSt = { data: null };

        function renderModerationScreen() {
            if (!api.isLoggedIn()) { renderNeedLogin('Модерация'); return; }
            if (headEl) headEl.textContent = 'Модерация';
            loadModeration();
        }

        function loadModeration() {
            bodyEl.innerHTML = '<div class="mgs-loading"><span class="spin"></span><span>Загружаю очередь модерации…</span></div>';
            var token = active.token;
            api.apiCall('/api/app-moderation/', { csrf: false }).then(function (r) {
                if (token !== active.token || active.screen !== 'moderation') return;
                if (r.status === 401) { sessionExpired(); return; }
                if (r.status === 403) {
                    renderScreenErr('Модерация недоступна', errText(r, 'Раздел доступен только модераторам.'), null);
                    return;
                }
                if (r.status === 200 && r.data && r.data.ok) {
                    modSt.data = r.data;
                    if (r.data.csrf) updateCsrf(r.data.csrf);
                    paintModeration();
                    return;
                }
                renderScreenErr('Не удалось загрузить очередь модерации', errText(r), 'mod-retry');
            }).catch(function (e) {
                if (token !== active.token || active.screen !== 'moderation') return;
                renderScreenErr('Не удалось загрузить очередь модерации', netErr(e), 'mod-retry');
            });
        }

        function paintModeration() {
            if (active.screen !== 'moderation') return;
            var d = modSt.data || {};
            var games = d.games || [], reports = d.reports || [], users = d.users || [];
            var h = '<div class="mgs-stack">'
                + '<div class="mgs-card mgs-mod-intro"><div class="mgs-rowhead"><span class="mgs-hint">Одобряйте игры и разбирайте жалобы на комментарии. Решения сразу применяются к сайту и приложению.</span>'
                + '<button type="button" class="btn ghost small" data-mg-act="mod-refresh">Обновить</button></div>'
                + '<div class="mgs-mod-stats"><span><b>' + games.length + '</b> игр на проверке</span><span><b>' + reports.length + '</b> жалоб</span></div></div>';

            h += '<div class="mgs-section-title"><h2>Игры на проверке</h2></div>';
            if (!games.length) {
                h += '<div class="mgs-card mgs-hint">Игр, ожидающих проверки, нет.</div>';
            } else {
                h += games.map(function (g) {
                    var badges = '<span class="mgs-b">' + esc(g.category_display || catLabel(g.category)) + '</span>'
                        + '<span class="mgs-b">' + esc(platLabel(g.platform)) + '</span>';
                    if (g.is_godot) badges += '<span class="mgs-b sun">Godot Web</span>';
                    if (g.multiplayer_enabled) badges += '<span class="mgs-b mint">2 игрока</span>';
                    var codeBlock = g.code
                        ? '<details class="mgs-details"><summary>Показать код игры</summary><pre class="mgs-code-view">' + esc(g.code) + '</pre></details>'
                        : (g.godot_url ? '<div class="mgs-hint">Godot-экспорт: ' + esc(g.godot_url) + '</div>' : '');
                    return '<article class="mgs-card mgs-mod-item">'
                        + '<div class="mgs-mod-head"><b>' + esc(g.name || 'Без названия') + '</b><span class="mgs-gamecard-id">#' + Number(g.id) + '</span></div>'
                        + '<div class="mgs-badges">' + badges + '</div>'
                        + '<div class="mgs-gamecard-meta">Автор: ' + esc(g.author || 'ANONYMOUS') + ' · создана ' + esc(g.created || '') + '</div>'
                        + (g.description ? '<p class="mgs-mod-desc">' + esc(g.description) + '</p>' : '')
                        + codeBlock
                        + '<div class="mgs-card-actions">'
                        + '<button type="button" class="btn small primary" data-mg-act="mod-approve" data-id="' + Number(g.id) + '">Одобрить</button>'
                        + '<button type="button" class="btn small coral" data-mg-act="mod-reject" data-id="' + Number(g.id) + '">Отклонить</button>'
                        + '</div></article>';
                }).join('');
            }

            h += '<div class="mgs-section-title"><h2>Жалобы на комментарии</h2></div>';
            if (!reports.length) {
                h += '<div class="mgs-card mgs-hint">Жалоб на комментарии нет.</div>';
            } else {
                h += reports.map(function (rp) {
                    return '<article class="mgs-card mgs-mod-item">'
                        + '<div class="mgs-mod-head"><b>Игра: ' + esc(rp.game_name || ('#' + rp.game_id)) + '</b><span class="mgs-gamecard-id">жалоба #' + Number(rp.id) + '</span></div>'
                        + '<div class="mgs-gamecard-meta">Комментарий от ' + esc(rp.username || '') + ' · ' + esc(rp.created || '') + '</div>'
                        + '<div class="mgs-mod-quote">' + esc(rp.text || '') + '</div>'
                        + (rp.reason ? '<div class="mgs-mod-reason"><b>Причина жалобы:</b> ' + esc(rp.reason) + '</div>' : '<div class="mgs-mod-reason">Причина не указана</div>')
                        + '<div class="mgs-gamecard-meta">Пожаловался: ' + esc(rp.reporter || '') + '</div>'
                        + '<div class="mgs-card-actions">'
                        + '<button type="button" class="btn small coral" data-mg-act="rep-del" data-id="' + Number(rp.id) + '">Удалить комментарий</button>'
                        + '<button type="button" class="btn small ghost" data-mg-act="rep-dismiss" data-id="' + Number(rp.id) + '">Отклонить жалобу</button>'
                        + '</div></article>';
                }).join('');
            }

            if (users.length) {
                h += '<div class="mgs-section-title"><h2>Модераторы</h2></div><div class="mgs-card"><p class="mgs-hint">Владелец сайта может назначать и снимать модераторов. Модераторы проверяют игры и жалобы в этом разделе.</p><div class="mgs-rows">';
                h += users.map(function (u) {
                    return '<div class="mgs-mod-user"><span class="mgs-mod-username">' + esc(u.username || '') + (u.is_moderator ? ' <em class="mgs-b mint">модератор</em>' : '') + '</span>'
                        + '<button type="button" class="btn small ' + (u.is_moderator ? 'ghost' : 'primary') + '" data-mg-act="mod-user" data-uid="' + Number(u.id) + '">'
                        + (u.is_moderator ? 'Снять модератора' : 'Сделать модератором') + '</button></div>';
                }).join('');
                h += '</div></div>';
            }
            h += '</div>';
            bodyEl.innerHTML = h;
        }

        function modApprove(id) {
            if (!window.confirm('Одобрить игру и опубликовать её в каталоге?')) return;
            api.apiCall('/api/moderate-game/' + Number(id) + '/', { method: 'POST', body: { action: 'approve' } }).then(function (r) {
                if (active.screen !== 'moderation') return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    if (modSt.data) modSt.data.games = (modSt.data.games || []).filter(function (g) { return Number(g.id) !== Number(id); });
                    paintModeration();
                    api.toast('Игра одобрена и опубликована');
                    try { api.loadCatalog(false, true); } catch (e) {}
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось одобрить игру'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function modReject(id) {
            var c = window.prompt('Причина отклонения (её увидит автор игры):', '');
            if (c === null) return;
            api.apiCall('/api/moderate-game/' + Number(id) + '/', { method: 'POST', body: { action: 'reject', comment: String(c || '').trim() } }).then(function (r) {
                if (active.screen !== 'moderation') return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    if (modSt.data) modSt.data.games = (modSt.data.games || []).filter(function (g) { return Number(g.id) !== Number(id); });
                    paintModeration();
                    api.toast('Игра отклонена');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось отклонить игру'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function modResolveReport(id, action) {
            if (action === 'delete' && !window.confirm('Удалить комментарий и закрыть жалобу?')) return;
            api.apiCall('/api/comment-reports/' + Number(id) + '/resolve/', { method: 'POST', body: { action: action } }).then(function (r) {
                if (active.screen !== 'moderation') return;
                if (r.status === 200 && r.data && r.data.status === 'success' && !r.data.error) {
                    if (modSt.data) modSt.data.reports = (modSt.data.reports || []).filter(function (x) { return Number(x.id) !== Number(id); });
                    paintModeration();
                    api.toast(action === 'delete' ? 'Комментарий удалён, жалоба закрыта' : 'Жалоба отклонена');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось обработать жалобу'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function modToggleUser(uid) {
            api.apiCall('/api/toggle-moderator/' + Number(uid) + '/', { method: 'POST', body: {} }).then(function (r) {
                if (active.screen !== 'moderation') return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    var list = (modSt.data && modSt.data.users) || [];
                    for (var i = 0; i < list.length; i++) if (Number(list[i].id) === Number(uid)) list[i].is_moderator = !!r.data.is_moderator;
                    paintModeration();
                    api.toast(r.data.is_moderator ? 'Пользователь назначен модератором' : 'Роль модератора снята');
                    if (Number(uid) === Number(api.state.account && api.state.account.data && api.state.account.data.user ? api.state.account.data.user.id : 0)) api.loadAccount(false);
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось изменить роль'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }

        /* ================================================================
           НОВОСТИ (экран + блок на главной)
           ================================================================ */
        var newsState = { data: null, loading: false, editing: null, busy: false };
        var homeNewsFetching = false;

        function readNewsCache() {
            try {
                var c = JSON.parse(localStorage.getItem(NEWS_CACHE_KEY) || 'null');
                if (c && Array.isArray(c.news)) return c;
            } catch (e) {}
            return null;
        }
        function writeNewsCache(news) {
            try { localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify({ at: Date.now(), news: news || [] })); } catch (e) {}
        }

        function paintHomeNews(news) {
            var el = $('homeNews');
            if (!el) {
                var v = $('view-home');
                if (!v) return;
                el = document.createElement('div'); el.id = 'homeNews'; v.appendChild(el);
            }
            if (!news || !news.length) { el.innerHTML = ''; el.hidden = true; return; }
            el.hidden = false;
            el.innerHTML = '<div class="sec-head"><h2>Новости проекта</h2>'
                + '<button type="button" class="link-btn" data-mgs-open="news">Все новости →</button></div>'
                + '<div class="home-news">' + news.slice(0, 3).map(function (n) {
                    var txt = String(n.text || '');
                    return '<button type="button" class="home-news-item" data-mgs-open="news">'
                        + '<b>' + esc(n.title || 'Новость') + '</b>'
                        + '<span>' + esc(n.created || '') + '</span>'
                        + '<p>' + esc(txt.length > 150 ? txt.slice(0, 150) + '…' : txt) + '</p></button>';
                }).join('') + '</div>';
        }

        function renderHomeNews() {
            try {
                var c = readNewsCache();
                if (c) paintHomeNews(c.news);
                else {
                    var el = $('homeNews');
                    if (el) { el.innerHTML = ''; el.hidden = true; }
                }
                if (homeNewsFetching) return;
                if (c && Date.now() - (c.at || 0) < NEWS_TTL) return;
                homeNewsFetching = true;
                api.apiCall('/api/app-news/', { auth: false }).then(function (r) {
                    homeNewsFetching = false;
                    if (r.status === 200 && r.data && r.data.ok) {
                        var list = r.data.news || [];
                        writeNewsCache(list);
                        paintHomeNews(list);
                    }
                }).catch(function () { homeNewsFetching = false; });
            } catch (e) { homeNewsFetching = false; }
        }

        function renderNewsScreen() {
            if (headEl) headEl.textContent = 'Новости проекта';
            bodyEl.innerHTML = '<div class="mgs-loading"><span class="spin"></span><span>Загружаю новости…</span></div>';
            var token = active.token;
            api.apiCall('/api/app-news/', { auth: false }).then(function (r) {
                if (token !== active.token || active.screen !== 'news') return;
                if (r.status === 200 && r.data && r.data.ok) {
                    newsState.data = r.data.news || [];
                    writeNewsCache(newsState.data);
                    paintNews();
                    return;
                }
                renderScreenErr('Не удалось загрузить новости', errText(r), 'news-retry');
            }).catch(function (e) {
                if (token !== active.token || active.screen !== 'news') return;
                var c = readNewsCache();
                if (c && c.news) {
                    newsState.data = c.news;
                    paintNews();
                    if (headEl) headEl.textContent = 'Новости проекта';
                    var h = bodyEl.querySelector('.mgs-news-offline');
                    if (!h) {
                        var d = document.createElement('div');
                        d.className = 'mgs-err show mgs-news-offline';
                        d.textContent = 'Нет связи с сайтом — показаны сохранённые новости.';
                        bodyEl.insertBefore(d, bodyEl.firstChild);
                    }
                    return;
                }
                renderScreenErr('Не удалось загрузить новости', netErr(e), 'news-retry');
            });
        }

        function paintNews() {
            if (active.screen !== 'news') return;
            var list = newsState.data || [];
            var canEdit = isSuperRole();
            var h = '<div class="mgs-stack">';
            h += '<div class="mgs-rowhead"><span class="mgs-hint">Что нового на сайте и в приложении.</span>'
                + '<span class="mgs-row-btns">'
                + (canEdit ? '<button type="button" class="btn primary small" data-mg-act="news-add">＋ Добавить</button>' : '')
                + '<button type="button" class="btn ghost small" data-mg-act="news-retry">Обновить</button></span></div>';
            if (newsState.editing) {
                var ed = newsState.editing;
                h += '<form class="mgs-card mgs-form" id="mgNewsForm" novalidate>'
                    + '<h3>' + (ed.id ? 'Изменить новость' : 'Новая новость') + '</h3>'
                    + '<label class="mgs-field"><span>Заголовок</span><input type="text" id="mgNewsTitle" maxlength="150" value="' + esc(ed.title || '') + '" placeholder="Коротко о главном"></label>'
                    + '<label class="mgs-field"><span>Текст новости</span><textarea id="mgNewsText" rows="6" maxlength="3000" placeholder="Подробности...">' + esc(ed.text || '') + '</textarea></label>'
                    + '<div class="mgs-err" id="mgNewsErr" hidden></div>'
                    + '<div class="mgs-card-actions"><button type="submit" class="btn primary" id="mgNewsBtn">' + (ed.id ? 'Сохранить' : 'Опубликовать') + '</button>'
                    + '<button type="button" class="btn ghost" data-mg-act="news-cancel">Отмена</button></div></form>';
            }
            if (!list.length) {
                h += '<div class="mgs-empty"><div class="mgs-empty-ico">' + window.MGI.news + '</div><b>Новостей пока нет</b><span>Как только на сайте появятся новости, они отобразятся здесь и на главной странице приложения.</span></div>';
            } else {
                h += list.map(function (n) {
                    return '<article class="mgs-card mgs-news">'
                        + '<div class="mgs-news-head"><b>' + esc(n.title || 'Новость') + '</b><span class="mgs-news-date">' + esc(n.created || '') + '</span></div>'
                        + (n.author ? '<div class="mgs-gamecard-meta">Автор: ' + esc(n.author) + '</div>' : '')
                        + '<div class="mgs-news-text">' + esc(n.text || '') + '</div>'
                        + (canEdit ? '<div class="mgs-card-actions">'
                            + '<button type="button" class="btn small ghost" data-mg-act="news-edit" data-id="' + Number(n.id) + '">Изменить</button>'
                            + '<button type="button" class="btn small coral" data-mg-act="news-del" data-id="' + Number(n.id) + '">Удалить</button></div>' : '')
                        + '</article>';
                }).join('');
            }
            h += '</div>';
            bodyEl.innerHTML = h;
        }

        function submitNewsForm() {
            if (newsState.busy || !newsState.editing) return;
            showBox('mgNewsErr', '');
            var title = val('mgNewsTitle').trim(), text = val('mgNewsText').trim();
            if (!title || !text) { showBox('mgNewsErr', 'Заполните заголовок и текст новости.'); return; }
            var ed = newsState.editing;
            newsState.busy = true;
            var btn = $('mgNewsBtn');
            setBusy(btn, true, 'Сохраняю…');
            api.apiCall('/api/app-news/', {
                method: 'POST', headers: APP_HDR,
                body: { action: ed.id ? 'edit' : 'add', id: ed.id || 0, title: title, text: text }
            }).then(function (r) {
                newsState.busy = false;
                if (active.screen !== 'news') return;
                setBusy(btn, false);
                if (r.status === 200 && r.data && r.data.ok) {
                    var list = newsState.data || [];
                    if (ed.id) {
                        list = list.map(function (n) { return Number(n.id) === Number(ed.id) ? (r.data.news || n) : n; });
                    } else if (r.data.news) {
                        list.unshift(r.data.news);
                    }
                    newsState.data = list;
                    writeNewsCache(list);
                    newsState.editing = null;
                    paintNews();
                    api.toast(r.data.message || 'Сохранено');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                showBox('mgNewsErr', errText(r, 'Не удалось сохранить новость'));
            }).catch(function (e) {
                newsState.busy = false;
                setBusy(btn, false);
                showBox('mgNewsErr', netErr(e));
            });
        }

        function newsDelete(id) {
            if (!window.confirm('Удалить новость?')) return;
            api.apiCall('/api/app-news/', { method: 'POST', headers: APP_HDR, body: { action: 'delete', id: Number(id) } }).then(function (r) {
                if (active.screen !== 'news') return;
                if (r.status === 200 && r.data && r.data.ok) {
                    newsState.data = (newsState.data || []).filter(function (n) { return Number(n.id) !== Number(id); });
                    writeNewsCache(newsState.data);
                    if (newsState.editing && Number(newsState.editing.id) === Number(id)) newsState.editing = null;
                    paintNews();
                    api.toast('Новость удалена');
                    return;
                }
                if (r.status === 401) { sessionExpired(); return; }
                api.toast(errText(r, 'Не удалось удалить новость'));
            }).catch(function (e) { api.toast(netErr(e)); });
        }

        function refreshProfileLinks() {
            var el = $('profileModLink');
            if (!el) return;
            var role = api.currentRole();
            el.hidden = !(role === 'Модератор' || role === 'Владелец сайта');
        }

        /* === PART4 === */
        /* ================================================================
           КАРТОЧКА ИГРЫ: ОТЗЫВЫ, ОЦЕНКА, КОММЕНТАРИИ, РЕКОРДЫ (#detExtra)
           ================================================================ */
        var rv = { id: 0, token: 0, sort: 'new', data: null, at: 0, loading: false, err: '', lb: null, lbLoading: false, leader: false, replyTo: 0, commentDraft: '', replyDraft: '', msg: '', msgBad: false };

        function afterDetailRender(g) {
            try {
                if (!g || !g.id) return;
                var ex = $('detExtra');
                if (!ex) return;
                var id = Number(g.id);
                if (rv.id !== id) {
                    rv = {
                        id: id, token: (rv.token || 0) + 1, sort: 'new', data: null, at: 0,
                        loading: false, err: '', lb: null, lbLoading: false, leader: !!g.leaderboard_enabled,
                        replyTo: 0, commentDraft: '', replyDraft: '', msg: '', msgBad: false
                    };
                } else {
                    rv.leader = !!g.leaderboard_enabled;
                }
                ex.innerHTML = '<div class="rv" id="rvBox"></div>';
                paintReviews();
                if (!rv.data && !rv.loading) loadReviews();
                else if (rv.data && !rv.loading && Date.now() - rv.at > 20000) loadReviews();
                if (rv.leader && rv.lb === null && !rv.lbLoading) loadLb();
            } catch (e) {}
        }

        function findComment(cid, list) {
            list = list || (rv.data && rv.data.comments) || [];
            for (var i = 0; i < list.length; i++) {
                var c = list[i];
                if (!c) continue;
                if (Number(c.id) === Number(cid)) return c;
                if (c.replies && c.replies.length) {
                    var r = findComment(cid, c.replies);
                    if (r) return r;
                }
            }
            return null;
        }
        function removeLocalComment(cid, list) {
            list = list || (rv.data && rv.data.comments) || [];
            for (var i = 0; i < list.length; i++) {
                if (Number(list[i].id) === Number(cid)) { list.splice(i, 1); return true; }
                if (list[i].replies && removeLocalComment(cid, list[i].replies)) return true;
            }
            return false;
        }
        function starsStr(n) {
            var s = '';
            var full = Math.round(Number(n) || 0);
            for (var i = 1; i <= 5; i++) s += '<span class="rv-s' + (i <= full ? ' on' : '') + '">★</span>';
            return s;
        }

        function commentHtml(c, depth) {
            var d = rv.data || {};
            var maxLen = Number(d.max_comment_length || 1000);
            var cid = Number(c.id);
            var h = '<div class="rv-comment' + (depth ? ' rv-reply' : '') + '">'
                + '<div class="rv-c-top"><b class="rv-c-user">' + esc(c.username || '') + '</b>'
                + (c.is_author ? '<span class="rv-tag">автор игры</span>' : '')
                + (c.mine ? '<span class="rv-tag mine">вы</span>' : '')
                + '<span class="rv-c-date">' + esc(c.date || '') + '</span></div>'
                + '<div class="rv-c-text">' + esc(c.text || '') + '</div>'
                + '<div class="rv-c-actions">'
                + '<button type="button" class="rv-act' + (c.liked ? ' on' : '') + '" data-rv="like" data-cid="' + cid + '">♥ ' + Number(c.likes_count || 0) + '</button>';
            if (!depth) h += '<button type="button" class="rv-act" data-rv="reply" data-cid="' + cid + '">Ответить</button>';
            if (c.can_delete) h += '<button type="button" class="rv-act danger" data-rv="del" data-cid="' + cid + '">Удалить</button>';
            if (d.authenticated && !c.mine) {
                if (c.reported) h += '<span class="rv-act reported">Жалоба отправлена</span>';
                else h += '<button type="button" class="rv-act" data-rv="report" data-cid="' + cid + '">Пожаловаться</button>';
            }
            h += '</div>';
            if (!depth && rv.replyTo === cid) {
                h += '<div class="rv-replybox"><textarea id="rvReply" rows="2" maxlength="' + maxLen + '" placeholder="Ответ для ' + esc(c.username || '') + '…"></textarea>'
                    + '<div class="rv-compose-foot"><button type="button" class="btn ghost small" data-rv="cancel-reply">Отмена</button>'
                    + '<button type="button" class="btn primary small" data-rv="send">Ответить</button></div></div>';
            }
            if (c.replies && c.replies.length) {
                h += '<div class="rv-replies">' + c.replies.map(function (r) { return commentHtml(r, depth + 1); }).join('') + '</div>';
            }
            return h + '</div>';
        }

        function reviewsHtml() {
            var d = rv.data || {};
            var r = d.rating || { avg: 0, count: 0, distribution: {}, my: null };
            var cnt = Number(r.count) || 0, avg = Number(r.avg) || 0, my = r.my ? Number(r.my) : 0;
            var h = '';
            if (rv.err) h += '<div class="rv-err">' + esc(rv.err) + '</div>';

            h += '<div class="rv-head">'
                + '<div class="rv-summary"><div class="rv-avg">' + (cnt ? avg.toFixed(1) : '—') + '</div>'
                + '<div class="rv-sum-stars">' + starsStr(cnt ? avg : 0) + '</div>'
                + '<div class="rv-count">' + (cnt ? ('оценок: ' + cnt) : 'Пока нет оценок') + '</div></div>'
                + '<div class="rv-ratebox"><div class="rv-rate-title">'
                + (d.can_rate ? (my ? 'Ваша оценка: ' + my + ' из 5' : 'Оцените игру:') : (d.is_owner ? 'Свою игру оценивать нельзя' : 'Оценка игры'))
                + '</div><div class="rv-stars">';
            var filled = my || (cnt ? Math.round(avg) : 0);
            for (var v = 1; v <= 5; v++) {
                h += '<button type="button" class="rv-star' + (v <= filled ? ' on' : '') + (my && v <= my ? ' mine' : '') + '" data-rv="rate" data-v="' + v + '"'
                    + (d.can_rate ? '' : ' disabled') + ' aria-label="Оценка ' + v + ' из 5">★</button>';
            }
            h += '</div>';
            if (!d.authenticated) {
                h += '<div class="rv-hint">Чтобы оценивать и комментировать, <button type="button" class="mgs-link" data-mgs-open="profile">войдите в аккаунт</button>.</div>';
            }
            if (cnt) {
                h += '<div class="rv-dist">';
                var dist = r.distribution || {};
                for (var s = 5; s >= 1; s--) {
                    var n = Number(dist[String(s)] || 0);
                    var pct = cnt ? Math.round(n * 100 / cnt) : 0;
                    h += '<div class="rv-dist-row"><span>' + s + '★</span><div class="rv-bar"><i style="width:' + pct + '%"></i></div><span>' + n + '</span></div>';
                }
                h += '</div>';
            }
            h += '</div></div>';

            if (rv.leader) {
                h += '<div class="rv-lb"><div class="rv-lb-head"><h3>Таблица лидеров</h3></div>';
                if (rv.lbLoading && rv.lb === null) h += '<div class="rv-hint">Загружаю рекорды…</div>';
                else if (rv.lb && rv.lb.enabled === false) h += '<div class="rv-hint">Автор отключил таблицу рекордов.</div>';
                else if (rv.lb && rv.lb.err) h += '<div class="rv-err">' + esc(rv.lb.err) + '</div>';
                else if (rv.lb && rv.lb.rows && rv.lb.rows.length) {
                    h += '<div class="rv-lb-rows">' + rv.lb.rows.map(function (row, i) {
                        return '<div class="rv-lb-row' + (row.is_me ? ' me' : '') + '"><span class="rv-lb-rank">' + (i + 1) + '</span>'
                            + '<span class="rv-lb-name">' + esc(row.username || '') + '</span>'
                            + '<b class="rv-lb-score">' + esc(String(Number(row.score) || 0)) + '</b>'
                            + '<span class="rv-lb-date">' + esc(row.date || '') + '</span></div>';
                    }).join('') + '</div>';
                } else if (rv.lb) {
                    h += '<div class="rv-hint">Рекордов пока нет — станьте первым!</div>';
                }
                h += '</div>';
            }

            h += '<div class="rv-comments"><div class="rv-comments-head"><h3>Комментарии <span>' + Number(d.comments_count || 0) + '</span></h3>'
                + '<div class="rv-sorts">' + [['new', 'Новые'], ['old', 'Старые'], ['popular', 'Популярные']].map(function (s) {
                    return '<button type="button" class="rv-sort' + (rv.sort === s[0] ? ' on' : '') + '" data-rv="sort" data-sort="' + s[0] + '">' + s[1] + '</button>';
                }).join('') + '</div></div>';
            if (rv.msg) h += '<div class="rv-msg ' + (rv.msgBad ? 'bad' : 'ok') + '">' + esc(rv.msg) + '</div>';
            if (d.can_comment) {
                var maxLen = Number(d.max_comment_length || 1000);
                h += '<div class="rv-compose"><textarea id="rvComment" rows="3" maxlength="' + maxLen + '" placeholder="Написать комментарий…"></textarea>'
                    + '<div class="rv-compose-foot"><span class="rv-hint">До ' + maxLen + ' символов</span>'
                    + '<button type="button" class="btn primary small" data-rv="send">Отправить</button></div></div>';
            } else if (!d.authenticated) {
                h += '<div class="rv-login-hint"><button type="button" class="btn ghost small" data-mgs-open="profile">Войти, чтобы оставить комментарий</button></div>';
            } else if (!d.can_comment) {
                h += '<div class="rv-hint">Комментарии доступны только для опубликованных игр.</div>';
            }
            var comments = d.comments || [];
            if (!comments.length) {
                h += '<div class="rv-empty">Комментариев пока нет — будьте первым!</div>';
            } else {
                h += '<div class="rv-list">' + comments.map(function (c) { return commentHtml(c, 0); }).join('') + '</div>';
            }
            h += '</div>';
            return h;
        }

        function paintReviews() {
            var box = $('rvBox');
            if (!box) return;
            if (rv.loading && !rv.data) {
                box.innerHTML = '<div class="rv-loading"><span class="spin sm"></span><span>Загружаю отзывы…</span></div>';
                return;
            }
            if (!rv.data) {
                box.innerHTML = '<div class="rv-err">' + esc(rv.err || 'Отзывы пока недоступны') + '</div>'
                    + '<button type="button" class="btn ghost small" data-rv="retry">Повторить</button>';
                return;
            }
            box.innerHTML = reviewsHtml();
            var tc = $('rvComment'); if (tc) tc.value = rv.commentDraft || '';
            var tr = $('rvReply'); if (tr) tr.value = rv.replyDraft || '';
        }

        function loadReviews() {
            if (!rv.id) return;
            var id = rv.id, token = (rv.token || 0) + 1;
            rv.token = token;
            rv.loading = true; rv.err = '';
            if (!rv.data) paintReviews();
            api.apiCall('/api/game-reviews/' + id + '/?sort=' + encodeURIComponent(rv.sort)).then(function (r) {
                if (rv.id !== id || rv.token !== token) return;
                rv.loading = false;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    var prev = rv.data;
                    rv.data = r.data;
                    // если оценка/лайки уже обновлялись локально, свежий ответ сервера точнее
                    if (prev && prev.rating && rv.data.rating) rv.at = Date.now();
                    else rv.at = Date.now();
                    rv.err = '';
                } else {
                    rv.err = errText(r, 'Не удалось загрузить отзывы');
                }
                paintReviews();
            }).catch(function (e) {
                if (rv.id !== id || rv.token !== token) return;
                rv.loading = false;
                rv.err = netErr(e);
                paintReviews();
            });
        }

        function loadLb() {
            if (!rv.id) return;
            var id = rv.id;
            rv.lbLoading = true;
            paintReviews();
            api.apiCall('/api/usergame-leaderboard/' + id + '/', { csrf: false }).then(function (r) {
                if (rv.id !== id) return;
                rv.lbLoading = false;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    rv.lb = {
                        enabled: r.data.enabled !== false,
                        rows: Array.isArray(r.data.leaderboard) ? r.data.leaderboard : []
                    };
                } else {
                    rv.lb = { enabled: true, rows: [], err: errText(r, 'Не удалось загрузить рекорды') };
                }
                paintReviews();
            }).catch(function (e) {
                if (rv.id !== id) return;
                rv.lbLoading = false;
                rv.lb = { enabled: true, rows: [], err: netErr(e) };
                paintReviews();
            });
        }

        function rateGame(v) {
            if (!rv.id || !rv.data) return;
            if (!rv.data.can_rate) { api.toast(rv.data.authenticated ? 'Эту игру оценивать нельзя' : 'Войдите, чтобы оценить игру'); return; }
            var id = rv.id;
            api.apiCall('/api/game-reviews/' + id + '/rate/', { method: 'POST', body: { value: v } }).then(function (r) {
                if (rv.id !== id) return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    if (r.data.rating) rv.data.rating = r.data.rating;
                    rv.msg = 'Ваша оценка: ' + v + ' из 5'; rv.msgBad = false;
                    paintReviews();
                    api.toast('Оценка сохранена');
                    var g = api.findGame(id);
                    if (g && r.data.rating) { g.rating_avg = r.data.rating.avg; g.ratings_count = r.data.rating.count; }
                } else if (r.status === 401 || r.status === 403) {
                    rv.msg = errText(r, 'Не удалось поставить оценку'); rv.msgBad = true;
                    paintReviews();
                } else {
                    rv.msg = errText(r, 'Не удалось поставить оценку'); rv.msgBad = true;
                    paintReviews();
                }
            }).catch(function (e) { rv.msg = netErr(e); rv.msgBad = true; paintReviews(); });
        }

        function sendComment() {
            if (!rv.id || !rv.data) return;
            var reply = rv.replyTo;
            var ta = $(reply ? 'rvReply' : 'rvComment');
            var raw = ta ? String(ta.value || '') : '';
            if (reply) rv.replyDraft = raw; else rv.commentDraft = raw;
            var text = raw.trim();
            if (!text) { rv.msg = 'Напишите текст комментария.'; rv.msgBad = true; paintReviews(); return; }
            var id = rv.id;
            var body = { text: text };
            if (reply) body.parent = reply;
            api.apiCall('/api/game-reviews/' + id + '/comment/', { method: 'POST', body: body }).then(function (r) {
                if (rv.id !== id) return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    if (reply) { rv.replyTo = 0; rv.replyDraft = ''; } else { rv.commentDraft = ''; }
                    rv.msg = 'Комментарий добавлен'; rv.msgBad = false;
                    var g = api.findGame(id);
                    if (g && r.data.comments_count != null) g.comments_count = r.data.comments_count;
                    paintReviews();
                    loadReviews();
                } else {
                    rv.msg = errText(r, 'Не удалось отправить комментарий'); rv.msgBad = true;
                    paintReviews();
                }
            }).catch(function (e) { rv.msg = netErr(e); rv.msgBad = true; paintReviews(); });
        }

        function likeComment(cid) {
            if (!rv.id || !rv.data) return;
            if (!rv.data.authenticated) { api.toast('Войдите, чтобы ставить лайки'); return; }
            var id = rv.id;
            api.apiCall('/api/game-reviews/' + id + '/comment/' + Number(cid) + '/like/', { method: 'POST', body: {} }).then(function (r) {
                if (rv.id !== id) return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    var c = findComment(cid);
                    if (c) { c.liked = !!r.data.liked; c.likes_count = Number(r.data.likes_count || 0); }
                    paintReviews();
                } else { api.toast(errText(r, 'Не удалось поставить лайк')); }
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function deleteComment(cid) {
            if (!rv.id) return;
            if (!window.confirm('Удалить комментарий?')) return;
            var id = rv.id;
            api.apiCall('/api/game-reviews/' + id + '/comment/' + Number(cid) + '/delete/', { method: 'POST', body: {} }).then(function (r) {
                if (rv.id !== id) return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    removeLocalComment(cid);
                    if (rv.data && r.data.comments_count != null) rv.data.comments_count = r.data.comments_count;
                    rv.msg = 'Комментарий удалён'; rv.msgBad = false;
                    paintReviews();
                    api.toast('Комментарий удалён');
                    loadReviews();
                } else { api.toast(errText(r, 'Не удалось удалить комментарий')); }
            }).catch(function (e) { api.toast(netErr(e)); });
        }
        function reportComment(cid) {
            if (!rv.id || !rv.data) return;
            if (!rv.data.authenticated) { api.toast('Войдите, чтобы пожаловаться'); return; }
            var reason = window.prompt('Причина жалобы (необязательно):', '');
            if (reason === null) return;
            var id = rv.id;
            api.apiCall('/api/game-reviews/' + id + '/comment/' + Number(cid) + '/report/', { method: 'POST', body: { reason: String(reason || '').trim() } }).then(function (r) {
                if (rv.id !== id) return;
                if (r.status === 200 && r.data && r.data.status === 'success') {
                    var c = findComment(cid);
                    if (c) c.reported = true;
                    rv.msg = r.data.message || 'Жалоба отправлена модератору'; rv.msgBad = false;
                    paintReviews();
                    api.toast('Жалоба отправлена');
                } else { api.toast(errText(r, 'Не удалось отправить жалобу')); }
            }).catch(function (e) { api.toast(netErr(e)); });
        }

        function onReviewClick(el) {
            var act = el.getAttribute('data-rv');
            if (!rv.id) return;
            if (act === 'retry') { rv.data = null; loadReviews(); return; }
            if (act === 'sort') {
                var s = el.getAttribute('data-sort') || 'new';
                if (s === rv.sort) return;
                rv.sort = s; rv.replyTo = 0; rv.msg = '';
                loadReviews();
                paintReviews();
                return;
            }
            if (act === 'rate') { rateGame(Number(el.getAttribute('data-v')) || 0); return; }
            if (act === 'like') { likeComment(Number(el.getAttribute('data-cid')) || 0); return; }
            if (act === 'reply') {
                rv.replyTo = Number(el.getAttribute('data-cid')) || 0;
                rv.replyDraft = ''; rv.msg = '';
                paintReviews();
                var ta = $('rvReply'); if (ta) { try { ta.focus(); } catch (e) {} }
                return;
            }
            if (act === 'cancel-reply') { rv.replyTo = 0; rv.replyDraft = ''; paintReviews(); return; }
            if (act === 'del') { deleteComment(Number(el.getAttribute('data-cid')) || 0); return; }
            if (act === 'report') { reportComment(Number(el.getAttribute('data-cid')) || 0); return; }
            if (act === 'send') { sendComment(); return; }
        }

        /* === PART5 === */
        /* ================================================================
           ОБРАБОТЧИКИ СОБЫТИЙ ОВЕРЛЕЯ
           ================================================================ */
        function closestAttr(el, attr) {
            while (el && el !== document) {
                if (el.getAttribute && el.getAttribute(attr) != null) return el;
                el = el.parentNode;
            }
            return null;
        }

        function onOverlayClick(e) {
            var t = e.target;
            var nav = closestAttr(t, 'data-mgs-nav');
            if (nav) {
                var n = nav.getAttribute('data-mgs-nav');
                if (n === 'back') onBack();
                else if (n === 'close') closeOverlay();
                return;
            }
            var openEl = closestAttr(t, 'data-mgs-open');
            if (openEl) {
                if (e.preventDefault) e.preventDefault();
                var sc = openEl.getAttribute('data-mgs-open');
                if (sc) open(sc, { id: Number(openEl.getAttribute('data-id')) || 0 });
                return;
            }
            var rvEl = closestAttr(t, 'data-rv');
            if (rvEl) { onReviewClick(rvEl); return; }
            var el = closestAttr(t, 'data-mg-act');
            if (!el) return;
            var act = el.getAttribute('data-mg-act');
            var id = Number(el.getAttribute('data-id')) || 0;
            switch (act) {
                case 'auth-tab':
                    renderAuth(el.getAttribute('data-tab') === 'register' ? 'register' : 'login', '');
                    return;
                case 'logout': doLogout(); return;
                case 'profile-retry': loadProfile(); return;
                case 'mygames-retry': loadMyGames(); return;
                case 'mg-test': mgTest(id); return;
                case 'mg-submit': mgSubmit(id); return;
                case 'mg-edit':
                    var gg = findMyGame(id);
                    if (gg) open('edit-game', { game: gg, id: id });
                    return;
                case 'mg-del': mgDelete(id); return;
                case 'kind':
                    if (!fg) return;
                    fg.kind = el.getAttribute('data-kind') || 'simple';
                    syncKindBlocks();
                    if (fg.kind === 'multi') {
                        var mf = $('mgFiles');
                        if (mf && !mf.children.length) fillFileRows();
                    }
                    return;
                case 'file-add': if (fg && fg.kind === 'multi') addFileRow(); return;
                case 'file-del':
                    var row = el.parentNode;
                    while (row && row !== bodyEl && !(row.classList && row.classList.contains('mgs-file-row'))) row = row.parentNode;
                    if (row && row.parentNode && row !== bodyEl) row.parentNode.removeChild(row);
                    return;
                case 'cover-del':
                    if (!fg) return;
                    fg.cover = '';
                    var ci = $('mgCover'); if (ci) ci.value = '';
                    paintCoverPrev();
                    return;
                case 'shot-del':
                    if (!fg) return;
                    var si = Number(el.getAttribute('data-i'));
                    if (si >= 0) fg.shots.splice(si, 1);
                    paintShotsPrev();
                    return;
                case 'mod-retry':
                case 'mod-refresh': loadModeration(); return;
                case 'mod-approve': modApprove(id); return;
                case 'mod-reject': modReject(id); return;
                case 'rep-del': modResolveReport(id, 'delete'); return;
                case 'rep-dismiss': modResolveReport(id, 'dismiss'); return;
                case 'mod-user': modToggleUser(Number(el.getAttribute('data-uid')) || 0); return;
                case 'news-add':
                    newsState.editing = { id: 0, title: '', text: '' };
                    paintNews();
                    var nt = $('mgNewsTitle'); if (nt) { try { nt.focus(); } catch (x) {} }
                    return;
                case 'news-edit':
                    var src = null;
                    (newsState.data || []).forEach(function (x) { if (Number(x.id) === id) src = x; });
                    if (src) { newsState.editing = { id: Number(src.id), title: src.title || '', text: src.text || '' }; paintNews(); }
                    return;
                case 'news-cancel': newsState.editing = null; paintNews(); return;
                case 'news-del': newsDelete(id); return;
                case 'news-retry':
                    newsState.editing = null;
                    renderNewsScreen();
                    return;
            }
        }

        function onOverlaySubmit(e) {
            var f = e.target;
            if (!f || !f.id) return;
            var id = f.id;
            if (id === 'mgLoginForm' || id === 'mgRegForm' || id === 'mgProfileForm' || id === 'mgPassForm' ||
                id === 'mgDelForm' || id === 'mgGameForm' || id === 'mgNewsForm') {
                e.preventDefault();
                if (id === 'mgLoginForm') doLogin();
                else if (id === 'mgRegForm') doRegister();
                else if (id === 'mgProfileForm') saveProfile();
                else if (id === 'mgPassForm') savePassword();
                else if (id === 'mgDelForm') deleteAccount();
                else if (id === 'mgGameForm') submitGameForm();
                else if (id === 'mgNewsForm') submitNewsForm();
            }
        }

        function onOverlayChange(e) {
            var t = e.target;
            if (!t || !t.id) return;
            var id = t.id;
            if (id === 'mgCodeFile') { readCodeFile(t.files && t.files[0]); }
            else if (id === 'mgCover') { if (t.files && t.files[0]) readCoverFile(t.files[0]); }
            else if (id === 'mgShots') { readShotsFiles(t.files); t.value = ''; }
            else if (id === 'mgColorAuto') {
                var col = $('mgColor'); if (col) col.disabled = !!t.checked;
            }
            else if (id === 'mgZip') {
                if (!fg) return;
                fg.zipFile = (t.files && t.files[0]) || null;
                setText('mgZipInfo', fg.zipFile
                    ? ('Выбран файл: ' + fg.zipFile.name + ' (' + (fg.zipFile.size / 1024 / 1024).toFixed(2) + ' МБ)')
                    : 'Внутри обязателен index.html. Лимит — 25 МБ после распаковки.');
            }
            else if (id === 'mgGodotFiles') {
                if (!fg) return;
                fg.godotFiles = Array.prototype.slice.call(t.files || []);
                var info = 'Выбрано файлов: ' + fg.godotFiles.length;
                if (fg.godotFiles.length) {
                    var total = 0;
                    for (var i = 0; i < fg.godotFiles.length; i++) total += Number(fg.godotFiles[i].size) || 0;
                    info += ' (' + (total / 1024 / 1024).toFixed(2) + ' МБ): '
                        + fg.godotFiles.slice(0, 8).map(function (x) { return x.name; }).join(', ')
                        + (fg.godotFiles.length > 8 ? '…' : '');
                }
                setText('mgGodotInfo', info);
            }
        }

        function onOverlayInput(e) {
            var t = e.target;
            if (!t || !t.id) return;
            if (t.id === 'mgName') {
                if (fg && !fg.cover) paintCoverPrev();
            } else if (t.id === 'rvComment') {
                rv.commentDraft = String(t.value || '');
            } else if (t.id === 'rvReply') {
                rv.replyDraft = String(t.value || '');
            }
        }

        /* ---------- ССЫЛКИ [data-mgs-open] ВНЕ ОВЕРЛЕЯ ---------- */
        document.addEventListener('click', function (e) {
            var el = closestAttr(e.target, 'data-mgs-open');
            if (!el) return;
            if (ov && ov.contains(el)) return;
            if (e.preventDefault) e.preventDefault();
            var sc = el.getAttribute('data-mgs-open');
            if (sc) open(sc, { id: Number(el.getAttribute('data-id')) || 0 });
        });

        /* ---------- ОТЗЫВЫ В ШТОРКЕ ИГРЫ (#detExtra) ВНЕ ОВЕРЛЕЯ ---------- */
        document.addEventListener('click', function (e) {
            var rvEl = closestAttr(e.target, 'data-rv');
            if (!rvEl) return;
            if (ov && ov.contains(rvEl)) return;
            if (e.preventDefault) e.preventDefault();
            onReviewClick(rvEl);
        });
        document.addEventListener('input', function (e) {
            var t = e.target;
            if (!t || !t.id) return;
            if (ov && ov.contains(t)) return;
            if (t.id === 'rvComment') rv.commentDraft = String(t.value || '');
            else if (t.id === 'rvReply') rv.replyDraft = String(t.value || '');
        });

        /* ---------- ХУКИ ДЛЯ app.js ---------- */
        function onPlayerMessage(d, win) {
            // Сообщения плеера перенаправляем активному модулю (комнаты / LAN).
            var m = active.mod;
            if (m && m.onPlayerMessage) { try { if (m.onPlayerMessage(d, win) === true) return true; } catch (e) {} }
            return false;
        }
        function onPlayerClosed() {
            var m = active.mod;
            if (m && m.onPlayerClosed) { try { m.onPlayerClosed(); } catch (e) {} }
        }
        function onResume() {
            if (ov && ov.classList.contains('open') && active.mod && active.mod.onResume) {
                try { active.mod.onResume(); } catch (e) {}
            }
        }
        function onAccountUpdated() {
            try { refreshProfileLinks(); } catch (e) {}
            if (ov && ov.classList.contains('open') && active.screen === 'profile' && active.tab === 'profile-form') {
                // профиль сам перечитается при следующем открытии
            }
        }
        function onLoggedOut() {
            try { refreshProfileLinks(); } catch (e) {}
            if (ov && ov.classList.contains('open') && active.screen === 'profile') show('profile', { msg: 'Вы вышли из аккаунта.' });
        }

        return {
            open: open,
            close: closeOverlay,
            onBack: onBack,
            onPlayerMessage: onPlayerMessage,
            onPlayerClosed: onPlayerClosed,
            onResume: onResume,
            onAccountUpdated: onAccountUpdated,
            onLoggedOut: onLoggedOut,
            renderHomeNews: renderHomeNews,
            afterDetailRender: afterDetailRender,
            refreshProfileLinks: refreshProfileLinks
        };
    };
})();

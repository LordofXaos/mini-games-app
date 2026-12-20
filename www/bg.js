/* Mini Игры — живой фон в стиле сайта: авто-Pac-Man по лабиринту.
   Порт canvas-фона из base.html сайта. Работает за всеми экранами приложения,
   ставится на паузу, когда вкладка скрыта или открыт плеер, и уважает
   prefers-reduced-motion (тогда рисуется один статичный кадр). */
(function () {
    'use strict';

    var canvas = document.getElementById('interactive-bg');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var width = window.innerWidth || 360;
    var height = window.innerHeight || 640;

    var CELL = 26;
    var COLS, ROWS, maze, dots, cherries;

    var reduced = false;
    try { reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduced = false; }

    function isWallAt(x, y) {
        if (y < 0 || y >= ROWS) return true;
        var row = maze[y];
        if (x < 0 || x >= row.length) return true;
        return row[x] === '#';
    }
    function isFloorAt(x, y) { return !isWallAt(x, y); }
    function wrapX(x) { if (x < 0) return COLS - 1; if (x >= COLS) return 0; return x; }

    function generateMaze() {
        COLS = Math.max(15, Math.floor(width / CELL));
        ROWS = Math.max(11, Math.floor(height / CELL));
        if (COLS % 2 === 0) COLS--;
        if (ROWS % 2 === 0) ROWS--;

        var grid = [];
        for (var y = 0; y < ROWS; y++) {
            var row = [];
            for (var x = 0; x < COLS; x++) row.push('#');
            grid.push(row);
        }

        function carve(cx, cy) {
            grid[cy][cx] = '.';
            var dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
            for (var i = dirs.length - 1; i > 0; i--) {
                var j = Math.floor(Math.random() * (i + 1));
                var tmp = dirs[i]; dirs[i] = dirs[j]; dirs[j] = tmp;
            }
            for (var k = 0; k < dirs.length; k++) {
                var dx = dirs[k][0], dy = dirs[k][1];
                var nx = cx + dx, ny = cy + dy;
                if (nx > 0 && nx < COLS - 1 && ny > 0 && ny < ROWS - 1 && grid[ny][nx] === '#') {
                    grid[cy + dy / 2][cx + dx / 2] = '.';
                    carve(nx, ny);
                }
            }
        }
        carve(1, 1);

        // немного петель, чтобы были обходные пути
        for (var py = 1; py < ROWS - 1; py++) {
            for (var px = 1; px < COLS - 1; px++) {
                if (grid[py][px] === '#' && Math.random() < 0.06) {
                    if (px % 2 === 0 && grid[py][px - 1] === '.' && grid[py][px + 1] === '.') grid[py][px] = '.';
                    else if (py % 2 === 0 && grid[py - 1][px] === '.' && grid[py + 1][px] === '.') grid[py][px] = '.';
                }
            }
        }

        maze = grid.map(function (r) { return r.join(''); });

        dots = [];
        for (var dy2 = 1; dy2 < ROWS - 1; dy2++) {
            for (var dx2 = 1; dx2 < COLS - 1; dx2++) {
                if (maze[dy2][dx2] === '.') dots.push({ x: dx2, y: dy2, eaten: false });
            }
        }
        cherries = [];
        for (var c = 0; c < 3; c++) {
            var spot = dots[Math.floor(Math.random() * dots.length)];
            if (spot) cherries.push({ x: spot.x, y: spot.y, eaten: false });
        }
    }

    function makeMover(gx, gy) {
        return { gx: gx, gy: gy, dir: { x: 0, y: 0 }, progress: 0 };
    }

    var pac, ghosts, scaredTimer;
    var ghostColors = ['#ff4d6d', '#ffb703', '#7b61ff', '#2ee6c5'];

    function resetActors() {
        var startY = ROWS - 2 > 0 ? ROWS - 2 : 1;
        pac = Object.assign(makeMover(1, startY), { mouth: 0, mouthDir: 1 });
        var midX = Math.floor(COLS / 2), midY = Math.floor(ROWS / 2);
        ghosts = ghostColors.map(function (color, i) {
            return Object.assign(makeMover(wrapX(midX + i - 1), midY), { color: color, scared: false });
        });
        scaredTimer = 0;
        modeIdx = 0; modeTime = 0;
    }

    function bfsNextStep(fromX, fromY, toX, toY) {
        if (fromX === toX && fromY === toY) return null;
        var visited = {};
        visited[fromX + ',' + fromY] = true;
        var queue = [{ x: fromX, y: fromY, first: null }];
        var head = 0;
        while (head < queue.length) {
            var cur = queue[head++];
            var neighbors = [
                { x: wrapX(cur.x + 1), y: cur.y, d: { x: 1, y: 0 } },
                { x: wrapX(cur.x - 1), y: cur.y, d: { x: -1, y: 0 } },
                { x: cur.x, y: cur.y + 1, d: { x: 0, y: 1 } },
                { x: cur.x, y: cur.y - 1, d: { x: 0, y: -1 } }
            ];
            for (var i = 0; i < neighbors.length; i++) {
                var n = neighbors[i];
                if (isWallAt(n.x, n.y)) continue;
                var key = n.x + ',' + n.y;
                if (visited[key]) continue;
                visited[key] = true;
                var first = cur.first || n.d;
                if (n.x === toX && n.y === toY) return first;
                queue.push({ x: n.x, y: n.y, first: first });
            }
            if (queue.length > 1400) break;
        }
        return null;
    }

    function nearestDotOrCherry() {
        var targets = dots.filter(function (d) { return !d.eaten; })
            .concat(cherries.filter(function (c) { return !c.eaten; }));
        if (targets.length === 0) return null;
        var best = null, bestDist = Infinity;
        for (var i = 0; i < targets.length; i++) {
            var t = targets[i];
            var d = Math.abs(t.x - pac.gx) + Math.abs(t.y - pac.gy);
            if (d < bestDist) { bestDist = d; best = t; }
        }
        return best;
    }

    function pickPacDir() {
        // Убегаем, если рядом опасный (не напуганный) призрак
        var threat = null;
        for (var i = 0; i < ghosts.length; i++) {
            var g = ghosts[i];
            if (!g.scared && Math.abs(g.gx - pac.gx) + Math.abs(g.gy - pac.gy) <= 5) { threat = g; break; }
        }
        if (threat) {
            var options = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].filter(function (d) {
                return isFloorAt(wrapX(pac.gx + d.x), pac.gy + d.y);
            });
            if (options.length) {
                options.sort(function (a, b) {
                    return (Math.abs(pac.gx + b.x - threat.gx) + Math.abs(pac.gy + b.y - threat.gy)) -
                        (Math.abs(pac.gx + a.x - threat.gx) + Math.abs(pac.gy + a.y - threat.gy));
                });
                return options[0];
            }
        }
        // Гоняемся за напуганным призраком, если он рядом — бонусные очки
        var prey = null;
        for (var j = 0; j < ghosts.length; j++) if (ghosts[j].scared) { prey = ghosts[j]; break; }
        if (prey) {
            var step = bfsNextStep(pac.gx, pac.gy, prey.gx, prey.gy);
            if (step) return step;
        }
        // Иначе — к ближайшей точке/вишне
        var target = nearestDotOrCherry();
        if (target) {
            var step2 = bfsNextStep(pac.gx, pac.gy, target.x, target.y);
            if (step2) return step2;
        }
        var free = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].filter(function (d) {
            return isFloorAt(wrapX(pac.gx + d.x), pac.gy + d.y);
        });
        return free[Math.floor(Math.random() * free.length)] || { x: 0, y: 0 };
    }

    function pickGhostDir(g) {
        var options = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].filter(function (d) {
            return isFloorAt(wrapX(g.gx + d.x), g.gy + d.y);
        });
        if (options.length === 0) return { x: -g.dir.x, y: -g.dir.y };
        if (g.scared) {
            var notReverse = options.filter(function (d) { return !(d.x === -g.dir.x && d.y === -g.dir.y); });
            var pool = notReverse.length ? notReverse : options;
            return pool[Math.floor(Math.random() * pool.length)];
        }
        if (g.flip) {
            g.flip = false;
            var back = { x: -g.dir.x, y: -g.dir.y };
            if ((back.x || back.y) && isFloorAt(wrapX(g.gx + back.x), g.gy + back.y)) return back;
        }
        var t = ghostTarget(g);
        var step = bfsNextStep(g.gx, g.gy, t.x, t.y);
        if (step && isFloorAt(wrapX(g.gx + step.x), g.gy + step.y)) return step;
        var nr = options.filter(function (d) { return !(d.x === -g.dir.x && d.y === -g.dir.y); });
        var pool2 = nr.length ? nr : options;
        return pool2[Math.floor(Math.random() * pool2.length)];
    }

    // Характеры призраков, как в оригинале: Блинки — прямо к Пакмену, Пинки — на 4 клетки впереди,
    // Инки — отражение от Блинки, Клайд — гонится издалека и убегает в угол вблизи; режимы засада/погоня.
    var MODE_SCHEDULE = [7, 20, 7, 20, 5, 20, 5, Infinity];
    var modeIdx = 0, modeTime = 0;
    function nearestFloor(x, y) {
        x = Math.max(0, Math.min(COLS - 1, x)); y = Math.max(0, Math.min(ROWS - 1, y));
        if (isFloorAt(x, y)) return { x: x, y: y };
        var best = null, bd = 1e9;
        for (var yy = 0; yy < ROWS; yy++) for (var xx = 0; xx < COLS; xx++) {
            if (!isFloorAt(xx, yy)) continue;
            var d = (xx - x) * (xx - x) + (yy - y) * (yy - y);
            if (d < bd) { bd = d; best = { x: xx, y: yy }; }
        }
        return best || { x: pac.gx, y: pac.gy };
    }
    function ghostTarget(g) {
        var i = Math.max(0, ghosts.indexOf(g));
        var corners = [{ x: COLS - 2, y: 0 }, { x: 1, y: 0 }, { x: COLS - 2, y: ROWS - 1 }, { x: 1, y: ROWS - 1 }];
        if (modeIdx % 2 === 0) return nearestFloor(corners[i].x, corners[i].y);
        var f = (pac.dir.x || pac.dir.y) ? pac.dir : { x: -1, y: 0 };
        var tx = pac.gx, ty = pac.gy;
        if (i === 1) { tx += f.x * 4; ty += f.y * 4; if (f.y === -1) tx -= 4; }
        else if (i === 2) {
            var ax = pac.gx + f.x * 2, ay = pac.gy + f.y * 2; if (f.y === -1) ax -= 2;
            tx = ax + (ax - ghosts[0].gx); ty = ay + (ay - ghosts[0].gy);
        } else if (i === 3 && Math.hypot(g.gx - pac.gx, g.gy - pac.gy) < 8) {
            return nearestFloor(corners[3].x, corners[3].y);
        }
        return nearestFloor(tx, ty);
    }

    function advanceMover(m, speed, dt, onArrive) {
        if (m.dir.x === 0 && m.dir.y === 0) return;
        m.progress += speed * dt;
        while (m.progress >= 1) {
            m.progress -= 1;
            m.gx = wrapX(m.gx + m.dir.x);
            m.gy = m.gy + m.dir.y;
            if (onArrive) onArrive(m);
        }
    }

    function onPacArrive() {
        dots.forEach(function (d) { if (!d.eaten && d.x === pac.gx && d.y === pac.gy) d.eaten = true; });
        cherries.forEach(function (c) {
            if (!c.eaten && c.x === pac.gx && c.y === pac.gy) {
                c.eaten = true;
                scaredTimer = 260;
                ghosts.forEach(function (g) { g.scared = true; });
            }
        });
        if (dots.every(function (d) { return d.eaten; })) {
            // всё собрано — новый раунд с новым лабиринтом
            generateMaze();
            resetActors();
        }
    }

    function checkCollisions() {
        ghosts.forEach(function (g) {
            if (g.gx === pac.gx && g.gy === pac.gy) {
                if (g.scared) {
                    var midX = Math.floor(COLS / 2), midY = Math.floor(ROWS / 2);
                    g.gx = midX; g.gy = midY; g.progress = 0; g.dir = { x: 0, y: 0 }; g.scared = false;
                } else {
                    // "поймали" — мягкий рестарт раунда, без гейм-овера (это фон, не игра для пользователя)
                    resetActors();
                }
            }
        });
    }

    var lastTime = null;
    var PAC_SPEED = 4.4;
    var GHOST_SPEED = 3.9;

    function updateScene(now) {
        if (lastTime === null) lastTime = now;
        var dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        modeTime += dt;
        if (modeTime >= MODE_SCHEDULE[modeIdx]) {
            modeTime = 0; modeIdx++;
            ghosts.forEach(function (g) { g.flip = true; });
        }

        if (scaredTimer > 0) {
            scaredTimer--;
            if (scaredTimer === 0) ghosts.forEach(function (g) { g.scared = false; });
        }

        if (pac.dir.x === 0 && pac.dir.y === 0) pac.dir = pickPacDir();
        advanceMover(pac, PAC_SPEED, dt, function () { onPacArrive(); pac.dir = pickPacDir(); });

        ghosts.forEach(function (g) {
            if (g.dir.x === 0 && g.dir.y === 0) g.dir = pickGhostDir(g);
            advanceMover(g, GHOST_SPEED * (g.scared ? 0.6 : 1), dt, function () { g.dir = pickGhostDir(g); });
        });

        checkCollisions();

        pac.mouth += 0.18 * pac.mouthDir;
        if (pac.mouth > 0.9 || pac.mouth < 0.05) pac.mouthDir *= -1;
    }

    function interpPos(m) {
        return {
            x: (m.gx + m.dir.x * m.progress) * CELL + CELL / 2,
            y: (m.gy + m.dir.y * m.progress) * CELL + CELL / 2
        };
    }

    function drawScene() {
        var grad = ctx.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, Math.max(width, height));
        grad.addColorStop(0, '#17142a');
        grad.addColorStop(1, '#0d0c14');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        // Стены — цельные линии коридоров (обводка только со стороны открытого прохода)
        ctx.strokeStyle = 'rgba(123, 97, 255, 0.5)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (var y = 0; y < ROWS; y++) {
            for (var x = 0; x < maze[y].length; x++) {
                if (maze[y][x] !== '#') continue;
                var px = x * CELL, py = y * CELL;
                if (isFloorAt(x, y - 1)) { ctx.moveTo(px, py); ctx.lineTo(px + CELL, py); }
                if (isFloorAt(x, y + 1)) { ctx.moveTo(px, py + CELL); ctx.lineTo(px + CELL, py + CELL); }
                if (isFloorAt(x - 1, y)) { ctx.moveTo(px, py); ctx.lineTo(px, py + CELL); }
                if (isFloorAt(x + 1, y)) { ctx.moveTo(px + CELL, py); ctx.lineTo(px + CELL, py + CELL); }
            }
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(244, 241, 234, 0.3)';
        dots.forEach(function (d) {
            if (!d.eaten) {
                ctx.beginPath();
                ctx.arc(d.x * CELL + CELL / 2, d.y * CELL + CELL / 2, 2.2, 0, 7);
                ctx.fill();
            }
        });

        cherries.forEach(function (c) {
            if (c.eaten) return;
            var cx = c.x * CELL + CELL / 2, cy = c.y * CELL + CELL / 2;
            ctx.fillStyle = 'rgba(255, 60, 90, 0.7)';
            ctx.beginPath();
            ctx.arc(cx - 3, cy + 3, 4.5, 0, 7);
            ctx.arc(cx + 3, cy + 3, 4.5, 0, 7);
            ctx.fill();
            ctx.strokeStyle = 'rgba(120, 200, 90, 0.6)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(cx - 3, cy + 1); ctx.lineTo(cx, cy - 7);
            ctx.moveTo(cx + 3, cy + 1); ctx.lineTo(cx, cy - 7);
            ctx.stroke();
        });

        ghosts.forEach(function (g) {
            var pos = interpPos(g);
            var cx = pos.x, cy = pos.y;
            var r = CELL / 2 - 4;
            ctx.globalAlpha = 0.75;
            ctx.fillStyle = g.scared
                ? (scaredTimer < 70 && scaredTimer % 16 < 8 ? 'rgba(255,255,255,0.8)' : 'rgba(123,97,255,0.9)')
                : g.color;
            ctx.beginPath();
            ctx.arc(cx, cy - 2, r, Math.PI, 0);
            ctx.lineTo(cx + r, cy + r);
            for (var i = 0; i < 3; i++) {
                var stepX = cx + r - (2 * r / 3) * (i + 0.5);
                ctx.lineTo(stepX, cy + r - (i % 2 === 0 ? 4 : 0));
            }
            ctx.lineTo(cx - r, cy + r);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 1;
        });

        var ppos = interpPos(pac);
        var pcx = ppos.x, pcy = ppos.y;
        var angle = 0;
        if (pac.dir.x === 1) angle = 0;
        else if (pac.dir.x === -1) angle = Math.PI;
        else if (pac.dir.y === 1) angle = Math.PI / 2;
        else if (pac.dir.y === -1) angle = -Math.PI / 2;
        ctx.save();
        ctx.translate(pcx, pcy);
        ctx.rotate(angle);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#c6ff3d';
        ctx.beginPath();
        ctx.arc(0, 0, CELL / 2 - 3, pac.mouth * Math.PI * 0.5, (2 - pac.mouth * 0.5) * Math.PI);
        ctx.lineTo(0, 0);
        ctx.fill();
        ctx.restore();
    }

    /* ----- Пауза / возобновление ----- */
    var rafId = null;
    var paused = false;

    function frame(now) {
        rafId = null;
        if (paused || document.hidden || reduced) return;
        updateScene(now);
        drawScene();
        rafId = requestAnimationFrame(frame);
    }

    function start() {
        if (reduced || paused || document.hidden) return;
        if (rafId == null) {
            lastTime = null;
            rafId = requestAnimationFrame(frame);
        }
    }

    function stop() {
        if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
        lastTime = null;
    }

    function setPaused(v) {
        paused = !!v;
        if (paused) stop(); else start();
    }

    function resizeCanvas() {
        width = window.innerWidth || 360;
        height = window.innerHeight || 640;
        canvas.width = width;
        canvas.height = height;
        generateMaze();
        resetActors();
        lastTime = null;
        if (reduced) {
            pac.dir = { x: 1, y: 0 };
            pac.mouth = 0.55;
            drawScene();
        }
    }

    var resizeTimer = null;
    window.addEventListener('resize', function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
            resizeCanvas();
            if (!reduced && !paused && !document.hidden) start();
        }, 250);
    });

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) stop(); else start();
    });

    resizeCanvas();
    start();

    window.MGPacmanBg = {
        setPaused: setPaused,
        isPaused: function () { return paused; },
        refresh: function () { if (reduced) drawScene(); }
    };
})();

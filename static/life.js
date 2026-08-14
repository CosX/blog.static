/*
 * Life-like cellular automata, rendered on a fixed canvas behind the page.
 *
 * Each activation picks a random rule and seeding pattern, in the spirit of the
 * 3D cellular-automata demo's randomiser.
 *
 * This file is the engine only, and is fetched on demand by life-loader.js the
 * first time the effect is switched on -- most visits never toggle it, so it
 * stays off the critical path. It owns no button wiring; it publishes
 * window.__life and the loader drives it.
 */
(function () {
	var CELL = 10; // px per cell at CSS scale
	// Glyph per live cell, indexed by how many live neighbours it had. Denser
	// neighbourhoods get heavier characters, so clumps read as solid blocks and
	// stragglers as faint dots.
	var RAMP = ['.', '.', ':', '+', '*', 'o', 'O', '#', '@'];
	var FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
	var STEP_MS = 160; // generation interval
	var FADE_TAU = 150; // ms for a cell to ease most of the way in or out
	var MIN_VISIBLE = 0.004; // skip drawing cells fainter than this
	var STALL_GENS = 12; // quiet generations tolerated before resowing
	var BRUSH_R = 3; // cell radius seeded under the pointer
	var BRUSH_FILL = 0.45; // fill probability inside the brush
	var BRUSH_MS = 40; // min gap between paints, so one sweep is a trail not a wall

	// Rules are B/S notation over the 8-cell Moore neighbourhood, compiled to
	// bitmasks: bit N set means "this neighbour count applies".
	// `seeding` is the preferred sowing pattern; "any" picks one at random.
	//
	// Every entry here was simulated headlessly at a typical viewport size and
	// kept only if it holds a low steady-state density without dying out or
	// washing the screen, and without the high churn that reads as flicker.
	// Rejected on those grounds: Maze, Mazectric, Assimilation, Vote, Majority,
	// Bugs and Coagulations (47-91% coverage), Seeds and Replicator (flicker),
	// Long Life (swings between 2% and 35% on small density changes), and Coral
	// and Diamoeba, which clump nicely but settle to ~1% churn and look frozen,
	// and Holstein, stuck near 2% coverage at every density and grid size.
	var PRESETS = [
		{ name: 'Conway', rule: 'B3/S23', density: 0.16, seeding: 'any' },
		{ name: 'HighLife', rule: 'B36/S23', density: 0.16, seeding: 'any' },
		{ name: 'DryLife', rule: 'B37/S23', density: 0.16, seeding: 'any' },
		{ name: 'Pseudo Life', rule: 'B357/S238', density: 0.14, seeding: 'any' },
		{ name: '2x2', rule: 'B36/S125', density: 0.14, seeding: 'any' },
		{ name: 'Morley', rule: 'B368/S245', density: 0.14, seeding: 'clusters' },
		{ name: 'Amoeba', rule: 'B357/S1358', density: 0.12, seeding: 'clusters' },
		{ name: 'Bacteria', rule: 'B34/S456', density: 0.16, seeding: 'clusters' },
		{ name: 'Walled Cities', rule: 'B45678/S2345', density: 0.3, seeding: 'clusters' },
		{ name: 'Day & Night', rule: 'B3678/S34678', density: 0.3, seeding: 'field' }
	];

	// Weighted: clusters comes up half the time because the clumped look is the
	// point, with the other patterns for variety.
	var SEEDINGS = ['clusters', 'clusters', 'centre', 'field'];

	var root = document.documentElement;
	var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

	var canvas = null;
	var ctx = null;
	var label = null;
	var cols = 0;
	var rows = 0;
	var cur = null;
	var next = null;
	var dens = null; // live-neighbour count per cell, drives the glyph ramp
	var level = null; // eased 0..1 opacity per cell, decoupled from the grid
	var glyphs = null; // pre-rendered ramp characters
	var glyphKey = ''; // colour + dpr the sprites were built for
	var birth = 0;
	var survive = 0;
	var preset = PRESETS[0];
	var seeding = 'field';
	var frame = 0;
	var lastStep = 0;
	var lastFrame = 0;
	var stalled = 0;
	var population = 0;
	var running = false;
	var lastPaint = 0;

	// "B36/S23" -> two bitmasks. Unknown characters are ignored rather than
	// thrown on: the table is a fixed literal above, not user input.
	function parseRule(spec) {
		var masks = { birth: 0, survive: 0 };
		var target = null;
		for (var i = 0; i < spec.length; i++) {
			var ch = spec[i];
			if (ch === 'B' || ch === 'b') target = 'birth';
			else if (ch === 'S' || ch === 's') target = 'survive';
			else if (ch >= '0' && ch <= '8' && target) masks[target] |= 1 << (ch - '0');
		}
		return masks;
	}

	// The demo routes render their own full-viewport scenes on top of this, so
	// there is nothing to see and no reason to burn cycles.
	function routeAllowsLife() {
		return document.location.pathname.indexOf('/demos/') !== 0;
	}

	function pickRule() {
		var choice = PRESETS[Math.floor(Math.random() * PRESETS.length)];
		// Avoid repeating the previous rule back to back.
		if (choice === preset && PRESETS.length > 1) {
			choice = PRESETS[(PRESETS.indexOf(choice) + 1) % PRESETS.length];
		}
		preset = choice;
		var masks = parseRule(preset.rule);
		birth = masks.birth;
		survive = masks.survive;
		seeding =
			preset.seeding === 'any'
				? SEEDINGS[Math.floor(Math.random() * SEEDINGS.length)]
				: preset.seeding;
	}

	function sow(grid, density, pattern) {
		var x, y;
		if (pattern === 'centre') {
			// One block in the middle of the viewport, left to spread outwards.
			var halfW = Math.max(3, Math.round(cols * 0.18));
			var halfH = Math.max(3, Math.round(rows * 0.18));
			var cx = Math.floor(cols / 2);
			var cy = Math.floor(rows / 2);
			for (y = cy - halfH; y <= cy + halfH; y++) {
				for (x = cx - halfW; x <= cx + halfW; x++) {
					if (Math.random() < density * 3) grid[y * cols + x] = 1;
				}
			}
			return;
		}

		if (pattern === 'clusters') {
			// Count and radius both scale with the grid, so a phone-sized field
			// gets the same proportion of live cells as a desktop one. Centres
			// are pushed apart by rejection sampling so the clumps read as
			// separate islands rather than merging into one mass.
			// Derive the count from a target coverage rather than from area alone:
			// a phone grid fits fewer, smaller clumps, and a fixed divisor left it
			// seeded so thinly that sparse rules died out immediately.
			var maxR = Math.max(3, Math.min(9, Math.round(Math.min(cols, rows) * 0.09)));
			var avgR = Math.max(2, maxR - 1);
			var clumpArea = Math.PI * avgR * avgR * 0.5; // 0.5 = fill probability
			var count = Math.max(2, Math.round((0.035 * cols * rows) / clumpArea));
			var minGap = maxR * 3.5;
			var placed = [];

			for (var c = 0; c < count; c++) {
				var ox = 0;
				var oy = 0;
				// Torus-aware distance, so wrapped neighbours count as close.
				for (var attempt = 0; attempt < 40; attempt++) {
					ox = Math.floor(Math.random() * cols);
					oy = Math.floor(Math.random() * rows);
					var clear = true;
					for (var q = 0; q < placed.length; q++) {
						var dx = Math.abs(placed[q][0] - ox);
						var dy = Math.abs(placed[q][1] - oy);
						if (dx > cols / 2) dx = cols - dx;
						if (dy > rows / 2) dy = rows - dy;
						if (dx * dx + dy * dy < minGap * minGap) {
							clear = false;
							break;
						}
					}
					if (clear) break;
				}
				placed.push([ox, oy]);

				var r = Math.max(2, maxR - Math.floor(Math.random() * 3));
				for (y = -r; y <= r; y++) {
					for (x = -r; x <= r; x++) {
						if (x * x + y * y > r * r) continue; // round clumps, not squares
						if (Math.random() > 0.5) continue;
						var gx = (ox + x + cols) % cols;
						var gy = (oy + y + rows) % rows;
						grid[gy * cols + gx] = 1;
					}
				}
			}
			return;
		}

		for (var i = 0; i < grid.length; i++) {
			if (Math.random() < density) grid[i] = 1;
		}
	}

	// Seeds a round blob of live cells at viewport coordinates. The canvas is
	// fixed and full-viewport, so client coordinates map straight onto the grid.
	// Cells are lit but their eased level is left alone, so new life fades in the
	// same way a birth does.
	function paint(clientX, clientY) {
		if (!cur) return;
		var cx = Math.floor(clientX / CELL);
		var cy = Math.floor(clientY / CELL);
		for (var y = -BRUSH_R; y <= BRUSH_R; y++) {
			for (var x = -BRUSH_R; x <= BRUSH_R; x++) {
				if (x * x + y * y > BRUSH_R * BRUSH_R) continue;
				if (Math.random() > BRUSH_FILL) continue;
				var gx = ((cx + x) % cols + cols) % cols;
				var gy = ((cy + y) % rows + rows) % rows;
				cur[gy * cols + gx] = 1;
			}
		}
		stalled = 0; // hand-fed life counts as activity
	}

	function reset() {
		cur = new Uint8Array(cols * rows);
		next = new Uint8Array(cols * rows);
		dens = new Uint8Array(cols * rows);
		level = new Float32Array(cols * rows);
		sow(cur, preset.density, seeding);
		stalled = 0;
	}

	function makeCanvas() {
		canvas = document.createElement('canvas');
		canvas.className = 'life-canvas';
		canvas.setAttribute('aria-hidden', 'true');
		document.body.appendChild(canvas);
		ctx = canvas.getContext('2d');
	}

	// The live region already announces the rule, so this readout is hidden from
	// assistive tech to avoid saying it twice.
	function showLabel() {
		if (!label) {
			label = document.createElement('div');
			label.className = 'life-label';
			label.setAttribute('aria-hidden', 'true');
			document.body.appendChild(label);
		}
		label.textContent = preset.name + ' \u00b7 ' + preset.rule + ' \u00b7 ' + seeding;
		label.hidden = false;
	}

	function resize() {
		if (!canvas) return;
		var dpr = window.devicePixelRatio || 1;
		var w = window.innerWidth;
		var h = window.innerHeight;
		canvas.width = Math.floor(w * dpr);
		canvas.height = Math.floor(h * dpr);
		canvas.style.width = w + 'px';
		canvas.style.height = h + 'px';
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

		var newCols = Math.ceil(w / CELL);
		var newRows = Math.ceil(h / CELL);
		if (newCols === cols && newRows === rows) return;

		cols = newCols;
		rows = newRows;
		reset();
	}

	// Torus wrap keeps gliders from piling up on the edges.
	function step() {
		var born = 0;
		population = 0;

		for (var y = 0; y < rows; y++) {
			var yUp = (y === 0 ? rows - 1 : y - 1) * cols;
			var yMid = y * cols;
			var yDown = (y === rows - 1 ? 0 : y + 1) * cols;

			for (var x = 0; x < cols; x++) {
				var xL = x === 0 ? cols - 1 : x - 1;
				var xR = x === cols - 1 ? 0 : x + 1;

				var n =
					cur[yUp + xL] + cur[yUp + x] + cur[yUp + xR] +
					cur[yMid + xL] + cur[yMid + xR] +
					cur[yDown + xL] + cur[yDown + x] + cur[yDown + xR];

				var idx = yMid + x;
				var alive = cur[idx];
				var mask = alive ? survive : birth;
				var lives = (mask >> n) & 1;
				dens[idx] = n;

				next[idx] = lives;
				if (lives) {
					population++;
					if (!alive) born++;
				}
			}
		}

		var swap = cur;
		cur = next;
		next = swap;

		// Most rules settle into still lifes and oscillators; resow once the
		// field has gone quiet so the background keeps moving.
		var cells = cols * rows;
		if (born === 0 || population < cells * 0.02) stalled++;
		else stalled = 0;

		if (stalled > STALL_GENS) {
			sow(cur, preset.density * 0.6, seeding === 'centre' ? 'clusters' : seeding);
			stalled = 0;
		}
	}

	// Eases every cell toward its target so births and deaths fade rather than
	// blink. Frame-rate independent, so it looks the same at 60 and 120Hz.
	function ease(dt) {
		var k = 1 - Math.exp(-dt / FADE_TAU);
		var settled = true;
		for (var i = 0; i < level.length; i++) {
			var target = cur[i];
			var value = level[i];
			if (value === target) continue;
			value += (target - value) * k;
			if (Math.abs(target - value) < 0.002) value = target;
			else settled = false;
			level[i] = value;
		}
		return settled;
	}

	// Each ramp character is rasterised once into its own small canvas. Blitting
	// those is far cheaper than calling fillText for every live cell, which at 4K
	// runs into the thousands per frame.
	function buildGlyphs(color, dpr) {
		var key = color + '@' + dpr;
		if (glyphs && glyphKey === key) return;
		var px = Math.ceil(CELL * dpr);
		glyphs = [];
		for (var i = 0; i < RAMP.length; i++) {
			var c = document.createElement('canvas');
			c.width = px;
			c.height = px;
			var g = c.getContext('2d');
			g.scale(dpr, dpr);
			g.fillStyle = color;
			g.font = Math.round(CELL * 1.15) + 'px ' + FONT;
			g.textAlign = 'center';
			g.textBaseline = 'middle';
			g.fillText(RAMP[i], CELL / 2, CELL / 2);
			glyphs.push(c);
		}
		glyphKey = key;
	}

	function draw() {
		var styles = getComputedStyle(root);
		var color = styles.getPropertyValue('--accent').trim() || '#1f7a4d';
		var baseAlpha = parseFloat(styles.getPropertyValue('--life-alpha')) || 0.1;
		var dpr = window.devicePixelRatio || 1;

		buildGlyphs(color, dpr);
		ctx.clearRect(0, 0, cols * CELL, rows * CELL);

		for (var y = 0; y < rows; y++) {
			var py = y * CELL;
			for (var x = 0; x < cols; x++) {
				var idx = y * cols + x;
				var value = level[idx];
				if (value < MIN_VISIBLE) continue;
				ctx.globalAlpha = baseAlpha * value;
				ctx.drawImage(glyphs[dens[idx]], x * CELL, py, CELL, CELL);
			}
		}
		ctx.globalAlpha = 1;
	}

	function tick(now) {
		if (!running) return;
		frame = window.requestAnimationFrame(tick);

		if (!lastFrame) lastFrame = now;
		var dt = Math.min(now - lastFrame, 100); // clamp after a background tab
		lastFrame = now;

		if (now - lastStep >= STEP_MS) {
			lastStep = now;
			step();
		}

		// Redraw only while something is still moving toward its target.
		if (!ease(dt) || now - lastStep < 16) draw();
	}

	function start() {
		if (running || !routeAllowsLife()) return;
		running = true;
		if (!canvas) makeCanvas();
		pickRule();
		resize();
		reset(); // resize only reallocates when the grid size changes
		root.classList.add('life-on');

		showLabel();

		var buttons = document.querySelectorAll('[data-life-toggle]');
		for (var i = 0; i < buttons.length; i++) {
			buttons[i].title = preset.name + ' (' + preset.rule + ')';
		}

		if (reduceMotion.matches) {
			// Honour the preference: show one still generation, never animate.
			for (var j = 0; j < level.length; j++) level[j] = cur[j];
			draw();
			return;
		}
		lastStep = 0;
		lastFrame = 0;
		frame = window.requestAnimationFrame(tick);
	}

	function stop() {
		running = false;
		window.cancelAnimationFrame(frame);
		root.classList.remove('life-on');
		if (ctx) ctx.clearRect(0, 0, cols * CELL, rows * CELL);
		if (label) label.hidden = true;
		var buttons = document.querySelectorAll('[data-life-toggle]');
		for (var i = 0; i < buttons.length; i++) buttons[i].removeAttribute('title');
	}

	// Moving the pointer sows life under it. Throttled so a fast sweep leaves a
	// trail of clumps rather than a solid wall, which most rules just kill off.
	// Under reduced motion there is no rAF loop, so redraw here instead: the
	// field stays still and only the painted cells appear.
	window.addEventListener(
		'pointermove',
		function (event) {
			if (!running) return;
			var now = event.timeStamp || Date.now();
			if (now - lastPaint < BRUSH_MS) return;
			lastPaint = now;
			paint(event.clientX, event.clientY);
			if (reduceMotion.matches) {
				for (var i = 0; i < level.length; i++) level[i] = cur[i];
				draw();
			}
		},
		{ passive: true }
	);

	window.addEventListener('resize', function () {
		if (!running) return;
		resize();
		draw();
	});

	// Stop stepping while the tab is hidden rather than queueing frames.
	document.addEventListener('visibilitychange', function () {
		if (!running || reduceMotion.matches) return;
		if (document.hidden) {
			window.cancelAnimationFrame(frame);
		} else {
			lastStep = 0;
			lastFrame = 0;
			frame = window.requestAnimationFrame(tick);
		}
	});

	// The loader owns the button, storage and the live region; it only needs to
	// switch the field on and off and to read back the rule it landed on.
	window.__life = {
		start: start,
		stop: stop,
		running: function () {
			return running;
		},
		rule: function () {
			return preset.name;
		}
	};
})();

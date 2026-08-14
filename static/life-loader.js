/*
 * Toggle wiring for the Game of Life background, and nothing else.
 *
 * The engine (life.js) is ~16KB and most visits never switch the effect on, so
 * it is fetched only on the first activation -- either a click on the button or
 * a restored "on" preference from a previous visit. This file is the only part
 * that loads unconditionally.
 *
 * This site builds with csr = false, so no Svelte code ever runs in the
 * browser. Like the theme toggle, this is wired by delegation against the
 * server-rendered markup and finds its button via [data-life-toggle].
 */
(function () {
	// Resolve the engine next to this script so it picks up the same asset base.
	var here = document.currentScript && document.currentScript.src;
	var ENGINE = here ? here.replace(/life-loader\.js(\?.*)?$/, 'life.js') : '/life.js';

	var root = document.documentElement;
	var loading = false;
	var loaded = false;
	var wanted = false; // desired state while the engine is still in flight

	// The demo routes render their own full-viewport scenes on top of this, so
	// there is nothing to see and no reason to fetch the engine at all.
	function routeAllowsLife() {
		return document.location.pathname.indexOf('/demos/') !== 0;
	}

	function running() {
		return !!(window.__life && window.__life.running());
	}

	function sync(announce) {
		var on = running();
		var buttons = document.querySelectorAll('[data-life-toggle]');
		for (var i = 0; i < buttons.length; i++) {
			buttons[i].setAttribute('aria-pressed', on ? 'true' : 'false');
		}
		var status = document.getElementById('sr-status');
		if (status && announce) {
			status.textContent = on
				? 'Cellular automata background enabled, rule ' + window.__life.rule()
				: 'Cellular automata background disabled';
		}
	}

	// Applies whatever state was last asked for. Clicks during the fetch just
	// move `wanted`, so a double-tap settles on the right state instead of
	// starting an engine nobody wants any more.
	function apply(announce) {
		if (!loaded) return;
		if (wanted) window.__life.start();
		else window.__life.stop();
		sync(announce);
	}

	function load(announce) {
		if (loaded) return apply(announce);
		if (loading) return;
		loading = true;
		var script = document.createElement('script');
		script.src = ENGINE;
		script.onload = function () {
			loading = false;
			loaded = true;
			apply(announce);
		};
		script.onerror = function () {
			// Leave the button in its off state; the page is fine without this.
			loading = false;
			wanted = false;
			sync(false);
		};
		document.head.appendChild(script);
	}

	document.addEventListener('click', function (event) {
		var button = event.target.closest('[data-life-toggle]');
		if (!button) return;
		wanted = !(wanted || running());
		try {
			if (wanted) localStorage.setItem('life', 'on');
			else localStorage.removeItem('life');
		} catch {
			/* private mode: the toggle still works, it just will not persist */
		}
		if (wanted) load(true);
		else apply(true);
	});

	// Hide the button where the effect cannot be seen, and restore the saved
	// preference on load.
	if (!routeAllowsLife()) {
		root.classList.add('life-unavailable');
	} else {
		var saved = null;
		try {
			saved = localStorage.getItem('life');
		} catch {
			/* nothing saved we can read */
		}
		if (saved === 'on') {
			wanted = true;
			load(false);
		}
	}
	sync(false);
})();

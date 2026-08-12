<script lang="ts">
	import SEO from '$lib/SEO.svelte';
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { Engine } from './engine';
	import { parseRule, PRESETS, GRID_SHAPES, DEFAULT_RULE, DEFAULT_DENSITY } from './rules';

	let canvas: HTMLCanvasElement;
	let engine: Engine | null = null;
	let frameId = 0;
	let resizeObserver: ResizeObserver | null = null;
	let destroyed = false;

	// support / status
	let supported = true;
	let initError = '';
	let ready = false;

	// overlay
	let panelOpen = true;

	// controls (legacy reactive state, matching the other demos)
	let ruleInput = DEFAULT_RULE;
	let ruleError = '';
	let activeRule = DEFAULT_RULE;
	let gridInput = 64;
	let gridWarning = '';
	let density = DEFAULT_DENSITY;
	let gridShape = 0;
	let seedRegion = 0.25; // central seed block as a fraction of the grid side (Softology-style growth)
	let pointSeed = false; // seed a single centre cell (for additive/fractal B1 rules)
	let speed = 12; // generations per second
	let aliveColor = '#40f2ff';
	let dyingColor = '#f2267f';
	let bgColor = '#0b0f16';
	let playing = true;
	let stepCount = 0;

	// camera
	let autoRotate = false;
	let rotateSpeed = 1.0;
	let isometric = true;
	let border = false; // thin dark outline on each voxel face

	// color cycling (alive + trail hues drift over time)
	let colorCycle = false;
	let cycleSpeed = 25; // degrees of hue per second
	let hue = 200;
	const TRAIL_HUE_OFFSET = 140; // keep trail visually distinct from alive

	function hslToHex(h: number, s: number, l: number): string {
		h = ((h % 360) + 360) % 360; // wrap hue into 0..360
		l /= 100; // lightness must be 0..1 for the formula below
		const a = (s * Math.min(l, 1 - l)) / 100;
		const f = (n: number) => {
			const k = (n + h / 30) % 12;
			const c = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
			const v = Math.max(0, Math.min(255, Math.round(255 * c))); // clamp -> always valid
			return v.toString(16).padStart(2, '0');
		};
		return `#${f(0)}${f(8)}${f(4)}`;
	}

	// auto-reseed when the sim goes stale (dead / stuck)
	let autoReseed = true;
	let randomize = false; // on stale: jump to a random preset + grid shape instead of reseeding
	const SAMPLE_INTERVAL = 1200; // ms between staleness checks
	const STALE_SAMPLES = 3; // consecutive unchanged samples => stale (~3.6s)
	const AUTO_MAX_N = 128; // skip readback above this grid size (too heavy)
	let staleSig = -1;
	let staleSame = 0;
	let lastSampleAt = 0;
	let sampling = false;

	let lastTime = 0;
	let acc = 0;
	let stepping = false; // guard against overlapping async steps

	let fps = 0;
	let emaFps = 0;
	let lastFpsUpdate = 0;

	onMount(() => {
		supported = typeof navigator !== 'undefined' && 'gpu' in navigator;
		if (!supported) return;

		(async () => {
			try {
				engine = new Engine(canvas, {
					gridN: gridInput,
					rule: parseRule(ruleInput),
					density,
					colors: { alive: aliveColor, dying: dyingColor, background: bgColor }
				});
				await engine.init();
				if (destroyed) {
					engine.dispose();
					engine = null;
					return;
				}
				ready = true;
				engine.setAutoRotate(autoRotate, rotateSpeed);
				engine.setProjection(isometric);
				engine.setSeedRegion(seedRegion);
				engine.setPointSeed(pointSeed);
				await reseed(); // apply the central seed block to the initial fill
				resizeObserver = new ResizeObserver(() => engine?.resize());
				resizeObserver.observe(canvas);
				frameId = requestAnimationFrame(loop);
			} catch (err) {
				initError = err instanceof Error ? err.message : String(err);
			}
		})();
	});

	onDestroy(() => {
		destroyed = true;
		// onDestroy also runs during SSR, where rAF does not exist.
		if (!browser) return;
		cancelAnimationFrame(frameId);
		resizeObserver?.disconnect();
		engine?.dispose();
		engine = null;
	});

	async function loop(ts: number) {
		if (destroyed || !engine) return;
		const dt = lastTime ? ts - lastTime : 0;
		lastTime = ts;

		if (dt > 0) {
			emaFps = emaFps ? emaFps * 0.9 + (1000 / dt) * 0.1 : 1000 / dt;
			if (ts - lastFpsUpdate > 250) {
				fps = Math.round(emaFps);
				lastFpsUpdate = ts;
			}
		}

		if (playing && !stepping && speed > 0) {
			const interval = 1000 / speed;
			let budget = 4; // cap steps per frame so we never spiral
			acc = Math.min(acc + dt, interval * budget); // don't try to catch up after a stall
			stepping = true;
			while (acc >= interval && budget-- > 0) {
				acc -= interval;
				await engine.stepOnce();
				if (destroyed || !engine) return;
			}
			stepping = false;
			stepCount = engine.step;
		}

		if (colorCycle) {
			hue = (hue + (dt * cycleSpeed) / 1000) % 360;
			aliveColor = hslToHex(hue, 90, 60);
			dyingColor = hslToHex((hue + TRAIL_HUE_OFFSET) % 360, 85, 50);
			engine.setCellColors(aliveColor, dyingColor);
		}

		engine.render();

		// staleness check (async, non-blocking)
		if (
			playing &&
			autoReseed &&
			!sampling &&
			engine.gridN <= AUTO_MAX_N &&
			ts - lastSampleAt > SAMPLE_INTERVAL
		) {
			lastSampleAt = ts;
			sampling = true;
			engine
				.sampleSignature()
				.then(({ pop, sig }) => {
					let stale = false;
					if (pop === 0) {
						stale = true;
					} else if (sig === staleSig) {
						if (++staleSame >= STALE_SAMPLES) stale = true;
					} else {
						staleSame = 0;
						staleSig = sig;
					}
					if (stale) {
							if (randomize) randomScene();
							else reseed();
						}
				})
				.finally(() => (sampling = false));
		}

		frameId = requestAnimationFrame(loop);
	}

	function resetStaleTracking() {
		staleSig = -1;
		staleSame = 0;
		lastSampleAt = 0;
	}

	function applyRule() {
		try {
			parseRule(ruleInput); // validate first
			engine?.setRule(ruleInput);
			activeRule = ruleInput;
			ruleError = '';
		} catch (err) {
			ruleError = err instanceof Error ? err.message : String(err);
		}
	}

	async function applyGrid() {
		const n = Math.floor(Number(gridInput));
		if (!Number.isFinite(n) || n < 8 || n > 512) {
			gridWarning = 'Grid size must be between 8 and 512.';
			return;
		}
		gridWarning =
			n > 160 ? `${n}³ = ${(n * n * n).toLocaleString()} cells — may run slowly on weaker GPUs.` : '';
		gridInput = n;
		await engine?.resizeGrid(n);
		stepCount = engine?.step ?? 0;
	}

	async function reseed() {
		resetStaleTracking();
		await engine?.seed(density);
		stepCount = engine?.step ?? 0;
	}

	async function applyGridShape() {
		engine?.setDomain(gridShape);
		await reseed(); // refill the new shape
	}

	async function applySeedRegion() {
		engine?.setSeedRegion(seedRegion);
		await reseed();
	}

	async function applyPointSeed() {
		engine?.setPointSeed(pointSeed);
		await reseed();
	}

	// Jump to a random preset rule + random grid shape, then reseed. Used by the
	// randomizer mode (fires on stale) and the 🔀 button.
	async function randomScene() {
		const preset = PRESETS[Math.floor(Math.random() * PRESETS.length)];
		ruleInput = preset.rule;
		applyRule();
		density = preset.density;
		seedRegion = preset.seed;
		pointSeed = !!preset.point;
		engine?.setSeedRegion(seedRegion);
		engine?.setPointSeed(pointSeed);
		gridShape = GRID_SHAPES[Math.floor(Math.random() * GRID_SHAPES.length)].value;
		engine?.setDomain(gridShape);
		await reseed();
	}

	async function clearGrid() {
		resetStaleTracking();
		await engine?.clear();
		stepCount = 0;
		playing = false;
	}

	async function singleStep() {
		if (!engine || stepping) return;
		stepping = true;
		await engine.stepOnce();
		stepping = false;
		stepCount = engine.step;
		engine.render();
	}

	function applyColors() {
		engine?.setColors({ alive: aliveColor, dying: dyingColor, background: bgColor });
	}

	function applyAutoRotate() {
		engine?.setAutoRotate(autoRotate, rotateSpeed);
	}

	function applyProjection() {
		engine?.setProjection(isometric);
	}

	function applyBorder() {
		engine?.setBorder(border);
	}

	function applyPreset(e: Event) {
		const value = (e.target as HTMLSelectElement).value;
		if (!value) return;
		const preset = PRESETS.find((p) => p.rule === value);
		ruleInput = value;
		applyRule();
		if (preset) {
			density = preset.density; // each rule gets the seed density that suits it
			seedRegion = preset.seed; // ...and the seed-region that suits it
			pointSeed = !!preset.point; // additive fractal rules want a single centre cell
			engine?.setSeedRegion(seedRegion);
			engine?.setPointSeed(pointSeed);
			reseed();
		}
	}
</script>

<SEO
	title="3D Cellular Automata — WebGPU | Karl Solgård"
	description="Interactive 3D cellular automata engine running on WebGPU. Configurable voxel grid up to 512³, with custom B/S totalistic rules parsed from a string. Built with Three.js and Svelte."
	url="https://blog.solgard.solutions/demos/3d-cellular-automata"
	type="website"
/>

<svelte:head>
	<title>3D Cellular Automata — WebGPU</title>
</svelte:head>

{#if !supported}
	<div class="notice error">
		Your browser does not expose <code>navigator.gpu</code>. This demo needs <strong>WebGPU</strong>
		— try a recent Chrome/Edge, or Safari 18+.
	</div>
{:else if initError}
	<div class="notice error">Failed to start the WebGPU engine: {initError}</div>
{/if}

<!-- Fullscreen canvas -->
<div class="stage" class:hidden={!supported || !!initError}>
	{#if !ready}
		<div class="loading">Starting WebGPU…</div>
	{/if}
	<canvas bind:this={canvas}></canvas>
</div>

<!-- Floating settings overlay -->
{#if supported && !initError}
	{#if panelOpen}
		<aside class="panel">
			<header class="panel-head">
				<div class="titles">
					<h1>3D Cellular Automata</h1>
					<span class="sub">Drag to orbit · scroll to zoom</span>
				</div>
				<button class="icon-btn" title="Hide settings" on:click={() => (panelOpen = false)}>✕</button>
			</header>

			<div class="rule-row">
				<label class="rule-label">
					Rule
					<span class="info down">
						<span class="tip">
							Format <code>B&lt;births&gt;/S&lt;survivals&gt;/&lt;states&gt;/&lt;M|N&gt;</code> over the
							alive neighbour count, e.g. <code>B5-7/S6/2/M</code>.
							<ul>
								<li><strong>B</strong> — counts that turn a <em>dead</em> cell alive (birth).</li>
								<li><strong>S</strong> — counts that keep an <em>alive</em> cell alive; else it dies.</li>
								<li>
									<strong>states</strong> — total (default 2). &gt;2 adds dying "trail" states that fade
									over several ticks.
								</li>
								<li><strong>M|N</strong> — Moore (26 neighbours) or von Neumann (6 faces).</li>
							</ul>
							Ranges/lists: <code>5-7</code>, <code>1,3,5</code>, <code>4,6-8</code>.
						</span>
					</span>
					<input
						class="rule-input"
						type="text"
						bind:value={ruleInput}
						on:keydown={(e) => e.key === 'Enter' && applyRule()}
						spellcheck="false"
						autocomplete="off"
					/>
				</label>
				<button class="btn" on:click={applyRule}>Apply</button>
			</div>
			<select class="select" on:change={applyPreset} title="Preset rules">
				<option value="">Presets…</option>
				{#each PRESETS as p (p.rule)}
					<option value={p.rule}>{p.name}</option>
				{/each}
			</select>
			{#if ruleError}<div class="inline-error">Rule error: {ruleError}</div>{/if}

			<div class="controls">
				<button class="btn" on:click={() => (playing = !playing)}>
					{playing ? '⏸ Pause' : '▶ Play'}
				</button>
				<button class="btn" on:click={singleStep}>⏭ Step</button>
				<button class="btn" on:click={reseed}>🎲 Reseed</button>
				<button class="btn" on:click={randomScene} title="Random preset + shape now">🔀 Random</button>
				<button class="btn btn-danger" on:click={clearGrid}>Clear</button>
			</div>

			<label class="slider" title="Confine the live cells to a sub-volume of the grid">
				Grid shape
				<select class="select" bind:value={gridShape} on:change={applyGridShape}>
					{#each GRID_SHAPES as s (s.value)}
						<option value={s.value}>{s.name}</option>
					{/each}
				</select>
			</label>

			<div class="controls">
				<label class="check" title="Slowly orbit the camera on its own">
					<input type="checkbox" bind:checked={autoRotate} on:change={applyAutoRotate} />
					Auto-rotate
				</label>
				<label class="check" title="Isometric (orthographic) projection — no perspective foreshortening">
					<input type="checkbox" bind:checked={isometric} on:change={applyProjection} />
					Isometric
				</label>
				<label class="check" title="Thin dark outline on each voxel face">
					<input type="checkbox" bind:checked={border} on:change={applyBorder} />
					Borders
				</label>
				{#if autoRotate}
					<label class="slider">
						Speed
						<input
							type="range"
							min="0.5"
							max="8"
							step="0.5"
							bind:value={rotateSpeed}
							on:input={applyAutoRotate}
						/>
					</label>
				{/if}
			</div>

			<label class="check" title="Reseed automatically when the simulation dies out or gets stuck">
				<input type="checkbox" bind:checked={autoReseed} />
				Auto-reseed when stale
				<span class="info">
					<span class="tip">
						Every ~1s the current generation is read back and checked. If it's empty or hasn't
						changed for a few samples (dead or stuck — moving patterns still count as alive), it
						reseeds at the current density. Off for grids above {AUTO_MAX_N}³ (readback too heavy).
					</span>
				</span>
			</label>

			<label class="check" title="On stale, jump to a random preset rule and grid shape instead of reseeding the same one">
				<input type="checkbox" bind:checked={randomize} disabled={!autoReseed} />
				Randomizer mode
				<span class="info">
					<span class="tip">
						When the sim goes stale (and Auto-reseed is on), pick a random preset rule and a random
						grid shape, then reseed — an endless self-driving tour. Use 🔀 to jump now.
					</span>
				</span>
			</label>

			<label class="slider">
				Speed: {speed}/s
				<input type="range" min="1" max="60" bind:value={speed} />
			</label>
			<label class="slider">
				Density: {density.toFixed(2)}
				<span class="info">
					<span class="tip">
						<strong>Density</strong> = fraction of cells seeded <em>alive</em> at the start (0.20 ≈
						20% of the grid). It only sets the random starting fill — releasing the slider or 🎲 Reseed
						re-fills the grid; the rule drives it from there. Too sparse fizzles out, too dense
						saturates then collapses.
					</span>
				</span>
				<input
					type="range"
					min="0.02"
					max="0.6"
					step="0.01"
					bind:value={density}
					on:change={reseed}
				/>
			</label>
			<label class="slider">
				Seed region: {seedRegion >= 0.99 ? 'full' : `${Math.round(seedRegion * 100)}%`}
				<span class="info">
					<span class="tip">
						Confines the random starting fill to a <strong>central block</strong> of this fraction of
						the grid, then the rule grows it outward into the empty space — the
						Softology/Visions-of-Chaos look. <em>Full</em> seeds the whole grid (the old behaviour).
						Smaller blocks make cleaner growing structures; very small ones can fizzle.
					</span>
				</span>
				<input
					type="range"
					min="0.05"
					max="1"
					step="0.05"
					bind:value={seedRegion}
					on:change={applySeedRegion}
					disabled={pointSeed}
				/>
			</label>
			<label class="check" title="Seed a single cell at the centre instead of a random fill — for additive B1 rules that grow fractals">
				<input type="checkbox" bind:checked={pointSeed} on:change={applyPointSeed} />
				Single seed (fractal)
				<span class="info">
					<span class="tip">
						Starts from one live cell at the grid centre. Combined with an <strong>additive</strong>
						rule that births on exactly one neighbour (<code>B1/S…</code>), this grows a self-similar
						<strong>Sierpinski</strong> solid; many <em>states</em> leave the layered decay trail. See
						the <em>Fractal —</em> presets.
					</span>
				</span>
			</label>

			<label class="slider">
				Grid: {gridInput}³
				<input
					type="range"
					min="8"
					max="512"
					step="8"
					bind:value={gridInput}
					on:change={applyGrid}
				/>
			</label>
			{#if gridWarning}<div class="inline-warning">{gridWarning}</div>{/if}

			<div class="controls">
				<label class="swatch">
					<input type="color" bind:value={aliveColor} on:input={applyColors} />
					Alive
				</label>
				<label class="swatch">
					<input type="color" bind:value={dyingColor} on:input={applyColors} />
					Trail
				</label>
				<label class="swatch">
					<input type="color" bind:value={bgColor} on:input={applyColors} />
					Background
				</label>
			</div>

			<div class="controls">
				<label class="check" title="Slowly drift the alive and trail hues over time">
					<input type="checkbox" bind:checked={colorCycle} />
					Cycle colors
				</label>
				{#if colorCycle}
					<label class="slider">
						Rate
						<input type="range" min="2" max="120" step="1" bind:value={cycleSpeed} />
					</label>
				{/if}
			</div>

			<div class="readout">{fps} fps · gen {stepCount} · {activeRule} · {engine?.gridN ?? gridInput}³</div>
		</aside>
	{:else}
		<button class="open-btn" title="Show settings" on:click={() => (panelOpen = true)}>⚙</button>
	{/if}
{/if}

<style>
	/* Neutralise the blog layout's centred max-width container for this route so
	   the demo is truly edge-to-edge (no side gutters). Scoped :global rules are
	   only active while this page is mounted. */
	:global(body) {
		margin: 0;
		background: #0b0f16;
	}
	:global(div.container) {
		max-width: none;
		width: 100%;
		padding: 0;
		margin: 0;
	}
	/* This demo fills the viewport with a fixed stage and ships its own dark UI,
	   so the site header would sit behind it as an invisible focus target. */
	:global(.site-header) {
		display: none;
	}

	/* Fullscreen canvas, escaping the layout container. */
	.stage {
		position: fixed;
		inset: 0;
		width: 100vw;
		height: 100vh;
		height: 100dvh;
		z-index: 0;
		background: #0b0f16;
	}
	.stage.hidden {
		display: none;
	}
	.stage canvas {
		display: block;
		width: 100%;
		height: 100%;
		cursor: grab;
	}
	.stage canvas:active {
		cursor: grabbing;
	}

	.loading {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: #9aa6b2;
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
		font-size: 0.9rem;
	}

	/* Settings overlay */
	.panel {
		position: fixed;
		top: 0.85rem;
		left: 0.85rem;
		z-index: 10;
		width: min(330px, calc(100vw - 1.7rem));
		overflow: visible; /* let hover tooltips escape the panel instead of being clipped */
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		padding: 0.85rem 0.95rem;
		border-radius: 12px;
		background: rgba(255, 255, 255, 0.86);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		border: 1px solid rgba(255, 255, 255, 0.6);
		box-shadow: 0 8px 30px rgba(0, 0, 0, 0.25);
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
	}

	.panel-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.titles h1 {
		margin: 0;
		font-size: 1.15rem;
		line-height: 1.15;
		/* Explicit: the panel is always light, so it must not inherit the blog's
		   themed body colour. */
		color: #111;
	}
	.titles .sub {
		font-size: 0.72rem;
		color: #6b7280;
	}

	.icon-btn,
	.open-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 1.5px solid #d1d5db;
		background: #fff;
		border-radius: 8px;
		cursor: pointer;
		color: #333;
		transition: all 0.15s ease;
	}
	.icon-btn {
		width: 28px;
		height: 28px;
		font-size: 0.8rem;
		flex: none;
	}
	.icon-btn:hover {
		background: #f3f4f6;
	}
	.open-btn {
		position: fixed;
		top: 0.85rem;
		left: 0.85rem;
		z-index: 10;
		width: 42px;
		height: 42px;
		font-size: 1.2rem;
		background: rgba(255, 255, 255, 0.86);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
	}
	.open-btn:hover {
		background: #fff;
	}

	.rule-row {
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	.rule-label {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex: 1;
		font-size: 0.85rem;
		color: #555;
	}
	.rule-input {
		flex: 1;
		min-width: 0;
		padding: 0.4rem 0.55rem;
		border: 1.5px solid #d1d5db;
		border-radius: 6px;
		background: #fff;
		color: #111;
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		font-size: 0.85rem;
	}

	.controls {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
	}

	.slider {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.82rem;
		color: #555;
	}
	input[type='range'] {
		flex: 1;
		min-width: 90px;
		accent-color: #1e40af;
	}

	.select {
		padding: 0.38rem 0.5rem;
		border: 1.5px solid #d1d5db;
		border-radius: 6px;
		font-size: 0.82rem;
		background: #fff;
		color: #111;
		width: 100%;
	}

	/* Info icon + hover tooltip */
	.info {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 15px;
		height: 15px;
		border-radius: 50%;
		border: 1px solid #9ca3af;
		color: #6b7280;
		font-size: 0.62rem;
		font-weight: 700;
		cursor: help;
		flex: none;
		font-style: normal;
	}
	.info::before {
		content: 'i';
	}
	.info .tip {
		display: none;
		position: absolute;
		bottom: 145%; /* open upward, over the top, so it isn't clipped at the panel bottom */
		left: 0;
		z-index: 40;
		width: 240px;
		max-width: 70vw;
		padding: 0.6rem 0.7rem;
		border-radius: 8px;
		background: #1f2937;
		color: #e5e7eb;
		font-size: 0.76rem;
		font-weight: 400;
		line-height: 1.45;
		text-align: left;
		box-shadow: 0 8px 22px rgba(0, 0, 0, 0.32);
		pointer-events: none;
	}
	.info:hover .tip,
	.info:focus-within .tip {
		display: block;
	}
	/* open downward when near the top of the panel (avoids clipping above the window) */
	.info.down .tip {
		top: 145%;
		bottom: auto;
	}
	.info .tip code {
		background: rgba(255, 255, 255, 0.14);
		color: #fff;
		padding: 0.04rem 0.28rem;
		border-radius: 4px;
		font-size: 0.72rem;
	}
	.info .tip ul {
		margin: 0.4rem 0;
		padding-left: 1.05rem;
		display: flex;
		flex-direction: column;
		gap: 0.18rem;
	}

	.check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.82rem;
		color: #555;
	}
	.check input {
		accent-color: #1e40af;
	}

	.swatch {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.82rem;
		color: #555;
	}
	.swatch input[type='color'] {
		width: 32px;
		height: 24px;
		padding: 0;
		border: 1.5px solid #d1d5db;
		border-radius: 6px;
		background: none;
		cursor: pointer;
	}

	.readout {
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
		font-size: 0.74rem;
		color: #475569;
		border-top: 1px solid rgba(0, 0, 0, 0.08);
		padding-top: 0.55rem;
		word-break: break-word;
	}

	.btn {
		padding: 0.4rem 0.7rem;
		background: #fff;
		border: 1.5px solid #d1d5db;
		border-radius: 6px;
		color: #333;
		cursor: pointer;
		font-size: 0.82rem;
		transition: all 0.15s ease;
	}
	.btn:hover {
		background: #f3f4f6;
		border-color: #9ca3af;
	}
	.btn-danger {
		color: #dc2626;
		border-color: #fca5a5;
	}
	.btn-danger:hover {
		background: #fef2f2;
		border-color: #dc2626;
	}

	.inline-error {
		color: #dc2626;
		font-size: 0.8rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
	}
	.inline-warning {
		color: #b45309;
		font-size: 0.8rem;
	}

	.notice {
		position: fixed;
		top: 1rem;
		left: 50%;
		transform: translateX(-50%);
		z-index: 20;
		max-width: 90vw;
		padding: 0.8rem 1rem;
		border-radius: 8px;
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
	}
	.notice.error {
		background: #fef2f2;
		border: 1.5px solid #fca5a5;
		color: #991b1b;
	}
</style>

<script lang="ts">
	import SEO from '$lib/SEO.svelte';
	import { onMount, onDestroy, untrack } from 'svelte';
	import { browser } from '$app/environment';
	import { PARTS, PART_BY_ID } from './lib/parts/catalog';
	import type { Family, PartDef } from './lib/parts/types';
	import { DIR_VEC } from './lib/parts/types';
	import {
		applyGroup,
		brokenJoints,
		checkGroup,
		checkPlacement,
		connections,
		moveGroup,
		section,
		type GroupMove,
		deserialize,
		emptyLayout,
		fitGrades,
		nextUid,
		placementForExit,
		floorShortfall,
		raiseToFit,
		serialize,
		settleRuns,
		validate,
		type Layout,
		type PlacedPiece,
		type WorldPort
	} from './lib/track';
	import { BALL_INFO, BALL_PRESETS, HU, MARBLE_SIZES, MIN_PORT_H, TILE, scaleOf, type BallMaterial } from './lib/units';
	import { EXAMPLES } from './lib/examples';
	import * as store from './lib/storage';
	import { BAMBU_X1_EXCLUDE, DEFAULT_PRINT, type PrintOptions } from './lib/export/print';
	import type { ExportMessage } from './lib/export/worker';
	import type { MarbleScene, Pick, Theme } from './lib/editor/scene';
	import type { MarbleSim } from './lib/sim/physics';

	type Mode = 'build' | 'select' | 'sim' | 'export';
	type Placement = Omit<PlacedPiece, 'uid'>;

	let canvas: HTMLCanvasElement;
	let scene: MarbleScene | null = null;
	let themes = $state.raw<Record<string, Theme>>({});
	let frameId = 0;
	let destroyed = false;
	let resizeObserver: ResizeObserver | null = null;

	// --- editor state -------------------------------------------------------
	let layout = $state.raw<Layout>(emptyLayout());
	let mode = $state<Mode>('build');
	let partId = $state('hopper');
	let cursor = $state.raw<WorldPort | null>(null);
	let buildH = $state(30);
	let buildRot = $state(0);
	// Edit mode works on a set of pieces: one click, shift-click to add, shift-drag a box,
	// or grow it along the track with "connected" / "from here on".
	let selection = $state.raw<number[]>([]);
	let box = $state.raw<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	let lastClick = { uid: -1, t: 0 };
	let message = $state('');
	let messageKind = $state<'info' | 'warn'>('info');
	let ghost = $state.raw<{ p: Placement; ok: boolean; reason?: string; raise?: { layout: Layout; dh: number } } | null>(null);
	let thumbs = $state<Record<string, string>>({});
	let ready = $state(false);
	let initError = $state('');
	let showSupports = $state(true);
	let showPlate = $state(true);
	let themeName = $state('classic');
	// follows the site theme: <html data-theme>, else the OS preference
	let dark = $state(false);
	let themeObserver: MutationObserver | null = null;
	let themeQuery: MediaQueryList | null = null;
	function readTheme() {
		const explicit = document.documentElement.getAttribute('data-theme');
		const next = explicit === 'dark' || (explicit !== 'light' && !!themeQuery?.matches);
		if (next === dark) return;
		dark = next;
		// swap between the light and dark default palettes
		if (dark && themeName === 'classic') themeName = 'night';
		else if (!dark && themeName === 'night') themeName = 'classic';
	}
	function toggleDark() {
		// same storage and attribute as the site-wide toggle
		const next = dark ? 'light' : 'dark';
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('theme', next);
		} catch {
			/* storage blocked: theme still applies for this visit */
		}
		readTheme();
	}
	let fileMenu = $state(false);
	let slots = $state<store.SlotInfo[]>([]);
	let slotName = $state('');
	let undoStack: Layout[] = [];
	let redoStack: Layout[] = [];
	let undoCount = $state(0);
	let redoCount = $state(0);
	let hover: Pick | null = null;

	// RCT2-style construction choices for the piece after the selected track end
	type Dir = 'left' | 'straight' | 'right';
	type Curve = 'tight' | 'wide' | 'banked';
	type Slope = 'level' | 'flat' | 'slope' | 'steep' | 'long';
	let dirSel = $state<Dir>('straight');
	let curveSel = $state<Curve>('tight');
	let slopeSel = $state<Slope>('flat');
	let special = $state<string | null>(null);
	let follow = $state(true);
	// auto-bottom (on unless turned off): after a delete, runs drop as low as
	// they go (shortest pillars)
	const AUTO_BOTTOM_KEY = 'marble-run:auto-bottom';
	let autoBottom = $state(true);
	function setAutoBottom(on: boolean) {
		autoBottom = on;
		try {
			localStorage.setItem(AUTO_BOTTOM_KEY, on ? '1' : '0');
		} catch {
			/* storage blocked: the setting lasts this visit */
		}
		if (on) {
			const s = settleRuns(layout);
			if (s.moved) {
				commit(s.layout);
				say(`Auto-bottom: lowered ${s.moved === 1 ? 'the run' : `${s.moved} runs`} onto the shortest supports.`);
			}
		}
	}
	/** The layout after a delete, settled if auto-bottom is on, and a note on what moved. */
	function afterDelete(next: Layout): { layout: Layout; note: string } {
		if (!autoBottom) return { layout: next, note: '' };
		const s = settleRuns(next);
		return { layout: s.layout, note: s.moved ? ` ${s.moved === 1 ? 'The run' : `${s.moved} runs`} came down to the shortest supports.` : '' };
	}
	const SPECIALS: { key: string; label: string; sided: boolean; tip: string }[] = [
		{ key: 'helix-1', label: 'Helix 1×', sided: true, tip: 'One full turn on 2×2 tiles' },
		{ key: 'helix-2', label: 'Helix 2×', sided: true, tip: 'Two full turns on 2×2 tiles' },
		{ key: 's-bend', label: 'S-bend', sided: true, tip: 'Shift one lane sideways' },
		{ key: 'u-turn', label: 'U-turn', sided: true, tip: 'Half turn into the next lane' },
		{ key: 'drop-12', label: 'Drop 12', sided: false, tip: 'Falls straight down 12 steps in one tile' },
		{ key: 'drop-24', label: 'Drop 24', sided: false, tip: 'Falls straight down 24 steps in one tile' },
		{ key: 'pegboard', label: 'Peg board', sided: false, tip: 'Wide board of pegs (3×4 tiles), funnels back into the track' },
		{ key: 'switch', label: 'Switch', sided: false, tip: 'Flip-flop: left, right, left…' },
		{ key: 'splitter', label: 'Splitter', sided: false, tip: 'Y fork' },
		{ key: 'lift-12', label: 'Lift +12', sided: false, tip: 'Step lift, 12 steps up over 3 tiles' },
		{ key: 'lift-24', label: 'Lift +24', sided: false, tip: 'Step lift, 24 steps up over 3 tiles' },
		{ key: 'catch', label: 'End tray', sided: false, tip: 'Finish here' }
	];
	const DIRS: Dir[] = ['left', 'straight', 'right'];
	const SLOPES: Slope[] = ['level', 'flat', 'slope', 'steep', 'long'];

	function constructedPart(): string {
		const side = dirSel === 'left' ? '-l' : '-r';
		if (special) {
			const sp = SPECIALS.find((x) => x.key === special)!;
			return sp.sided ? special + side : special;
		}
		if (dirSel === 'straight') return { level: 'level', flat: 'straight', slope: 'slope', steep: 'steep', long: 'long-slope' }[slopeSel];
		return { tight: 'curve', wide: 'wide-curve', banked: 'banked-curve' }[curveSel] + side;
	}

	function construct(patch: { dir?: Dir; curve?: Curve; slope?: Slope; special?: string | null }) {
		if (patch.dir) dirSel = patch.dir;
		if (patch.curve) curveSel = patch.curve;
		if (patch.slope) slopeSel = patch.slope;
		if (patch.special !== undefined) special = patch.special;
		else if (patch.curve || patch.slope) special = null;
		if (patch.curve && dirSel === 'straight') dirSel = 'right';
		if (patch.slope && !patch.dir) dirSel = 'straight';
		// sided specials (helix, S-bend, U-turn) need a side: default right
		if (special && SPECIALS.find((x) => x.key === special)?.sided && dirSel === 'straight') dirSel = 'right';
		partId = constructedPart();
		updateGhost();
	}

	/** Mirror the construction controls from a part picked in the palette. */
	function syncConstructFrom(id: string) {
		const side: Dir | null = id.endsWith('-l') ? 'left' : id.endsWith('-r') ? 'right' : null;
		const base = side ? id.slice(0, -2) : id;
		const straight: Record<string, Slope> = { level: 'level', straight: 'flat', slope: 'slope', steep: 'steep', 'long-slope': 'long' };
		const curves: Record<string, Curve> = { curve: 'tight', 'wide-curve': 'wide', 'banked-curve': 'banked' };
		if (straight[base]) {
			dirSel = 'straight';
			slopeSel = straight[base];
			special = null;
		} else if (curves[base]) {
			dirSel = side ?? 'right';
			curveSel = curves[base];
			special = null;
		} else if (SPECIALS.some((x) => x.key === base)) {
			special = base;
			if (side) dirSel = side;
		}
	}

	function cycleOpenEnd(step: 1 | -1) {
		const ends = connections(layout).openExits;
		if (!ends.length) return;
		const i = cursor ? ends.findIndex((e) => e.key === cursor!.key) : -1;
		pickEnd(ends[(i + step + ends.length) % ends.length]);
	}

	function endLabel(e: WorldPort): string {
		const p = layout.pieces.find((x) => x.uid === e.piece);
		const name = p ? PART_BY_ID[p.part]?.name : 'track';
		// ends of the same piece (splitter, switch) are told apart by side
		const side = (w: WorldPort) => w.pos[0] * DIR_VEC[w.dir][1] - w.pos[2] * DIR_VEC[w.dir][0];
		const sibs = openExits.filter((w) => w.piece === e.piece).sort((a, b) => side(b) - side(a));
		const where = sibs.length === 2 ? (sibs[0].key === e.key ? 'left' : 'right') : sibs.length > 2 ? `exit ${sibs.indexOf(e) + 1}` : 'ESWN'[e.dir];
		return `${name} · ${where} · ${mm(e.h * HU)} mm`;
	}

	function pickEnd(e: WorldPort) {
		setCursor(e);
		if (follow) scene?.focus(e.pos);
		if (!PART_BY_ID[partId].entry) {
			partId = constructedPart();
			updateGhost();
		}
	}

	const issues = $derived(validate(layout));
	const openExits = $derived(connections(layout).openExits);
	const part = $derived(PART_BY_ID[partId]);

	const FAMILIES: { id: Family; label: string }[] = [
		{ id: 'start-end', label: 'Start & end' },
		{ id: 'track', label: 'Track' },
		{ id: 'mechanical', label: 'Mechanical' }
	];

	// --- simulation state ---------------------------------------------------
	let sim: MarbleSim | null = null;
	let rapier: typeof import('@dimforge/rapier3d-compat').default | null = null;
	let simLoading = $state(false);
	let simPaused = $state(false);
	let ballMaterial = $state<BallMaterial>('plastic');
	// the ball in the sim follows the marble the run is built for, and can be made smaller
	let ballDia = $derived(layout.settings.ballDia);
	let autoRelease = $state(true);
	let releaseEvery = $state(2.5);
	let timeScale = $state(1);
	let driveRpm = $state(40);
	let releaseTimer = 0;
	let simStats = $state({ balls: 0, finished: 0, stuck: 0, best: 0, last: 0, time: 0 });
	let lastStatAt = 0;

	// --- export state -------------------------------------------------------
	const BEDS: { name: string; bed: [number, number, number]; exclude?: [number, number, number, number][] }[] = [
		{ name: 'Bambu X1 / P1 (256³)', bed: [256, 256, 256], exclude: BAMBU_X1_EXCLUDE },
		{ name: 'Bambu A1 (256³)', bed: [256, 256, 256] },
		{ name: 'Bambu A1 mini (180³)', bed: [180, 180, 180] },
		{ name: 'Prusa MK4 (250×210×220)', bed: [250, 210, 220] },
		{ name: 'Prusa MINI (180³)', bed: [180, 180, 180] },
		{ name: 'Ender 3 (220×220×250)', bed: [220, 220, 250] },
		{ name: 'Voron 350 (350³)', bed: [350, 350, 340] }
	];
	let bedIndex = $state(0);
	let printOpts = $state<PrintOptions>({ ...DEFAULT_PRINT, bed: [...DEFAULT_PRINT.bed] as [number, number, number], exclude: DEFAULT_PRINT.exclude?.map((r) => [...r] as [number, number, number, number]) });
	let exporting = $state(false);
	let exportProgress = $state({ done: 0, total: 1, label: '' });
	let exportResult = $state.raw<Extract<ExportMessage, { type: 'done' }> | null>(null);
	/** Bed the last export was packed for (the inputs may change after). */
	let exportBed = $state.raw<[number, number, number]>([256, 256, 256]);
	let exportExclude = $state.raw<[number, number, number, number][]>([]);
	let worker: Worker | null = null;

	function say(text: string, kind: 'info' | 'warn' = 'info') {
		message = text;
		messageKind = kind;
	}

	// ------------------------------------------------------------------------
	// layout changes

	function commit(next: Layout, record = true) {
		if (record) {
			undoStack.push(layout);
			if (undoStack.length > 200) undoStack.shift();
			redoStack = [];
		}
		layout = fitGrades(next);
		undoCount = undoStack.length;
		redoCount = redoStack.length;
		exportResult = null;
		scene?.setLayout(layout);
		store.autosave(layout);
		if (sim) rebuildSim();
		refreshCursor();
		updateGhost();
	}

	function undo() {
		const prev = undoStack.pop();
		if (!prev) return;
		redoStack.push(layout);
		commit(prev, false);
		undoCount = undoStack.length;
		redoCount = redoStack.length;
	}

	function redo() {
		const next = redoStack.pop();
		if (!next) return;
		undoStack.push(layout);
		commit(next, false);
		undoCount = undoStack.length;
		redoCount = redoStack.length;
	}

	/** Keep the cursor on a still-open exit. */
	function refreshCursor() {
		if (cursor && !connections(layout).openExits.some((e) => e.key === cursor!.key)) cursor = null;
		scene?.setCursor(cursor);
	}

	function setCursor(p: WorldPort | null) {
		cursor = p;
		scene?.setCursor(p);
		updateGhost();
	}

	function choosePart(id: string) {
		partId = id;
		syncConstructFrom(id);
		if (mode !== 'build') setMode('build');
		const def = PART_BY_ID[id];
		if (!def.entry) setCursor(null);
		updateGhost();
	}

	function updateGhost() {
		if (!scene) return;
		if (mode !== 'build') {
			ghost = null;
			scene.setGhost(null, false);
			scene.previewLift(null);
			return;
		}
		const def = PART_BY_ID[partId];
		let p: Placement | null = null;
		if (cursor && def.entry) {
			const pl = placementForExit(def, cursor);
			if (pl) p = { ...pl, part: def.id };
		} else if (hover?.cell) {
			p = { part: def.id, x: hover.cell[0], z: hover.cell[1], h: buildH, rot: buildRot };
		} else if (hover?.point) {
			p = { part: def.id, x: Math.floor(hover.point.x / 40), z: Math.floor(hover.point.z / 40), h: buildH, rot: buildRot };
		}
		if (!p) {
			ghost = null;
			scene.setGhost(null, false);
			scene.previewLift(null);
			return;
		}
		p = fitPart(layout, p);
		const c = checkPlacement(layout, p);
		// following a run into the floor: lift the run instead of refusing
		if (!c.ok && cursor && def.entry && floorShortfall(p) > 0) {
			const r = raiseToFit(layout, p, cursor.piece);
			if (r.ok) {
				const raised = fitPart(r.layout, { ...r.cand, part: def.id });
				ghost = { p: raised, ok: true, raise: { layout: r.layout, dh: r.dh } };
				scene.setGhost(raised, true, layout.settings);
				// show the run already lifted, so the preview joins it
				scene.previewLift(section(layout, [cursor.piece], 'run'), r.dh * HU);
				return;
			}
			scene.previewLift(null);
			ghost = { p, ok: false, reason: r.reason };
			scene.setGhost(p, false, layout.settings);
			return;
		}
		scene.previewLift(null);
		ghost = { p, ok: c.ok, reason: c.reason };
		scene.setGhost(p, c.ok, layout.settings);
	}

	/** The ghost as the variant fitted to the track it joins. */
	function fitPart(l: Layout, p: Placement): Placement {
		const f = fitGrades({ ...l, pieces: [...l.pieces, { ...p, uid: -1 }] });
		return { ...p, part: f.pieces[f.pieces.length - 1].part };
	}

	function placeGhost() {
		if (!ghost) return;
		if (!ghost.ok) {
			say(ghost.reason ?? 'Cannot place here', 'warn');
			return;
		}
		const raise = ghost.raise;
		const base = raise?.layout ?? layout;
		const uid = nextUid(base);
		const piece: PlacedPiece = { ...ghost.p, uid };
		const next = { ...base, pieces: [...base.pieces, piece] };
		const exits = connections(next).openExits.filter((e) => e.piece === uid);
		cursor = exits[0] ?? null;
		commit(next);
		if (cursor && follow) scene?.focus(cursor.pos);
		// a start piece is placed once; go on with track
		if (cursor && !PART_BY_ID[partId].entry) partId = constructedPart();
		if (cursor) updateGhost();
		const lifted = raise ? ` The run was raised ${mm(raise.dh * HU)} mm to make room.` : '';
		say(exits.length ? `${PART_BY_ID[piece.part].name} placed.${lifted} Pick the next piece.` : `${PART_BY_ID[piece.part].name} placed.${lifted}`);
	}

	function removePiece(uid: number) {
		const p = layout.pieces.find((x) => x.uid === uid);
		if (!p) return;
		// put the cursor back on whatever fed this piece
		const before = connections(layout);
		const feed = [...before.linked.values()].find((l) => l.to.piece === uid)?.from ?? null;
		const { layout: next, note } = afterDelete({ ...layout, pieces: layout.pieces.filter((x) => x.uid !== uid) });
		selection = selection.filter((u) => u !== uid);
		commit(next);
		// by piece and exit, not position: auto-bottom may have lowered it
		if (feed) setCursor(connections(layout).openExits.find((e) => e.piece === feed.piece && e.index === feed.index) ?? null);
		// the camera backs up the track with the cursor, as it follows it when building
		if (cursor && follow) scene?.focus(cursor.pos);
		if (cursor && !PART_BY_ID[partId].entry) {
			partId = constructedPart();
			updateGhost();
		}
		if (note) say(`${PART_BY_ID[p.part]?.name ?? 'Piece'} removed.${note}`);
	}

	function select(uids: number[]) {
		const have = new Set(layout.pieces.map((p) => p.uid));
		selection = [...new Set(uids)].filter((u) => have.has(u));
		scene?.setSelected(selection);
	}

	function removeLast() {
		if (selection.length) return removeSelection();
		const target = cursor ? cursor.piece : layout.pieces[layout.pieces.length - 1]?.uid;
		if (target !== undefined && target !== null) removePiece(target);
	}

	function removeSelection() {
		if (!selection.length) return;
		const gone = new Set(selection);
		const n = gone.size;
		select([]);
		const { layout: next, note } = afterDelete({ ...layout, pieces: layout.pieces.filter((p) => !gone.has(p.uid)) });
		commit(next);
		say(`${n} piece${n === 1 ? '' : 's'} removed.${note}`);
	}

	/** Move, raise or turn every selected piece together. Joints inside the
	 * section stay joined; joints to the rest of the run may come apart. */
	function transformSelection(m: GroupMove) {
		if (!selection.length) return;
		const moved = moveGroup(layout, selection, m);
		const c = checkGroup(layout, moved);
		if (!c.ok) return say(c.reason ?? 'No room', 'warn');
		const next = applyGroup(layout, moved);
		const broken = brokenJoints(layout, next);
		commit(next);
		if (broken) say(`${broken} joint${broken === 1 ? '' : 's'} at the edge of the selection no longer meet${broken === 1 ? 's' : ''}. Move the joined pieces too, or rebuild the gap.`, 'warn');
		else message = '';
	}

	// undo, redo and loading can remove selected pieces
	$effect(() => {
		const have = new Set(layout.pieces.map((p) => p.uid));
		untrack(() => {
			if (selection.some((u) => !have.has(u))) select(selection);
		});
	});

	const rotateSelected = (dir: 1 | -1) => transformSelection({ turn: dir });
	const nudgeSelected = (dx: number, dz: number, dh: number) => transformSelection({ dx, dz, dh });

	function growSelection(scope: 'run' | 'downstream') {
		if (!selection.length) return;
		select(section(layout, selection, scope));
	}

	function setMode(m: Mode) {
		if (m === mode) return;
		const wasSim = mode === 'sim';
		mode = m;
		if (m !== 'select') select([]);
		if (wasSim) stopSim();
		if (m === 'sim') startSim();
		if (m === 'export') exportResult = null;
		updateGhost();
		message = '';
	}

	function newLayout() {
		if (layout.pieces.length && !confirm('Start a new run? Unsaved changes in the current run are lost (it stays in undo).')) return;
		commit(emptyLayout());
		setCursor(null);
		partId = 'hopper';
		fileMenu = false;
	}

	function loadLayout(l: Layout, label: string) {
		commit(l);
		setCursor(null);
		scene?.frame(l);
		fileMenu = false;
		say(`Loaded “${label}”.`);
	}

	/** Print scale for the chosen marble: design mm to printed mm. */
	const scale = $derived(scaleOf(layout.settings));
	/** A design length as printed, mm, rounded for display. */
	function mm(v: number): number {
		return Math.round(v * scale * 10) / 10;
	}

	function setSettings(patch: Partial<Layout['settings']>) {
		commit({ ...layout, settings: { ...layout.settings, ...patch } });
	}

	// ------------------------------------------------------------------------
	// input

	let downAt: [number, number] | null = null;

	function onPointerDown(e: PointerEvent) {
		downAt = [e.clientX, e.clientY];
		// shift-drag in Edit draws a selection box (orbiting is off while shift is held)
		if (mode === 'select' && e.shiftKey && e.button === 0) {
			box = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
			canvas.setPointerCapture(e.pointerId);
		}
	}

	function onPointerMove(e: PointerEvent) {
		if (box) {
			box = { ...box, x1: e.clientX, y1: e.clientY };
			return;
		}
		if (!scene || mode !== 'build') return;
		hover = scene.pick(e.clientX, e.clientY, buildH);
		scene.highlightPort(hover?.kind === 'port' ? (hover.port?.key ?? null) : null);
		canvas.style.cursor = hover?.kind === 'port' || hover?.kind === 'ghost' ? 'pointer' : '';
		if (!cursor || !part.entry) updateGhost();
	}

	function onPointerUp(e: PointerEvent) {
		if (!scene || !downAt) return;
		const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
		downAt = null;
		if (box) {
			const b = box;
			box = null;
			if (moved > 6) {
				const hit = scene.piecesInRect(b.x0, b.y0, b.x1, b.y1);
				select([...selection, ...hit]);
				say(hit.length ? `${selection.length} piece${selection.length === 1 ? '' : 's'} selected.` : 'No pieces inside the box.');
				return;
			}
		}
		if (moved > 6 || e.button !== 0) return;
		const pick = scene.pick(e.clientX, e.clientY, buildH);
		if (mode === 'build') {
			if (pick?.kind === 'port' && pick.port) {
				setCursor(pick.port);
				say('Track end selected. Pick a piece to continue from here.');
				return;
			}
			if (cursor && part.entry) {
				// like RCT2: the flashing preview is built by clicking it (or Build / Enter)
				if (pick?.kind === 'ghost') placeGhost();
				return;
			}
			hover = pick;
			updateGhost();
			placeGhost();
		} else if (mode === 'select') {
			const uid = pick?.kind === 'piece' ? (pick.uid ?? null) : null;
			const now = performance.now();
			const double = uid !== null && lastClick.uid === uid && now - lastClick.t < 400;
			lastClick = { uid: uid ?? -1, t: now };
			if (uid === null) {
				if (!e.shiftKey) select([]);
			} else if (double) select(section(layout, [uid], 'run'));
			else if (e.shiftKey || e.metaKey || e.ctrlKey) select(selection.includes(uid) ? selection.filter((u) => u !== uid) : [...selection, uid]);
			else select([uid]);
		} else if (mode === 'sim' && sim && pick?.point) {
			sim.spawn({ ...BALL_PRESETS[ballMaterial], dia: ballDia }, [pick.point.x, pick.point.y + 40, pick.point.z]);
		}
	}

	// holding shift in Edit turns orbiting off so a drag draws a selection box instead
	function setShift(down: boolean) {
		if (scene) scene.controls.enabled = !(down && mode === 'select');
	}
	function onKeyUp(e: KeyboardEvent) {
		if (e.key === 'Shift') setShift(false);
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Shift') setShift(true);
		const t = e.target as HTMLElement;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
		const k = e.key;
		if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a' && mode === 'select') {
			e.preventDefault();
			select(layout.pieces.map((p) => p.uid));
			return;
		}
		if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') {
			e.preventDefault();
			redo();
			return;
		}
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (k === 'Escape') {
			if (cursor) setCursor(null);
			else if (selection.length) select([]);
			fileMenu = false;
		} else if (k === 'Backspace' || k === 'Delete') {
			e.preventDefault();
			removeLast();
		} else if (k === 'r' || k === 'R') {
			if (mode === 'select') rotateSelected(e.shiftKey ? -1 : 1);
			else {
				buildRot = (buildRot + (e.shiftKey ? 3 : 1)) % 4;
				updateGhost();
			}
		} else if (k === 'e' || k === 'E' || k === 'PageUp') {
			if (mode === 'select') nudgeSelected(0, 0, e.shiftKey ? 4 : 1);
			else {
				buildH += e.shiftKey ? 4 : 1;
				updateGhost();
			}
		} else if (k === 'q' || k === 'Q' || k === 'PageDown') {
			if (mode === 'select') nudgeSelected(0, 0, e.shiftKey ? -4 : -1);
			else {
				buildH = Math.max(MIN_PORT_H, buildH - (e.shiftKey ? 4 : 1));
				updateGhost();
			}
		} else if (k === 'Enter' && mode === 'build') placeGhost();
		else if (mode === 'build' && cursor && k === 'Tab') {
			e.preventDefault();
			cycleOpenEnd(e.shiftKey ? -1 : 1);
		} else if (mode === 'build' && cursor && (k === 'ArrowLeft' || k === 'ArrowRight')) {
			e.preventDefault();
			const i = Math.max(0, Math.min(2, DIRS.indexOf(dirSel) + (k === 'ArrowLeft' ? -1 : 1)));
			construct({ dir: DIRS[i], special: special && !SPECIALS.find((x) => x.key === special)?.sided ? null : special });
		} else if (mode === 'build' && cursor && (k === 'ArrowUp' || k === 'ArrowDown')) {
			e.preventDefault();
			if (dirSel === 'straight') {
				const i = Math.max(0, Math.min(SLOPES.length - 1, SLOPES.indexOf(slopeSel) + (k === 'ArrowDown' ? 1 : -1)));
				construct({ slope: SLOPES[i] });
			} else {
				const cs: Curve[] = ['tight', 'wide', 'banked'];
				const i = Math.max(0, Math.min(2, cs.indexOf(curveSel) + (k === 'ArrowDown' ? 1 : -1)));
				construct({ curve: cs[i] });
			}
		} else if (k === ' ') {
			e.preventDefault();
			if (mode === 'sim') simPaused = !simPaused;
			else setMode('sim');
		} else if (k === 'b' || k === 'B') setMode('build');
		else if (k === 'v' || k === 'V') setMode('select');
		else if (k === 'p' || k === 'P') setMode('sim');
		else if (mode === 'select' && k.startsWith('Arrow')) {
			e.preventDefault();
			nudgeSelected(k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0, k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0, 0);
		}
	}

	// ------------------------------------------------------------------------
	// simulation

	async function startSim() {
		if (!rapier) {
			simLoading = true;
			try {
				const mod = await import('@dimforge/rapier3d-compat');
				await mod.default.init();
				rapier = mod.default;
			} catch (err) {
				say('Physics failed to load: ' + (err instanceof Error ? err.message : String(err)), 'warn');
				simLoading = false;
				return;
			}
			simLoading = false;
		}
		if (mode !== 'sim' || destroyed) return;
		await rebuildSim();
		if (mode !== 'sim' || destroyed) return;
		releaseTimer = 0;
		if (!sim?.spawns.length) say('No start hopper: click on the track to drop a ball.', 'warn');
		else releaseBalls();
	}

	async function rebuildSim() {
		if (!rapier) return;
		const { MarbleSim } = await import('./lib/sim/physics');
		sim?.dispose();
		sim = new MarbleSim(rapier, layout);
		sim.opts.driveRpm = driveRpm;
		scene?.syncSim(null);
		simStats = { balls: 0, finished: 0, stuck: 0, best: 0, last: 0, time: 0 };
	}

	function stopSim() {
		sim?.dispose();
		sim = null;
		scene?.syncSim(null);
		scene?.setLayout(layout);
	}

	function releaseBalls() {
		sim?.spawnAtHoppers({ ...BALL_PRESETS[ballMaterial], dia: ballDia });
	}

	function chooseBall(m: BallMaterial) {
		ballMaterial = m;
		ballDia = layout.settings.ballDia;
	}


	function updateSimStats() {
		if (!sim) return;
		const done = sim.balls.filter((b) => b.finished !== null);
		const times = done.map((b) => b.finished! - b.born);
		simStats = {
			balls: sim.balls.length,
			finished: done.length,
			stuck: sim.balls.filter((b) => b.stuck).length,
			best: times.length ? Math.min(...times) : 0,
			last: times.length ? times[times.length - 1] : 0,
			time: sim.time
		};
		// tidy up: finished balls leave after a few seconds, cap the total
		for (const b of done) if (sim.time - b.finished! > 4) sim.removeBall(b);
		while (sim.balls.length > 60) sim.removeBall(sim.balls[0]);
	}

	// ------------------------------------------------------------------------
	// export

	function runExport() {
		if (!layout.pieces.length) return say('Nothing to export yet.', 'warn');
		exporting = true;
		exportResult = null;
		exportProgress = { done: 0, total: 1, label: 'Starting' };
		worker?.terminate();
		worker = new Worker(new URL('./lib/export/worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (e: MessageEvent<ExportMessage>) => {
			const m = e.data;
			if (m.type === 'progress') exportProgress = { done: m.done, total: m.total, label: m.label };
			else if (m.type === 'done') {
				exporting = false;
				exportResult = m;
				worker?.terminate();
				worker = null;
			} else {
				exporting = false;
				say('Export failed: ' + m.message, 'warn');
				worker?.terminate();
				worker = null;
			}
		};
		worker.onerror = (e) => {
			exporting = false;
			say('Export failed: ' + e.message, 'warn');
		};
		exportBed = [...printOpts.bed] as [number, number, number];
		exportExclude = $state.snapshot(printOpts.exclude) ?? [];
		worker.postMessage({ layout, opts: $state.snapshot(printOpts) });
	}

	const fileBase = $derived(layout.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'marble-run');

	function saveJson() {
		store.download(`${fileBase}.marblerun.json`, serialize(layout), 'application/json');
		fileMenu = false;
	}

	function importJson(e: Event) {
		const input = e.target as HTMLInputElement;
		const f = input.files?.[0];
		if (!f) return;
		f.text().then((t) => {
			try {
				loadLayout(deserialize(t), f.name);
			} catch (err) {
				say('Could not read that file: ' + (err instanceof Error ? err.message : String(err)), 'warn');
			}
			input.value = '';
		});
	}

	function saveSlot() {
		const name = (slotName || layout.name).trim();
		if (!name) return;
		const l = { ...layout, name };
		if (store.saveSlot(name, l)) {
			layout = l;
			store.autosave(l);
			slots = store.listSlots();
			say(`Saved “${name}” in this browser.`);
		} else say('This browser blocked local storage. Use “Download .json” instead.', 'warn');
	}

	// ------------------------------------------------------------------------
	// lifecycle

	onMount(() => {
		themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
		readTheme();
		themeQuery.addEventListener('change', readTheme);
		themeObserver = new MutationObserver(readTheme);
		themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
		(async () => {
			try {
				const mod = await import('./lib/editor/scene');
				if (destroyed) return;
				themes = mod.THEMES;
				scene = new mod.MarbleScene(canvas);
				scene.setTheme(themes[themeName]);
				scene.resize();
				resizeObserver = new ResizeObserver(() => scene?.resize());
				resizeObserver.observe(canvas);
				try {
					autoBottom = localStorage.getItem(AUTO_BOTTOM_KEY) !== '0';
				} catch {
					/* storage blocked: the default */
				}
				const saved = store.loadAutosave();
				const start = saved && saved.pieces.length ? saved : EXAMPLES[0].build();
				layout = fitGrades(start);
				scene.setLayout(layout);
				scene.frame(layout);
				slots = store.listSlots();
				if (!saved) store.autosave(layout);
				const firstOpen = connections(layout).openExits[0];
				partId = firstOpen ? 'straight' : 'hopper';
				if (firstOpen) setCursor(firstOpen);
				ready = true;
				say(saved ? 'Restored your last run.' : 'Loaded a starter run. Click a part, then click to place it.');
				let last = performance.now();
				const loop = (now: number) => {
					if (destroyed) return;
					const dt = Math.min(0.05, (now - last) / 1000);
					last = now;
					if (sim && !simPaused) {
						sim.opts.driveRpm = driveRpm;
						sim.advance(dt * timeScale);
						if (autoRelease && sim.spawns.length) {
							releaseTimer += dt * timeScale;
							if (releaseTimer >= releaseEvery) {
								releaseTimer = 0;
								releaseBalls();
							}
						}
						if (now - lastStatAt > 250) {
							lastStatAt = now;
							updateSimStats();
						}
					}
					if (sim) scene!.syncSim(sim);
					scene!.render();
					frameId = requestAnimationFrame(loop);
				};
				frameId = requestAnimationFrame(loop);
				generateThumbs();
			} catch (err) {
				initError = err instanceof Error ? err.message : String(err);
			}
		})();
	});

	let thumbRun = 0;
	function generateThumbs() {
		const run = ++thumbRun;
		const queue = [...PARTS];
		const next = () => {
			if (destroyed || !scene || run !== thumbRun) return;
			const p = queue.shift();
			if (!p) return;
			try {
				thumbs = { ...thumbs, [p.id]: scene.thumbnail(p.id, layout.settings) };
			} catch {
				/* thumbnail is optional */
			}
			setTimeout(next, 16);
		};
		setTimeout(next, 200);
	}

	onDestroy(() => {
		destroyed = true;
		if (!browser) return;
		themeObserver?.disconnect();
		themeQuery?.removeEventListener('change', readTheme);
		cancelAnimationFrame(frameId);
		resizeObserver?.disconnect();
		worker?.terminate();
		sim?.dispose();
		scene?.dispose();
	});

	$effect(() => {
		const sup = showSupports,
			plate = showPlate;
		if (!scene) return;
		scene.showSupports = sup;
		scene.showPlate = plate;
		untrack(() => scene?.setLayout(layout));
	});

	$effect(() => {
		const name = themeName;
		if (!scene || !themes[name]) return;
		scene.setTheme(themes[name]);
		// thumbnails are rendered in the current colours: redo them
		untrack(() => {
			if (ready) generateThumbs();
		});
	});


	// The interface accent is the filament colour of the track theme, darkened (or lightened on
	// dark) until it reads as text on the sheet, so selections match the plastic being drawn.
	function luminance(hex: string): number {
		const n = parseInt(hex.slice(1), 16);
		const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
			v /= 255;
			return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
	}
	function mixHex(a: string, b: string, t: number): string {
		const pa = parseInt(a.slice(1), 16),
			pb = parseInt(b.slice(1), 16);
		const ch = (sh: number) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
		return '#' + ((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0');
	}
	function readableAccent(track: string, onDark: boolean): string {
		const bg = luminance(onDark ? '#111111' : '#ffffff');
		const toward = onDark ? '#ffffff' : '#000000';
		for (let t = 0; t <= 1; t += 0.04) {
			const c = mixHex(track, toward, t);
			const l = luminance(c);
			if ((Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05) >= 4.5) return c;
		}
		return toward;
	}
	const accent = $derived(themes[themeName] ? readableAccent(themes[themeName].track, dark) : dark ? '#4fb3c9' : '#1b6c80');

	const partsByFamily = (f: Family): PartDef[] => PARTS.filter((p) => p.family === f);
	const fmt = (s: number) => (s ? s.toFixed(2) + ' s' : '–');
	const boxStyle = $derived.by(() => {
		if (!box || !canvas) return '';
		const r = canvas.getBoundingClientRect();
		const x = Math.min(box.x0, box.x1) - r.left,
			y = Math.min(box.y0, box.y1) - r.top;
		return `left:${x}px;top:${y}px;width:${Math.abs(box.x1 - box.x0)}px;height:${Math.abs(box.y1 - box.y0)}px`;
	});
	const selectedPieces = $derived(layout.pieces.filter((p) => selection.includes(p.uid)));
	const selectedPiece = $derived(selectedPieces.length === 1 ? selectedPieces[0] : null);
	const selBounds = $derived.by(() => {
		const ps = selectedPieces;
		if (!ps.length) return null;
		const hs = ps.map((p) => p.h);
		return { h0: Math.min(...hs), h1: Math.max(...hs) };
	});
	const kb = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' kB');
</script>

<SEO
	title="Marble Run Builder: design, simulate and 3D print marble runs | Karl Solgård"
	description="Build 3D marble runs from premade track pieces on a grid, simulate glass, steel, plastic, wood and rubber balls with real physics, and export split, print-ready parts as 3MF or STL with pillars, dovetail joints and baseplates."
	url="https://blog.solgard.solutions/demos/marble-run"
	type="website"
/>

<svelte:head>
	<title>Marble Run Builder</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
</svelte:head>

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onblur={() => setShift(false)} />

{#snippet icon(name: string)}
	<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
		{#if name === 'undo'}<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
		{:else if name === 'redo'}<path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
		{:else if name === 'file'}<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
		{:else if name === 'sun'}<circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
		{:else if name === 'moon'}<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />
		{:else if name === 'x'}<path d="M6 6l12 12M18 6 6 18" />
		{:else if name === 'rot-l'}<path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />
		{:else if name === 'rot-r'}<path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" />
		{/if}
	</svg>
{/snippet}

<div class="app" class:dark style={`--accent:${accent}`}>
	<header class="top">
		<div class="brand">
			<!-- the mark: a marble resting in a U-channel -->
			<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v2a9 9 0 0 0 18 0v-2" /><circle cx="12" cy="10.5" r="4.5" /></svg>
			<h1>Marble run builder</h1>
		</div>
		<div class="tabs" role="tablist" aria-label="Mode">
			{#each [['build', 'Build', 'B'], ['select', 'Edit', 'V'], ['sim', 'Simulate', 'P'], ['export', 'Print', '']] as [m, label, key] (m)}
				<button role="tab" aria-selected={mode === m} class:active={mode === m} onclick={() => setMode(m as Mode)} title={key ? `${label} (${key})` : label}>{label}</button>
			{/each}
		</div>
		<input class="run-name" value={layout.name} onchange={(e) => commit({ ...layout, name: (e.target as HTMLInputElement).value || 'Untitled run' })} aria-label="Run name" />
		<div class="actions">
			<button class="icon-btn" onclick={undo} disabled={!undoCount} title="Undo (Ctrl+Z)" aria-label="Undo">{@render icon('undo')}</button>
			<button class="icon-btn" onclick={redo} disabled={!redoCount} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">{@render icon('redo')}</button>
			<span class="divider" aria-hidden="true"></span>
			<button class="icon-btn" onclick={toggleDark} aria-pressed={dark} title={dark ? 'Light theme' : 'Dark theme'} aria-label="Dark theme">{@render icon(dark ? 'sun' : 'moon')}</button>
			<button class="btn file-toggle" onclick={() => (fileMenu = !fileMenu)} aria-expanded={fileMenu}>{@render icon('file')}File</button>
		</div>

		{#if fileMenu}
			<div class="file-menu">
				<label class="field">Run name
					<input class="text" value={layout.name} onchange={(e) => commit({ ...layout, name: (e.target as HTMLInputElement).value || 'Untitled run' })} />
				</label>
				<div class="row wrap">
					<button class="btn" onclick={newLayout}>New</button>
					<button class="btn" onclick={saveJson}>Download .json</button>
					<label class="btn file-btn">Open .json<input type="file" accept=".json,application/json" onchange={importJson} hidden /></label>
				</div>
				<h3 class="group">Examples</h3>
				<div class="row wrap">
					{#each EXAMPLES as ex (ex.name)}
						<button class="btn" title={ex.description} onclick={() => loadLayout(ex.build(), ex.name)}>{ex.name}</button>
					{/each}
				</div>
				<h3 class="group">Saved in this browser</h3>
				<div class="row">
					<input class="text" placeholder={layout.name} bind:value={slotName} aria-label="Save name" />
					<button class="btn" onclick={saveSlot}>Save</button>
				</div>
				{#each slots as s (s.name)}
					<div class="slot">
						<button class="link" onclick={() => { const l = store.loadSlot(s.name); if (l) loadLayout(l, s.name); }}>{s.name}</button>
						<span class="muted">{s.pieces} pieces · {new Date(s.saved).toLocaleDateString()}</span>
						<button class="icon-btn small" title="Delete" aria-label={`Delete ${s.name}`} onclick={() => { if (confirm(`Delete “${s.name}”?`)) { store.deleteSlot(s.name); slots = store.listSlots(); } }}>{@render icon('x')}</button>
					</div>
				{:else}
					<p class="muted small">Nothing saved yet. Your current run is autosaved.</p>
				{/each}
			</div>
		{/if}
	</header>

	<aside class="side" aria-label="Marble run tools">
		{#if mode === 'build'}
			{#if cursor}
				<section class="card construct">
					<div class="card-head">
						<h2>Next piece</h2>
						<span class="muted small">{openExits.length > 1 ? `end ${openExits.findIndex((e) => e.key === cursor?.key) + 1} of ${openExits.length}` : ''}</span>
					</div>
					{#if openExits.length > 1}
						<div class="ends" role="group" aria-label="Open track ends">
							{#each openExits as e, i (e.key)}
								<button class="end" class:on={cursor?.key === e.key} onclick={() => pickEnd(e)} onpointerenter={() => scene?.highlightPort(e.key)} onpointerleave={() => scene?.highlightPort(null)} title="Continue from this end">
									<span class="end-n">{i + 1}</span>{endLabel(e)}
								</button>
							{/each}
						</div>
					{/if}
					<div class="seg" role="group" aria-label="Direction">
						<button class="seg-btn" class:on={dirSel === 'left'} onclick={() => construct({ dir: 'left', special: special && !SPECIALS.find((x) => x.key === special)?.sided ? null : special })} title="Turn left (←)">
							<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 20v-7a4 4 0 0 0-4-4H6m4-4-4 4 4 4" /></svg>Left
						</button>
						<button class="seg-btn" class:on={dirSel === 'straight' && !special} onclick={() => construct({ dir: 'straight', special: null })} title="Straight">
							<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V5m-5 5 5-5 5 5" /></svg>Straight
						</button>
						<button class="seg-btn" class:on={dirSel === 'right'} onclick={() => construct({ dir: 'right', special: special && !SPECIALS.find((x) => x.key === special)?.sided ? null : special })} title="Turn right (→)">
							<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20v-7a4 4 0 0 1 4-4h7m-4-4 4 4-4 4" /></svg>Right
						</button>
					</div>
					{#if !special}
						{#if dirSel === 'straight'}
							<div class="seg" role="group" aria-label="Slope">
								{#each [['level', 'Level', 'No drop'], ['flat', 'Gentle', '1 step'], ['slope', 'Slope', '3 steps'], ['steep', 'Steep', '7 steps'], ['long', 'Long', '2 tiles']] as [k, label, tip] (k)}
									<button class="seg-btn" class:on={slopeSel === k} onclick={() => construct({ slope: k as Slope })} title={`${tip} (↑↓)`}>
										<svg viewBox="0 0 24 24" aria-hidden="true"><path d={k === 'level' ? 'M3 14h18' : k === 'flat' ? 'M3 13l18 3' : k === 'slope' ? 'M3 8l18 9' : k === 'steep' ? 'M5 4c4 0 6 16 14 16' : 'M2 9l20 7'} /></svg>{label}
									</button>
								{/each}
							</div>
						{:else}
							<div class="seg" role="group" aria-label="Curve">
								{#each [['tight', 'Tight'], ['wide', 'Wide'], ['banked', 'Banked']] as [k, label] (k)}
									<button class="seg-btn text-only" class:on={curveSel === k} onclick={() => construct({ curve: k as Curve })} title="Curve size (↑↓)">{label}</button>
								{/each}
							</div>
						{/if}
					{/if}
					<div class="specs">
						{#each SPECIALS as sp (sp.key)}
							<button class="spec" class:on={special === sp.key} title={sp.tip} onclick={() => construct({ special: special === sp.key ? null : sp.key })}>{sp.label}</button>
						{/each}
					</div>
					<p class="c-preview" class:bad={ghost && !ghost.ok}>
						{#if ghost}
							<b>{PART_BY_ID[ghost.p.part]?.name}</b>
							{#if ghost.ok && ghost.raise}
								<span class="muted">· raises the run {mm(ghost.raise.dh * HU)} mm to clear the floor</span>
							{:else if ghost.ok}
								<span class="muted">· {(() => { const ex = PART_BY_ID[ghost.p.part]?.exits[0]; return ex ? (ex.h > 0 ? `up ${ex.h}` : ex.h < 0 ? `down ${-ex.h}` : 'level') + ` → height ${ghost.p.h + ex.h}` : 'end of the line'; })()}</span>
							{:else}
								<span>· {ghost.reason}</span>
							{/if}
						{/if}
					</p>
					<div class="row">
						<button class="btn primary grow" onclick={placeGhost} disabled={!ghost?.ok} title="Build (Enter, or click the flashing preview)">Build</button>
						<button class="btn danger" onclick={removeLast} disabled={!layout.pieces.length} title="Remove the last piece (Backspace)">Demolish</button>
					</div>
					<div class="c-foot">
						<span class="keys-inline"><kbd>←</kbd><kbd>→</kbd> turn · <kbd>↑</kbd><kbd>↓</kbd> slope · <kbd>Enter</kbd> build · <kbd>Tab</kbd> next end</span>
						<span class="c-links">
							<label class="check"><input type="checkbox" bind:checked={follow} /> Follow</label>
							<label class="check" title="After a delete, lower what's left as far as it goes, so the pillars are as short as they can be"><input type="checkbox" checked={autoBottom} onchange={(e) => setAutoBottom(e.currentTarget.checked)} /> Auto-bottom</label>
							<button class="link" onclick={() => setCursor(null)}>Place freely</button>
						</span>
					</div>
				</section>
			{:else}
				<section class="card">
					<div class="card-head"><h2>Place freely</h2><span class="muted small tnum">height {buildH} · {mm(buildH * HU)} mm</span></div>
					<p class="note"><kbd>E</kbd> up · <kbd>Q</kbd> down · <kbd>R</kbd> rotate · click the grid to place.</p>
					{#if openExits.length === 1}
						<button class="btn" onclick={() => pickEnd(openExits[0])}>Continue the open track end</button>
					{:else if openExits.length > 1}
						<p class="note">Or continue from an open end:</p>
						<div class="ends" role="group" aria-label="Open track ends">
							{#each openExits as e, i (e.key)}
								<button class="end" onclick={() => pickEnd(e)} onpointerenter={() => scene?.highlightPort(e.key)} onpointerleave={() => scene?.highlightPort(null)} title="Continue from this end">
									<span class="end-n">{i + 1}</span>{endLabel(e)}
								</button>
							{/each}
						</div>
					{/if}
				</section>
			{/if}
			<h2 class="side-title">Parts</h2>
			{#each FAMILIES as fam (fam.id)}
				<h3 class="group">{fam.label}</h3>
				<div class="palette">
					{#each partsByFamily(fam.id) as p (p.id)}
						<button class="part" class:active={partId === p.id} onclick={() => choosePart(p.id)} title={p.description}>
							{#if thumbs[p.id]}
								<img src={thumbs[p.id]} alt="" width="52" height="52" />
							{:else}
								<span class="ph" aria-hidden="true"></span>
							{/if}
							<span class="pname">{p.name}</span>
						</button>
					{/each}
				</div>
			{/each}
			<p class="note">{part.description}</p>
			<div class="row wrap">
				<button class="btn danger" onclick={removeLast} disabled={!layout.pieces.length} title="Delete last / selected (Backspace)">Delete last</button>
				{#if openExits.length}
					<button class="btn" onclick={() => cycleOpenEnd(1)} title="Jump to the next open track end (Tab)">Next open end</button>
				{/if}
			</div>
		{:else if mode === 'select'}
			{#if selectedPieces.length}
				<section class="card">
					<div class="card-head">
						<h2>{selectedPiece ? PART_BY_ID[selectedPiece.part]?.name : `${selectedPieces.length} pieces`}</h2>
						<button class="link" onclick={() => select([])}>Clear</button>
					</div>
					<dl class="kv">
						{#if selectedPiece}
							<dt>Cell</dt><dd>{selectedPiece.x}, {selectedPiece.z}</dd>
							<dt>Height</dt><dd>{selectedPiece.h} <span class="unit">· {mm(selectedPiece.h * HU)} mm</span></dd>
							<dt>Rotation</dt><dd>{selectedPiece.rot * 90}°</dd>
						{:else if selBounds}
							<dt>Height</dt><dd>{selBounds.h0 === selBounds.h1 ? selBounds.h0 : `${selBounds.h0}–${selBounds.h1}`} <span class="unit">· {mm(selBounds.h0 * HU)}{selBounds.h0 === selBounds.h1 ? '' : `–${mm(selBounds.h1 * HU)}`} mm</span></dd>
						{/if}
					</dl>
					<div class="row">
						<button class="btn grow" onclick={() => nudgeSelected(0, 0, 1)} title="Raise one step, {mm(HU)} mm (E)">Raise</button>
						<button class="btn grow" onclick={() => nudgeSelected(0, 0, -1)} title="Lower one step, {mm(HU)} mm (Q)">Lower</button>
						<button class="btn grow" onclick={() => nudgeSelected(0, 0, 4)} title="Raise four steps, {mm(4 * HU)} mm (Shift+E)">+4 steps</button>
					</div>
					<div class="row">
						<button class="btn grow" onclick={() => rotateSelected(-1)} title="Turn left (Shift+R)">{@render icon('rot-l')}Turn</button>
						<button class="btn grow" onclick={() => rotateSelected(1)} title="Turn right (R)">{@render icon('rot-r')}Turn</button>
					</div>
					<div class="row" role="group" aria-label="Move">
						<button class="btn sq grow" onclick={() => nudgeSelected(-1, 0, 0)} aria-label="Move west">←</button>
						<button class="btn sq grow" onclick={() => nudgeSelected(0, -1, 0)} aria-label="Move north">↑</button>
						<button class="btn sq grow" onclick={() => nudgeSelected(0, 1, 0)} aria-label="Move south">↓</button>
						<button class="btn sq grow" onclick={() => nudgeSelected(1, 0, 0)} aria-label="Move east">→</button>
					</div>
					<h3 class="group">Grow the selection</h3>
					<div class="row wrap">
						<button class="btn" onclick={() => growSelection('downstream')} title="Add every piece the ball reaches after the selection">From here on</button>
						<button class="btn" onclick={() => growSelection('run')} title="Add every piece joined to the selection (or double-click a piece)">Whole run</button>
						<button class="btn" onclick={() => select(layout.pieces.map((p) => p.uid))} title="Select every piece (Ctrl+A)">All</button>
					</div>
					<div class="row wrap">
						<button class="btn danger" onclick={removeSelection}>Delete {selectedPieces.length === 1 ? 'piece' : `${selectedPieces.length} pieces`}</button>
						<label class="check" title="After a delete, lower what's left as far as it goes, so the pillars are as short as they can be"><input type="checkbox" checked={autoBottom} onchange={(e) => setAutoBottom(e.currentTarget.checked)} /> Auto-bottom</label>
					</div>
				</section>
			{:else}
				<p class="note">Click a piece to select it. <b>Shift-click</b> adds or removes pieces, <b>shift-drag</b> draws a box, and <b>double-click</b> picks the whole run. Then raise, turn or move them together: <kbd>E</kbd> up, <kbd>Q</kbd> down, <kbd>R</kbd> turn, arrow keys move.</p>
			{/if}
			<h2 class="side-title">Marble size</h2>
			<div class="seg seg-grid" role="group" aria-label="Marble size">
				{#each MARBLE_SIZES as m (m.dia)}
					<button class="seg-btn text-only size-btn" class:on={layout.settings.ballDia === m.dia} aria-pressed={layout.settings.ballDia === m.dia} onclick={() => setSettings({ ballDia: m.dia })}>
						<span class="tnum">{m.dia} mm</span><span class="sub">{m.name}</span>
					</button>
				{/each}
			</div>
			<label class="slider">Custom <span class="val">{layout.settings.ballDia} mm</span>
				<input type="range" min="10" max="25" step="0.1" value={layout.settings.ballDia} onchange={(e) => setSettings({ ballDia: +(e.target as HTMLInputElement).value })} />
			</label>
			<p class="note">Every part, pillar and plate scales with the marble: prints at {Math.round(scale * 100)}%, a tile is {mm(TILE)} mm. Tolerances stay as set.</p>
			<h2 class="side-title">Fit</h2>
			<label class="slider">Print tolerance for joints, pegs and pins <span class="val">{layout.settings.tol.toFixed(2)} mm</span>
				<input type="range" min="0" max="0.6" step="0.05" value={layout.settings.tol} onchange={(e) => setSettings({ tol: +(e.target as HTMLInputElement).value })} />
			</label>
			<h2 class="side-title">View</h2>
			<label class="check"><input type="checkbox" bind:checked={showSupports} /> Pillars</label>
			<label class="check"><input type="checkbox" bind:checked={showPlate} /> Baseplate</label>
			<label class="field">Filament colours
				<select class="select" bind:value={themeName}>
					{#each Object.keys(themes) as t (t)}<option value={t}>{t[0].toUpperCase() + t.slice(1)}</option>{/each}
				</select>
			</label>
		{:else if mode === 'sim'}
			{#if simLoading}
				<p class="note">Loading physics…</p>
			{/if}
			<h2 class="side-title">Ball</h2>
			<div class="seg seg-grid" role="group" aria-label="Ball material">
				{#each Object.keys(BALL_INFO) as BallMaterial[] as m (m)}
					<button class="seg-btn text-only" class:on={ballMaterial === m} aria-pressed={ballMaterial === m} onclick={() => chooseBall(m)}>{BALL_INFO[m].name}</button>
				{/each}
			</div>
			<label class="slider">Diameter <span class="val">{ballDia} mm</span>
				<input type="range" min={Math.round(layout.settings.ballDia * 0.5)} max={layout.settings.ballDia} step="0.1" bind:value={ballDia} />
			</label>
			<p class="note">
				{BALL_INFO[ballMaterial].about} {(BALL_PRESETS[ballMaterial].density / 1000).toFixed(2)} g/cm³.
				Mass {((Math.PI / 6) * (ballDia / 10) ** 3 * BALL_PRESETS[ballMaterial].density / 1000).toFixed(1)} g.
			</p>
			<div class="row wrap">
				<button class="btn primary" onclick={releaseBalls}>Release</button>
				<button class="btn" onclick={() => (simPaused = !simPaused)}>{simPaused ? 'Resume' : 'Pause'}</button>
				<button class="btn" onclick={() => { sim?.clearBalls(); updateSimStats(); }}>Clear balls</button>
				<button class="btn" onclick={rebuildSim}>Reset</button>
			</div>
			<label class="check"><input type="checkbox" bind:checked={autoRelease} /> Release every <input class="num" type="number" min="0.5" max="20" step="0.5" bind:value={releaseEvery} aria-label="Seconds between releases" /> s</label>
			<label class="slider">Speed <span class="val">{timeScale}×</span>
				<input type="range" min="0.1" max="2" step="0.05" bind:value={timeScale} />
			</label>
			<label class="slider">Lift drive <span class="val">{driveRpm} rpm</span>
				<input type="range" min="5" max="90" step="1" bind:value={driveRpm} />
			</label>
			<h2 class="side-title">This run</h2>
			<dl class="kv">
				<dt>Balls rolling</dt><dd>{simStats.balls}</dd>
				<dt>Reached the end</dt><dd>{simStats.finished}</dd>
				<dt>Stuck</dt><dd class:warn={simStats.stuck > 0}>{simStats.stuck}</dd>
				<dt>Fastest run</dt><dd>{fmt(simStats.best)}</dd>
				<dt>Last run</dt><dd>{fmt(simStats.last)}</dd>
				<dt>Simulated time</dt><dd>{simStats.time.toFixed(1)} s</dd>
			</dl>
			<p class="note">Click anywhere on the track to drop a ball there. Stuck balls turn amber.</p>
		{:else if mode === 'export'}
			<h2 class="side-title">Printer</h2>
			<label class="field">Bed
				<select class="select" bind:value={bedIndex} onchange={() => {
						printOpts.bed = [...BEDS[bedIndex].bed] as [number, number, number];
						printOpts.exclude = BEDS[bedIndex].exclude?.map((r) => [...r] as [number, number, number, number]) ?? [];
					}}>
					{#each BEDS as b, i (b.name)}<option value={i}>{b.name}</option>{/each}
				</select>
			</label>
			<div class="row">
				<label class="mini">X<input class="num" type="number" min="60" max="600" bind:value={printOpts.bed[0]} /></label>
				<label class="mini">Y<input class="num" type="number" min="60" max="600" bind:value={printOpts.bed[1]} /></label>
				<label class="mini">Z<input class="num" type="number" min="60" max="600" bind:value={printOpts.bed[2]} /></label>
				<span class="muted small">mm</span>
			</div>
			<label class="field">Detail
				<select class="select" bind:value={printOpts.resolution}>
					<option value={0.8}>Draft: 0.8 mm voxels, small files</option>
					<option value={0.6}>Normal: 0.6 mm</option>
					<option value={0.45}>Fine: 0.45 mm, slow</option>
				</select>
			</label>
			<h2 class="side-title">Include</h2>
			<label class="check"><input type="checkbox" bind:checked={printOpts.parts} /> Track and mechanism parts</label>
			<label class="check"><input type="checkbox" bind:checked={printOpts.pillars} /> Pillars</label>
			<label class="check"><input type="checkbox" bind:checked={printOpts.baseplate} /> Baseplate, split to fit the bed</label>
			<button class="btn primary" onclick={runExport} disabled={exporting}>{exporting ? 'Building…' : 'Build print files'}</button>
			{#if exporting}
				<div class="progress"><div class="bar" style={`width:${Math.round((exportProgress.done / Math.max(1, exportProgress.total)) * 100)}%`}></div></div>
				<p class="muted small">{exportProgress.label}</p>
			{/if}
			{#if exportResult}
				<dl class="kv">
					<dt>Objects</dt><dd>{exportResult.objects}</dd>
					<dt>Plates</dt><dd>{exportResult.plates.length}</dd>
					<dt>Filament</dt><dd>≈ {Math.round(exportResult.plates.reduce((a, p) => a + p.grams, 0))} g</dd>
					<dt>Triangles</dt><dd>{(exportResult.triangles / 1000).toFixed(0)}k</dd>
				</dl>
				{#each exportResult.warnings as w (w)}<p class="inline-warning">{w}</p>{/each}
				<div class="downloads">
					<button class="btn" onclick={() => store.download(`${fileBase}.3mf`, exportResult!.all3mf, 'model/3mf')}>3MF, all plates <span class="unit">{kb(exportResult.all3mf.length)}</span></button>
					<button class="btn" onclick={() => store.download(`${fileBase}-plates.zip`, exportResult!.plates3mf, 'application/zip')}>3MF per plate, zip <span class="unit">{kb(exportResult.plates3mf.length)}</span></button>
					<button class="btn" onclick={() => store.download(`${fileBase}-stl.zip`, exportResult!.stlZip, 'application/zip')}>STL files, zip <span class="unit">{kb(exportResult.stlZip.length)}</span></button>
				</div>
				<h2 class="side-title">Recommended plates</h2>
				<p class="note">Parts that need the same slicer settings share a plate, so each plate slices with one profile and no supports unless it says so. Print in order: baseplate first.</p>
				<ol class="plates">
					{#each exportResult.plates as p, i (i)}
						{@const [bw, bd] = exportBed}
						<li class="plate-card" class:special={p.settings !== 'plain'}>
							<svg class="plate-svg" viewBox={`-2 -2 ${bw + 4} ${bd + 4}`} role="img" aria-label={`Plate ${i + 1} layout`}>
								<rect class="bed" x="0" y="0" width={bw} height={bd} rx="4" />
								{#each exportExclude as [ex0, ey0, ex1, ey1], k (k)}<rect class="excl" x={ex0} y={bd - ey1} width={ex1 - ex0} height={ey1 - ey0}><title>Printer keeps this corner clear</title></rect>{/each}
								{#each p.items as it, k (k)}
									{@const u = exportResult.units[it.unit]}
									{@const w = it.rotated ? u.size[1] : u.size[0]}
									{@const d = it.rotated ? u.size[0] : u.size[1]}
									<rect class={`it ${u.kind}`} x={it.x} y={bd - it.y - d} width={w} height={d} rx="1.5"><title>{u.name}</title></rect>
								{/each}
							</svg>
							<div class="plate-body">
								<b>Plate {i + 1}: {p.title}</b>
								<div class="muted small tnum">{p.items.length} part{p.items.length === 1 ? '' : 's'} · {Math.round(p.height)} mm tall · ≈ {Math.round(p.grams)} g · {Math.round(p.fill * 100)}% of the bed</div>
								{#if p.settings !== 'plain'}<div class="r-risk">{p.advice}</div>{/if}
							</div>
							<details class="plate-contents small">
								<summary>What's on it</summary>
								<ul class="parts-list">{#each p.contents as c (c.name)}<li><b class="tnum">{c.count}×</b> {c.name}</li>{/each}</ul>
							</details>
							<button class="btn plate-dl" onclick={() => store.download(`${fileBase}-${p.file}`, exportResult!.plateFiles[i], 'model/3mf')}>Download plate {i + 1} <span class="unit">{kb(exportResult.plateFiles[i].length)}</span></button>
						</li>
					{/each}
				</ol>
				<h2 class="side-title">Print check</h2>
				{@const risky = exportResult.units.filter((u) => u.risks.length)}
				<p class="note">
					{exportResult.units.length - risky.length} of {exportResult.units.length} shapes print with no support and a steady footprint.
					{risky.length ? 'Watch the ones marked below.' : ''}
				</p>
				<ul class="report">
					{#each [...exportResult.units].sort((a, b) => b.risks.length - a.risks.length) as u, i (i)}
						<li class:risky={u.risks.length}>
							<div class="r-head"><span><b class="tnum">{u.count}×</b> {u.name}</span><span class="muted small tnum">{u.size.map((v) => v.toFixed(0)).join(' × ')} mm</span></div>
							<div class="muted small">
								{u.note} · {Math.round(u.stats.height)} mm tall · {Math.round(u.stats.bed)} mm² on the bed{u.stats.overhang > 20 ? ` · ${Math.round(u.stats.overhang)} mm² overhang` : ''}
							</div>
							{#each u.risks as r (r)}<div class="r-risk">{r}</div>{/each}
						</li>
					{/each}
				</ul>
				{#if exportResult.notes.length}
					<h2 class="side-title">Assembly</h2>
					<ul class="parts-list">
						{#each exportResult.notes as n (n)}<li>{n}</li>{/each}
					</ul>
				{/if}
			{/if}
			<p class="note">
				Track pieces print channel-up on a flat base and join with a dovetail: lower each piece so the slot under its entry drops over the tab under the previous exit.
				Pillars print lying down and plug into the baseplate and into the socket under each piece. Helices, hoppers and the lift may need support: see the check above.
			</p>
		{/if}

		{#if mode !== 'sim' && mode !== 'export' && issues.length}
			<details class="issues">
				<summary>{issues.length} note{issues.length === 1 ? '' : 's'} about this run</summary>
				<ul>
					{#each issues.slice(0, 12) as i, n (n)}<li class={i.level}>{i.message}</li>{/each}
				</ul>
			</details>
		{/if}
	</aside>

	<main class="sheet">
		<canvas
			bind:this={canvas}
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerUp}
			aria-label="Marble run 3D view"
		></canvas>
		{#if !ready && !initError}
			<div class="loading">Loading the editor…</div>
		{/if}
		{#if initError}
			<div class="notice">Could not start the 3D view: {initError}</div>
		{/if}
		{#if message}
			<div class="toast" class:warn={messageKind === 'warn'} role="status">
				{message}
				<button class="toast-x" onclick={() => (message = '')} aria-label="Dismiss">{@render icon('x')}</button>
			</div>
		{/if}
		{#if box}
			<div class="select-box" style={boxStyle}></div>
		{/if}
		<div class="view-keys" aria-hidden="true">
			Drag to orbit · right-drag to pan · scroll to zoom · <kbd>B</kbd> build · <kbd>V</kbd> edit · <kbd>Space</kbd> simulate
		</div>
	</main>
</div>

<style>
	:global(body) {
		margin: 0;
		overflow: hidden;
	}
	:global(div.container) {
		max-width: none;
		width: 100%;
		padding: 0;
		margin: 0;
	}
	:global(.site-header) {
		display: none;
	}

	/* Framed sheet: one tinted L-frame (top bar + sidebar, no rule between them) and the 3D view
	   on a sheet inset 8px from the right and bottom, 16px corners, 1px edge, no shadow.
	   Grid: 288px sidebar + 1fr sheet; 48px top bar + 1fr. */
	.app {
		--ground: #f9fbfc;
		--surface: #ffffff;
		--raised: #f1f3f5;
		--active: #e6e9ec;
		--seg-on: #ffffff;
		--border: #e8eaec;
		--control: #cdced1;
		--text: #131416;
		--muted: #5d5f60;
		--primary: #1d1f20;
		--primary-ink: #ffffff;
		--negative: #c4242a;
		--warning: #92400e;
		--pill-warn-bg: #fffbeb;
		--well: #eef1f4;
		--side: 288px;
		--inset: 8px;
		position: fixed;
		inset: 0;
		display: grid;
		grid-template-columns: var(--side) minmax(0, 1fr);
		grid-template-rows: 48px minmax(0, 1fr);
		grid-template-areas: 'top top' 'side sheet';
		background: var(--ground);
		color: var(--text);
		font-family: 'IBM Plex Sans', Inter, system-ui, sans-serif;
		font-size: 14px;
		line-height: 20px;
	}
	.app.dark {
		--ground: #0b0c0e;
		--surface: #141518;
		--raised: #1b1c20;
		--active: #26282d;
		--seg-on: #2c2e34;
		--border: #24262b;
		--control: #3f4248;
		--text: #f1f2f3;
		--muted: #a8acb2;
		--primary: #f1f2f3;
		--primary-ink: #111214;
		--negative: #f2716b;
		--warning: #e9a94f;
		--pill-warn-bg: #2a2013;
		--well: #141518;
	}
	.app :where(button, input, select) {
		font-family: inherit;
	}

	/* --- top bar ---------------------------------------------------------- */
	.top {
		grid-area: top;
		position: relative;
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 0 var(--inset) 0 16px;
		min-width: 0;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
		/* the tabs start on the sheet's left edge: sidebar minus the bar's padding and gap */
		width: calc(var(--side) - 36px);
	}
	.mark {
		width: 22px;
		height: 22px;
		fill: none;
		stroke: var(--accent);
		stroke-width: 2;
		stroke-linecap: round;
	}
	.mark circle {
		fill: var(--accent);
		stroke: none;
	}
	h1 {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
		line-height: 20px;
		white-space: nowrap;
	}
	.run-name {
		margin-left: auto;
		width: 180px;
		text-align: right;
		height: 30px;
		padding: 0 8px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--muted);
		font-size: 14px;
	}
	.run-name:hover,
	.run-name:focus {
		border-color: var(--control);
		background: var(--surface);
		color: var(--text);
	}
	.tabs {
		display: flex;
		align-self: stretch;
		gap: 4px;
	}
	.tabs button {
		padding: 0 10px;
		border: none;
		border-bottom: 2px solid transparent;
		background: none;
		color: var(--muted);
		font-size: 14px;
		cursor: pointer;
	}
	.tabs button:hover {
		color: var(--text);
	}
	.tabs button.active {
		border-bottom-color: var(--accent);
		color: var(--text);
		font-weight: 600;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.tabs + .actions {
		margin-left: auto;
	}
	.divider {
		width: 1px;
		height: 20px;
		margin: 0 6px;
		background: var(--border);
	}
	.ico {
		width: 16px;
		height: 16px;
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.icon-btn {
		display: inline-grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border: none;
		border-radius: 6px;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.icon-btn.small {
		width: 24px;
		height: 24px;
	}
	.icon-btn:hover:not(:disabled) {
		background: var(--active);
		color: var(--text);
	}
	.icon-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.file-toggle {
		margin-left: 4px;
	}
	.file-menu {
		position: absolute;
		top: 44px;
		right: var(--inset);
		z-index: 30;
		width: 340px;
		max-width: calc(100vw - 16px);
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface);
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14); /* taste-skill-ignore: a menu floats */
	}

	/* --- sidebar ---------------------------------------------------------- */
	.side {
		grid-area: side;
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 16px 24px;
	}
	.side-title {
		margin: 12px 0 0;
		font-size: 14px;
		font-weight: 600;
	}
	.group {
		margin: 4px 0 -4px;
		font-size: 13px;
		font-weight: 500;
		color: var(--muted);
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface);
	}
	.card-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
	}
	h2 {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
	}
	.note,
	.c-preview {
		margin: 0;
		font-size: 13px;
		line-height: 19px;
		color: var(--muted);
	}
	.c-preview {
		min-height: 19px;
		color: var(--text);
	}
	.c-preview.bad {
		color: var(--negative);
	}
	.muted {
		color: var(--muted);
	}
	.small {
		margin: 0;
		font-size: 13px;
	}
	.tnum,
	.val,
	.kv dd {
		font-variant-numeric: tabular-nums;
	}

	/* segmented control: grey track, the chosen option as a raised pill */
	.seg {
		display: flex;
		gap: 2px;
		padding: 3px;
		border-radius: 8px;
		background: var(--raised);
	}
	.seg-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
	}
	.seg-btn {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		min-width: 0;
		padding: 6px 2px 5px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: none;
		color: var(--muted);
		font-size: 13px;
		line-height: 16px;
		cursor: pointer;
	}
	.seg-btn.text-only {
		padding: 6px 2px;
		font-size: 13px;
	}
	.size-btn .sub {
		font-size: 11px;
		font-weight: 400;
		color: var(--muted);
	}
	.seg-btn svg {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.seg-btn:hover {
		color: var(--text);
	}
	.seg-btn.on {
		border-color: var(--border);
		background: var(--seg-on);
		color: var(--text);
		font-weight: 500;
	}
	.seg-btn.on svg {
		stroke: var(--accent);
		stroke-width: 2;
	}
	.specs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.spec {
		height: 28px;
		padding: 0 9px;
		border: 1px solid var(--control);
		border-radius: 6px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		cursor: pointer;
	}
	.spec:hover {
		background: var(--raised);
	}
	.spec.on {
		border-color: var(--accent);
		color: var(--accent);
		font-weight: 600;
	}
	.c-foot {
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: 13px;
		color: var(--muted);
	}
	.c-links {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	/* open track ends */
	.ends {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.end {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 8px 0 4px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		cursor: pointer;
	}
	.end:hover {
		border-color: var(--control);
	}
	.end.on {
		border-color: var(--accent);
	}
	.end-n {
		display: inline-grid;
		place-items: center;
		min-width: 18px;
		height: 18px;
		border-radius: 4px;
		background: var(--active);
		font-size: 11px;
		font-weight: 600;
	}
	.end.on .end-n {
		background: var(--accent);
		color: #fff;
	}
	.app.dark .end.on .end-n {
		color: #111214;
	}

	/* parts palette */
	.palette {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}
	.part {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 6px 4px 8px;
		border: 1.5px solid transparent;
		border-radius: 8px;
		background: var(--raised);
		color: var(--text);
		font-size: 12px;
		line-height: 15px;
		text-align: center;
		cursor: pointer;
	}
	.part:hover {
		border-color: var(--control);
	}
	.part.active {
		border-color: var(--accent);
		background: var(--surface);
	}
	.part img,
	.part .ph {
		width: 52px;
		height: 52px;
	}
	.part .ph {
		border-radius: 6px;
		background: var(--active);
	}

	/* --- controls --------------------------------------------------------- */
	.row {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.wrap {
		flex-wrap: wrap;
	}
	.grow {
		flex: 1;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: 32px;
		padding: 0 12px;
		border: 1px solid var(--control);
		border-radius: 6px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.btn:hover:not(:disabled) {
		background: var(--raised);
	}
	.btn:disabled {
		border-color: var(--border);
		background: var(--raised);
		color: var(--muted);
		cursor: default;
	}
	.btn.sq {
		width: 32px;
		padding: 0;
	}
	.btn.sq.grow {
		width: auto;
	}
	.btn.primary {
		border-color: var(--primary);
		background: var(--primary);
		color: var(--primary-ink);
	}
	.btn.primary:hover:not(:disabled) {
		background: var(--primary);
		opacity: 0.88;
	}
	.btn.primary:disabled {
		border-color: var(--border);
		background: var(--raised);
		color: var(--muted);
	}
	.btn.danger {
		color: var(--negative);
	}
	.btn.danger:disabled {
		color: var(--muted);
	}
	.btn .unit,
	.kv .unit {
		color: var(--muted);
		font-weight: 400;
	}
	.file-btn {
		display: inline-flex;
	}
	.downloads {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.downloads .btn {
		justify-content: space-between;
	}
	.link {
		padding: 0;
		border: none;
		background: none;
		color: var(--accent);
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}
	.link:hover {
		text-decoration: underline;
	}
	.text,
	.select,
	.num {
		height: 32px;
		min-width: 0;
		padding: 0 8px;
		border: 1px solid var(--control);
		border-radius: 6px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
	}
	.text {
		flex: 1;
	}
	.field .text {
		flex: none;
	}
	.select {
		width: 100%;
	}
	.num {
		width: 56px;
		font-variant-numeric: tabular-nums;
	}
	.field,
	.slider {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13px;
		font-weight: 500;
	}
	.slider {
		flex-direction: row;
		flex-wrap: wrap;
		justify-content: space-between;
		row-gap: 4px;
	}
	.slider .val {
		color: var(--muted);
		font-weight: 400;
	}
	input[type='range'] {
		width: 100%;
		margin: 0;
		accent-color: var(--accent);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
	}
	.check input[type='checkbox'] {
		width: 15px;
		height: 15px;
		margin: 0;
		accent-color: var(--accent);
	}
	.mini {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: 13px;
		color: var(--muted);
	}
	.slot {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
	}
	.slot .muted {
		flex: 1;
	}

	/* key-value readouts */
	.kv {
		display: grid;
		grid-template-columns: 1fr auto;
		margin: 0;
		padding: 4px 12px;
		border-radius: 8px;
		background: var(--raised);
		font-size: 13px;
	}
	.kv dt,
	.kv dd {
		margin: 0;
		padding: 6px 0;
	}
	.kv dt {
		color: var(--muted);
	}
	.kv dd {
		text-align: right;
	}
	.kv dd.warn {
		color: var(--warning);
		font-weight: 600;
	}
	.progress {
		height: 6px;
		border-radius: 3px;
		background: var(--active);
		overflow: hidden;
	}
	.progress .bar {
		height: 100%;
		background: var(--accent);
		transition: width 0.2s;
	}
	details summary {
		cursor: pointer;
		font-size: 13px;
		font-weight: 500;
	}
	.parts-list,
	.issues ul {
		margin: 8px 0 0;
		padding-left: 18px;
		font-size: 13px;
	}
	.issues summary {
		color: var(--muted);
	}
	.issues li.error {
		color: var(--negative);
	}
	.report {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.report li {
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--raised);
		font-size: 13px;
	}
	.report li.risky {
		background: var(--pill-warn-bg);
	}
	.plates {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.plate-card {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr);
		gap: 6px 10px;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--raised);
		font-size: 13px;
	}
	.plate-card.special {
		background: var(--pill-warn-bg);
	}
	.plate-body {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.plate-contents,
	.plate-dl {
		grid-column: 1 / -1;
	}
	.plate-dl {
		justify-content: space-between;
	}
	.plate-svg {
		width: 64px;
		height: auto;
	}
	.plate-svg .bed {
		fill: var(--surface);
		stroke: var(--control);
		stroke-width: 2;
	}
	.plate-svg .excl {
		fill: var(--control);
	}
	.plate-svg .it {
		fill-opacity: 0.8;
	}
	.plate-svg .it.part {
		fill: #3b82f6;
	}
	.plate-svg .it.pillar,
	.plate-svg .it.bridge {
		fill: #10b981;
	}
	.plate-svg .it.baseplate {
		fill: #a1a1aa;
	}
	.r-head {
		display: flex;
		justify-content: space-between;
		gap: 8px;
	}
	.r-risk {
		margin-top: 2px;
		color: var(--warning);
		font-size: 13px;
		font-weight: 500;
	}
	.inline-warning {
		margin: 0;
		font-size: 13px;
		color: var(--warning);
	}
	kbd {
		display: inline-block;
		min-width: 18px;
		padding: 0 4px;
		border: 1px solid var(--control);
		border-radius: 4px;
		background: var(--surface);
		font-family: inherit;
		font-size: 12px;
		font-weight: 500;
		line-height: 16px;
		text-align: center;
		color: var(--text);
	}

	/* --- the sheet -------------------------------------------------------- */
	.sheet {
		grid-area: sheet;
		position: relative;
		margin: 0 var(--inset) var(--inset) 0;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: 16px;
		background: var(--well);
	}
	.sheet canvas {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		touch-action: none;
		cursor: crosshair;
	}
	.loading {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: var(--muted);
	}
	.toast {
		position: absolute;
		top: 16px;
		left: 50%;
		z-index: 5;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 10px;
		max-width: min(520px, calc(100% - 32px));
		padding: 7px 8px 7px 14px;
		border-radius: 6px;
		background: #1d1f20;
		color: #f4f5f6;
		font-size: 13px;
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18); /* taste-skill-ignore: the toast floats over the view */
	}
	.toast.warn {
		background: #7a3410;
	}
	.toast-x {
		display: inline-grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border: none;
		border-radius: 4px;
		background: none;
		color: inherit;
		cursor: pointer;
	}
	.toast-x:hover {
		background: rgba(255, 255, 255, 0.12);
	}
	.view-keys {
		position: absolute;
		left: 16px;
		bottom: 16px;
		padding: 4px 8px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface);
		color: var(--muted);
		font-size: 12px;
	}
	.select-box {
		position: absolute;
		z-index: 4;
		border: 1.5px solid var(--accent);
		border-radius: 2px;
		background: color-mix(in srgb, var(--accent) 10%, transparent);
		pointer-events: none;
	}
	.notice {
		position: absolute;
		top: 16px;
		left: 16px;
		right: 16px;
		padding: 12px 14px;
		border-radius: 8px;
		background: #ffedea;
		color: #831c1e;
	}

	/* --- narrower windows -------------------------------------------------- */
	@media (max-width: 1100px) {
		.run-name {
			display: none;
		}
		.view-keys {
			display: none;
		}
	}
	/* phone: the frame goes, the view becomes the top of the screen and the tools scroll below it */
	@media (max-width: 760px) {
		.app {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto 44dvh minmax(0, 1fr);
			grid-template-areas: 'top' 'sheet' 'side';
		}
		.top {
			flex-wrap: wrap;
			gap: 0 12px;
			padding: 6px 8px 0 12px;
		}
		.brand {
			width: auto;
			height: 36px;
		}
		.actions {
			margin-left: auto;
		}
		.tabs {
			order: 3;
			width: 100%;
			height: 40px;
			margin: 0;
			justify-content: space-between;
		}
		.tabs button {
			flex: 1;
		}
		.file-toggle {
			padding: 0 8px;
		}
		.sheet {
			margin: 0;
			border-width: 1px 0;
			border-radius: 0;
		}
		.side {
			padding-top: 12px;
		}
	}
</style>

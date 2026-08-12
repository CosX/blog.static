/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck — TSL integer-uniform graphs aren't expressible with the shipped
// @types/three (no int/uint string overload for `uniform`, and the StorageBuffer
// ReturnType trap resolves to uvec4). Runtime construction is verified; this file
// is GPU node-graph glue. rules.ts and +page.svelte keep full typechecking.
//
// WebGPU 3D cellular-automata engine.
//
// Everything lives on the GPU: two halves of one storage buffer ping-pong the
// cell state, a compute kernel applies the rule, and an InstancedBufferGeometry
// draws one cube per cell, reading its state straight from the storage buffer
// in the vertex/fragment nodes. No per-frame CPU readback.
//
// Cell state: 0 = dead, 1 = alive, 2..states-1 = dying (decay one step/tick,
// counted as NOT alive when summing neighbours).

import * as THREE from 'three/webgpu';
import {
	Fn,
	instanceIndex,
	instancedArray,
	uniform,
	If,
	select,
	int,
	uint,
	float,
	vec3,
	mix,
	min,
	positionLocal,
	normalLocal,
	uv
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { parseRule, packMask, type Rule } from './rules';

export interface EngineColors {
	alive: string; // hex, e.g. '#40f2ff'
	dying: string; // hex, decay-trail colour (only visible when states > 2)
	background: string; // hex
}

export interface EngineOptions {
	gridN: number;
	rule: Rule;
	density: number;
	colors: EngineColors;
}

// Moore neighbourhood offsets (26), von Neumann is the 6 with |dx|+|dy|+|dz|==1.
const MOORE_OFFSETS: [number, number, number][] = [];
for (let dz = -1; dz <= 1; dz++)
	for (let dy = -1; dy <= 1; dy++)
		for (let dx = -1; dx <= 1; dx++)
			if (dx !== 0 || dy !== 0 || dz !== 0) MOORE_OFFSETS.push([dx, dy, dz]);

export class Engine {
	readonly canvas: HTMLCanvasElement;
	private renderer: THREE.WebGPURenderer;
	private scene = new THREE.Scene();
	private perspCamera: THREE.PerspectiveCamera;
	private orthoCamera: THREE.OrthographicCamera;
	private camera: THREE.Camera; // active camera (one of the two above)
	private controls!: OrbitControls;
	private viewW = 1;
	private viewH = 1;
	isOrtho = false;

	// uniforms (shared across rebuilds)
	private uGridN = uniform(0, 'int');
	private uRead = uniform(0, 'uint');
	private uWrite = uniform(0, 'uint');
	private uCount = uniform(0, 'uint');
	private uBirth = uniform(0, 'uint');
	private uSurvive = uniform(0, 'uint');
	private uStates = uniform(2, 'int');
	private uUseVN = uniform(0, 'int');
	private uSeed = uniform(1, 'uint');
	private uDensity = uniform(0.18, 'float');
	private uDomain = uniform(0, 'int'); // grid shape: 0 cube, 1 sphere, 2 cylinder, 3 octahedron, 4 torus, 5 pyramid
	private uSeedExtent = uniform(1, 'float'); // seed fill confined to a central block of this fraction of the grid side (1 = whole grid)
	private uPointSeed = uniform(0, 'int'); // 1 = seed a single centre cell (for additive/fractal rules) instead of random fill
	private uBorder = uniform(0.0, 'float'); // voxel edge-border width in face-UV units (0 = off)
	private uAliveColor = uniform(new THREE.Color('#40f2ff'));
	private uDyingColor = uniform(new THREE.Color('#f2267f'));

	private cells: ReturnType<typeof instancedArray> | null = null;
	private stepKernel: ReturnType<ReturnType<typeof Fn>> | null = null;
	private seedKernel: ReturnType<ReturnType<typeof Fn>> | null = null;
	private clearKernel: ReturnType<ReturnType<typeof Fn>> | null = null;
	private mesh: THREE.Mesh | null = null;
	private material: THREE.MeshStandardNodeMaterial | null = null;

	gridN: number;
	private density: number;
	private domainShape = 0; // grid shape (live region); persists across resize/reseed
	private seedExtent = 1; // central-block seed fraction; persists across resize/reseed
	private pointSeed = 0; // single-cell seed flag; persists across resize/reseed
	step = 0; // generation counter

	constructor(canvas: HTMLCanvasElement, opts: EngineOptions) {
		this.canvas = canvas;
		this.gridN = opts.gridN;
		this.density = opts.density;
		this.uDensity.value = opts.density;

		this.renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
		this.setColors(opts.colors);

		this.perspCamera = new THREE.PerspectiveCamera(55, 1, 0.1, 10000);
		this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
		this.camera = this.perspCamera;

		this.setRuleUniforms(opts.rule);
	}

	/** Async init: device + scene graph + first grid build. */
	async init(): Promise<void> {
		await this.renderer.init();

		this.controls = new OrbitControls(this.camera, this.canvas);
		this.controls.enableDamping = true;
		this.controls.dampingFactor = 0.08;

		const ambient = new THREE.AmbientLight(0xffffff, 0.55);
		const key = new THREE.DirectionalLight(0xffffff, 1.6);
		key.position.set(1, 1.4, 0.8);
		const fill = new THREE.DirectionalLight(0x88aaff, 0.6);
		fill.position.set(-1, -0.6, -0.8);
		this.scene.add(ambient, key, fill);

		this.build(this.gridN);
		this.resize();
		await this.seed(this.density);
	}

	private setRuleUniforms(rule: Rule): void {
		this.uBirth.value = packMask(rule.birth);
		this.uSurvive.value = packMask(rule.survive);
		this.uStates.value = rule.states;
		this.uUseVN.value = rule.neighbourhood === 'N' ? 1 : 0;
	}

	/** Turn slow camera auto-rotation on/off (OrbitControls). */
	setAutoRotate(on: boolean, speed = 1.0): void {
		if (!this.controls) return;
		this.controls.autoRotate = on;
		this.controls.autoRotateSpeed = speed;
	}

	/** Update alive / dying / background colours live (no rebuild). */
	setColors(colors: EngineColors): void {
		this.setCellColors(colors.alive, colors.dying);
		this.renderer.setClearColor(new THREE.Color(colors.background), 1);
	}

	/** Update only the alive/dying cell colours (cheap, for per-frame cycling). */
	setCellColors(alive: string, dying: string): void {
		this.uAliveColor.value.set(alive);
		this.uDyingColor.value.set(dying);
	}

	/** Swap a new rule in without rebuilding buffers (cheap uniform update). */
	setRule(source: string): Rule {
		const rule = parseRule(source);
		this.setRuleUniforms(rule);
		return rule;
	}

	/** (Re)build everything that depends on the grid size N. */
	private build(n: number): void {
		const count = n * n * n;
		this.gridN = n;

		this.disposeGridResources();

		this.uGridN.value = n;
		this.uCount.value = count;
		this.uRead.value = 0;
		this.uWrite.value = count;

		// One storage buffer, two halves: [0, count) and [count, 2*count).
		this.cells = instancedArray(count * 2, 'uint');

		this.buildKernels(count);
		this.buildMesh(n, count);
		this.frameCamera(n);

		this.step = 0;
	}

	// Emit a `1/0` int node: is cell (x,y,z) inside the active grid shape?
	// Outside cells are forced dead in the step kernel and never seeded, so the
	// simulation is confined to the chosen volume. Shapes are inscribed in N³.
	private insideDomain(
		x: ReturnType<typeof int>,
		y: ReturnType<typeof int>,
		z: ReturnType<typeof int>
	) {
		const N = this.uGridN;
		const c = float(N).sub(1.0).mul(0.5).toVar(); // centre / max radius
		const dx = float(x).sub(c).toVar();
		const dy = float(y).sub(c).toVar();
		const dz = float(z).sub(c).toVar();
		const fN = float(N).toVar();

		const inside = int(1).toVar(); // shape 0 (cube): whole grid
		If(this.uDomain.equal(int(1)), () => {
			// sphere
			inside.assign(
				select(dx.mul(dx).add(dy.mul(dy)).add(dz.mul(dz)).lessThanEqual(c.mul(c)), int(1), int(0))
			);
		})
			.ElseIf(this.uDomain.equal(int(2)), () => {
				// cylinder (axis = Y)
				inside.assign(select(dx.mul(dx).add(dz.mul(dz)).lessThanEqual(c.mul(c)), int(1), int(0)));
			})
			.ElseIf(this.uDomain.equal(int(3)), () => {
				// octahedron (L1 ball)
				inside.assign(select(dx.abs().add(dy.abs()).add(dz.abs()).lessThanEqual(c), int(1), int(0)));
			})
			.ElseIf(this.uDomain.equal(int(4)), () => {
				// torus (around Y)
				const R = fN.mul(0.3);
				const tr = fN.mul(0.16);
				const q = dx.mul(dx).add(dz.mul(dz)).sqrt().sub(R);
				inside.assign(select(q.mul(q).add(dy.mul(dy)).lessThanEqual(tr.mul(tr)), int(1), int(0)));
			})
			.ElseIf(this.uDomain.equal(int(5)), () => {
				// square pyramid (apex toward +Y), full base at the bottom
				const frac = float(y).div(float(N).sub(1.0));
				const halfW = c.mul(float(1.0).sub(frac));
				inside.assign(
					select(dx.abs().lessThanEqual(halfW).and(dz.abs().lessThanEqual(halfW)), int(1), int(0))
				);
			});
		return inside;
	}

	/** Switch the live grid shape (cheap uniform update; reseed to refill it). */
	setDomain(shape: number): void {
		this.domainShape = shape;
		this.uDomain.value = shape;
	}

	/**
	 * Confine the random seed to a central block of `fraction` of the grid side
	 * (1 = whole grid). Small values mimic the Softology/Visions-of-Chaos style:
	 * a little block of random cells in the centre that grows outward. Takes
	 * effect on the next reseed.
	 */
	setSeedRegion(fraction: number): void {
		this.seedExtent = fraction;
		this.uSeedExtent.value = fraction;
	}

	/**
	 * Seed a single live cell at the grid centre instead of a random fill. With
	 * an additive rule (born on exactly 1 neighbour, e.g. B1/S…) this grows a
	 * self-similar Sierpinski fractal; many states leave a layered decay trail.
	 * Takes effect on the next reseed.
	 */
	setPointSeed(on: boolean): void {
		this.pointSeed = on ? 1 : 0;
		this.uPointSeed.value = this.pointSeed;
	}

	/** Toggle the thin dark border drawn on each voxel face (cheap uniform update). */
	setBorder(on: boolean): void {
		this.uBorder.value = on ? 0.06 : 0.0;
	}

	private buildKernels(count: number): void {
		const cells = this.cells!;
		const N = this.uGridN;
		const N2 = N.mul(N);

		// --- step kernel -------------------------------------------------
		this.stepKernel = Fn(() => {
			const i = int(instanceIndex);
			const x = i.mod(N).toVar();
			const y = i.div(N).mod(N).toVar();
			const z = i.div(N2).toVar();

			const wrap = (a: ReturnType<typeof int>) => a.add(N).mod(N);

			const moore = int(0).toVar();
			const vn = int(0).toVar();
			for (const [dx, dy, dz] of MOORE_OFFSETS) {
				const nx = wrap(x.add(int(dx)));
				const ny = wrap(y.add(int(dy)));
				const nz = wrap(z.add(int(dz)));
				const lin = uint(nx.add(ny.mul(N)).add(nz.mul(N2))).add(this.uRead);
				const s = cells.element(lin);
				const a = select(s.equal(uint(1)), int(1), int(0));
				moore.addAssign(a);
				if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1) vn.addAssign(a);
			}

			const count = select(this.uUseVN.equal(int(1)), vn, moore);
			const shift = uint(count);
			const bBit = this.uBirth.shiftRight(shift).bitAnd(uint(1));
			const sBit = this.uSurvive.shiftRight(shift).bitAnd(uint(1));

			const self = cells.element(uint(instanceIndex).add(this.uRead)).toVar();
			const next = uint(0).toVar();

			If(self.equal(uint(1)), () => {
				// alive: survive, else die (decay if there are dying states)
				next.assign(
					select(
						sBit.equal(uint(1)),
						uint(1),
						select(this.uStates.greaterThan(int(2)), uint(2), uint(0))
					)
				);
			})
				.ElseIf(self.equal(uint(0)), () => {
					// dead: maybe born
					next.assign(select(bBit.equal(uint(1)), uint(1), uint(0)));
				})
				.Else(() => {
					// dying: advance, wrap to dead at `states`
					const adv = self.add(uint(1)).toVar();
					next.assign(select(adv.greaterThanEqual(uint(this.uStates)), uint(0), adv));
				});

			// confine to the grid shape: cells outside the domain are always dead
			const masked = select(this.insideDomain(x, y, z).equal(int(1)), next, uint(0));
			cells.element(uint(instanceIndex).add(this.uWrite)).assign(masked);
		})().compute(count);

		// --- seed kernel (wang-hash RNG, writes to the current read half) -
		// Random fill confined to the active grid shape: a cell is born only if
		// the RNG passes the density test AND it lies inside the domain.
		this.seedKernel = Fn(() => {
			const i = int(instanceIndex);
			const x = i.mod(N).toVar();
			const y = i.div(N).mod(N).toVar();
			const z = i.div(N2).toVar();

			const h = uint(instanceIndex).add(this.uSeed).toVar();
			h.assign(h.bitXor(uint(61)).bitXor(h.shiftRight(uint(16))));
			h.assign(h.add(h.shiftLeft(uint(3))));
			h.assign(h.bitXor(h.shiftRight(uint(4))));
			h.assign(h.mul(uint(0x27d4eb2d)));
			h.assign(h.bitXor(h.shiftRight(uint(15))));
			const r = float(h).div(float(4294967295.0));

			// central seed block: |offset| <= (extent * N / 2) on every axis, >=1 cell
			const c = float(N).sub(1.0).mul(0.5);
			const lim = float(N).mul(this.uSeedExtent).mul(0.5).max(1.0).toVar();
			const inBlock = float(x)
				.sub(c)
				.abs()
				.lessThanEqual(lim)
				.and(float(y).sub(c).abs().lessThanEqual(lim))
				.and(float(z).sub(c).abs().lessThanEqual(lim));

			const random = r
				.lessThan(this.uDensity)
				.and(this.insideDomain(x, y, z).equal(int(1)))
				.and(inBlock);

			// single centre cell (for additive/fractal rules)
			const cc = N.div(int(2));
			const single = x.equal(cc).and(y.equal(cc)).and(z.equal(cc));

			const born = select(this.uPointSeed.equal(int(1)), single, random);
			cells.element(uint(instanceIndex).add(this.uRead)).assign(select(born, uint(1), uint(0)));
		})().compute(count);

		// --- clear kernel (zero both halves) -----------------------------
		this.clearKernel = Fn(() => {
			const i = uint(instanceIndex);
			cells.element(i).assign(uint(0));
			cells.element(i.add(this.uCount)).assign(uint(0));
		})().compute(count);
	}

	private buildMesh(n: number, count: number): void {
		const cells = this.cells!;
		const N = this.uGridN;
		const N2 = N.mul(N);

		const box = new THREE.BoxGeometry(1, 1, 1);
		const geo = new THREE.InstancedBufferGeometry();
		geo.setIndex(box.getIndex());
		geo.setAttribute('position', box.getAttribute('position'));
		geo.setAttribute('normal', box.getAttribute('normal'));
		geo.setAttribute('uv', box.getAttribute('uv'));
		geo.instanceCount = count;
		box.dispose();

		const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.0 });

		const cellState = () => cells.element(uint(instanceIndex).add(this.uRead));

		material.positionNode = Fn(() => {
			const i = int(instanceIndex);
			const x = i.mod(N).toVar();
			const y = i.div(N).mod(N).toVar();
			const z = i.div(N2).toVar();
			const state = cellState().toVar();
			const alive = state.greaterThan(uint(0));
			const half = float(N).mul(0.5);
			const center = vec3(float(x), float(y), float(z)).sub(half).add(0.5);

			// Interior-face culling: each box face has an axis-aligned normal. Look
			// at the neighbour cell in that direction; if it's occupied the face is
			// hidden, so collapse it to a degenerate. Unlike the sim this does NOT
			// wrap — a face on the grid boundary has no neighbour and stays visible
			// (wrapping here culls boundary faces against the opposite side).
			const rx = x.add(int(normalLocal.x)).toVar();
			const ry = y.add(int(normalLocal.y)).toVar();
			const rz = z.add(int(normalLocal.z)).toVar();
			const oob = rx
				.lessThan(int(0))
				.or(rx.greaterThanEqual(N))
				.or(ry.lessThan(int(0)))
				.or(ry.greaterThanEqual(N))
				.or(rz.lessThan(int(0)))
				.or(rz.greaterThanEqual(N));
			const cx = rx.max(int(0)).min(N.sub(int(1)));
			const cy = ry.max(int(0)).min(N.sub(int(1)));
			const cz = rz.max(int(0)).min(N.sub(int(1)));
			const nIdx = uint(cx.add(cy.mul(N)).add(cz.mul(N2))).add(this.uRead);
			const neighbourAlive = cells.element(nIdx).greaterThan(uint(0)).and(oob.not());

			const visible = alive.and(neighbourAlive.not());
			const scale = select(visible, float(1.0), float(0.0));
			return positionLocal.mul(scale).add(center);
		})();

		const colorNode = Fn(() => {
			const state = cellState().toVar();
			// alive -> t=0 (bright cyan); dying states ramp t toward 1 (magenta).
			const denom = float(this.uStates).sub(1.0).max(1.0);
			const t = select(
				state.equal(uint(1)),
				float(0.0),
				float(state).sub(1.0).div(denom)
			);
			const base = mix(this.uAliveColor, this.uDyingColor, t);
			// thin dark border: darken the cell near each cube-face edge. Box-face
			// UVs run 0..1, so distance to the nearest edge is min(u,1-u,v,1-v).
			const edge = min(min(uv().x, uv().x.oneMinus()), min(uv().y, uv().y.oneMinus()));
			const onBorder = edge.lessThan(this.uBorder);
			return mix(base, base.mul(0.25), select(onBorder, float(1.0), float(0.0)));
		})();
		material.colorNode = colorNode;
		material.emissiveNode = colorNode.mul(0.35);

		const mesh = new THREE.Mesh(geo, material);
		mesh.frustumCulled = false;
		this.scene.add(mesh);

		this.mesh = mesh;
		this.material = material;
	}

	/** Switch between perspective and isometric (orthographic) projection. */
	setProjection(iso: boolean): void {
		if (iso === this.isOrtho) return;
		this.isOrtho = iso;
		const next = iso ? this.orthoCamera : this.perspCamera;
		next.position.copy(this.camera.position); // keep current viewpoint
		this.camera = next;
		this.applyCameraSize(this.viewW, this.viewH);
		if (this.controls) {
			this.controls.object = next;
			this.controls.update();
		}
	}

	/** Recompute projection for both cameras from the drawing-buffer size. */
	private applyCameraSize(w: number, h: number): void {
		this.viewW = w;
		this.viewH = h;
		const aspect = w / h;
		const far = this.gridN * 12;

		this.perspCamera.aspect = aspect;
		this.perspCamera.near = 0.1;
		this.perspCamera.far = far;
		this.perspCamera.updateProjectionMatrix();

		const halfH = this.gridN * 0.95;
		const halfW = halfH * aspect;
		const o = this.orthoCamera;
		o.left = -halfW;
		o.right = halfW;
		o.top = halfH;
		o.bottom = -halfH;
		o.near = 0.1;
		o.far = far;
		o.updateProjectionMatrix();
	}

	private frameCamera(n: number): void {
		const d = n * 1.7;
		this.perspCamera.position.set(d, d * 0.7, d);
		this.orthoCamera.position.set(d, d * 0.7, d);
		this.applyCameraSize(this.viewW, this.viewH);
		if (this.controls) {
			this.controls.target.set(0, 0, 0);
			this.controls.update();
		}
	}

	/** Run one generation. */
	async stepOnce(): Promise<void> {
		if (!this.stepKernel) return;
		await this.renderer.computeAsync(this.stepKernel);
		// swap halves so the freshly written generation becomes the read half
		const r = this.uRead.value;
		this.uRead.value = this.uWrite.value;
		this.uWrite.value = r;
		this.step++;
	}

	/** Randomly seed the current generation at the given density (within the grid shape). */
	async seed(density: number): Promise<void> {
		if (!this.seedKernel) return;
		this.density = density;
		this.uDensity.value = density;
		this.uSeed.value = (this.uSeed.value * 1664525 + 1013904223) >>> 0;
		await this.renderer.computeAsync(this.seedKernel);
		this.step = 0;
	}

	/**
	 * Read back the current generation and return its population plus a
	 * movement-sensitive signature (folds in cell indices). The UI uses this to
	 * detect a dead or stuck simulation: a moving pattern (gliders/oscillators)
	 * changes the signature; a static or empty one does not.
	 */
	async sampleSignature(): Promise<{ pop: number; sig: number }> {
		if (!this.cells) return { pop: 0, sig: 0 };
		const ab = await this.renderer.getArrayBufferAsync(this.cells.value);
		const arr = new Uint32Array(ab);
		const off = this.uRead.value;
		const n = this.gridN * this.gridN * this.gridN;
		let pop = 0;
		let sig = 0;
		for (let i = 0; i < n; i++) {
			const s = arr[off + i];
			if (s !== 0) {
				pop++;
				sig = (sig + (Math.imul(i + 1, 2654435761) ^ s)) >>> 0;
			}
		}
		return { pop, sig };
	}

	/** Clear all cells to dead. */
	async clear(): Promise<void> {
		if (!this.clearKernel) return;
		await this.renderer.computeAsync(this.clearKernel);
		this.step = 0;
	}

	/** Rebuild at a new grid size and reseed. */
	async resizeGrid(n: number): Promise<void> {
		this.build(n);
		this.resize();
		await this.seed(this.density);
	}

	render(): void {
		this.controls?.update();
		this.renderer.renderAsync(this.scene, this.camera);
	}

	/** Match the drawing buffer to the canvas' client size. */
	resize(): void {
		const w = this.canvas.clientWidth || 640;
		const h = this.canvas.clientHeight || 480;
		this.renderer.setSize(w, h, false);
		this.applyCameraSize(w, h);
	}

	private disposeGridResources(): void {
		if (this.mesh) {
			this.scene.remove(this.mesh);
			this.mesh.geometry.dispose();
			this.mesh = null;
		}
		this.material?.dispose();
		this.material = null;
		this.stepKernel = null;
		this.seedKernel = null;
		this.clearKernel = null;
		this.cells = null;
	}

	dispose(): void {
		this.disposeGridResources();
		this.controls?.dispose();
		this.renderer.dispose();
	}
}

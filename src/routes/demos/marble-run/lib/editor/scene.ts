// three.js view of a layout: pieces, pillars, baseplate, open ports, the
// placement ghost and simulated balls. Holds no editing state of its own; the
// page tells it what to show.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Layout, PlacedPiece, WorldPort, Pillar } from '../track';
import { cellBounds, connections, pieceAffine, piecePorts, supportPlan } from '../track';
import { PART_BY_ID, partGeometry } from '../parts/catalog';
import { bodyMesh } from '../geometry/cache';
import { bridgeMesh, pillarMesh } from '../geometry/supports';
import type { MeshData, Affine } from '../geometry/mesh';
import { DIR_VEC } from '../parts/types';
import { HU, SUPPORT, TILE, scaleOf, type GeometrySettings } from '../units';
import type { MarbleSim } from '../sim/physics';

const MM = 0.001;

export interface Pick {
	kind: 'ground' | 'piece' | 'port' | 'ghost';
	cell?: [number, number];
	point?: THREE.Vector3; // mm
	uid?: number;
	port?: WorldPort;
}

export interface Theme {
	track: string;
	mech: string;
	support: string;
	background: string;
}

export const THEMES: Record<string, Theme> = {
	// backgrounds are the sheet's canvas well: one tone step off the interface ground
	classic: { track: '#3fb6a8', mech: '#f08a3c', support: '#8a929c', background: '#eef1f4' },
	sunset: { track: '#e4572e', mech: '#ffc914', support: '#9a9087', background: '#f4eee9' },
	night: { track: '#2f5fd0', mech: '#d08a2a', support: '#3a3d45', background: '#141518' },
	mono: { track: '#f2f2f2', mech: '#9aa0a6', support: '#8c9197', background: '#e3e5e8' }
};

function toGeometry(m: MeshData): THREE.BufferGeometry {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
	g.setIndex(new THREE.BufferAttribute(m.indices, 1));
	g.computeVertexNormals();
	g.computeBoundingSphere();
	return g;
}

function affineToMatrix(t: Affine): THREE.Matrix4 {
	return new THREE.Matrix4().set(t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11], 0, 0, 0, 1);
}

export class MarbleScene {
	readonly canvas: HTMLCanvasElement;
	renderer: THREE.WebGLRenderer;
	scene = new THREE.Scene();
	camera: THREE.PerspectiveCamera;
	controls: OrbitControls;
	private root = new THREE.Group(); // mm space
	private piecesGroup = new THREE.Group();
	private pillarGroup = new THREE.Group();
	private portGroup = new THREE.Group();
	private portConeGeo = new THREE.ConeGeometry(6, 13, 16);
	private portHitGeo = new THREE.SphereGeometry(14, 10, 8);
	private portHitMat = new THREE.MeshBasicMaterial({ visible: false });
	private ghostGroup = new THREE.Group();
	private ballGroup = new THREE.Group();
	private grid: THREE.LineSegments | null = null;
	private ground: THREE.Mesh;
	private plate: THREE.Mesh | null = null;
	private geoCache = new Map<string, THREE.BufferGeometry>();
	private pillarCache = new Map<number, THREE.BufferGeometry>();
	private bridgeCache = new Map<string, THREE.BufferGeometry>();
	private pieceObjects = new Map<number, THREE.Group>();
	private movingObjects = new Map<string, THREE.Object3D>(); // `${uid}|${body}`
	private materials: Record<string, THREE.MeshStandardMaterial>;
	private ghostOk: THREE.MeshStandardMaterial;
	private ghostBad: THREE.MeshStandardMaterial;
	private raycaster = new THREE.Raycaster();
	private ballMeshes = new Map<number, THREE.Mesh>();
	private ballGeo = new THREE.SphereGeometry(1, 28, 20);
	private ballMats: Record<string, THREE.MeshStandardMaterial>;
	private cursorMarker: THREE.Mesh;
	private heightLine: THREE.Line;
	private selected = new Set<number>();
	private layout: Layout | null = null;
	theme: Theme = THEMES.classic;
	showSupports = true;
	showPlate = true;

	constructor(canvas: HTMLCanvasElement) {
		this.canvas = canvas;
		this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
		this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFShadowMap;
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		const pmrem = new THREE.PMREMGenerator(this.renderer);
		this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		this.camera = new THREE.PerspectiveCamera(40, 1, 0.005, 50);
		this.camera.position.set(0.35, 0.4, 0.55);
		this.controls = new OrbitControls(this.camera, canvas);
		this.controls.enableDamping = true;
		this.controls.target.set(0.08, 0.04, 0.06);
		this.controls.maxPolarAngle = Math.PI * 0.495;
		this.controls.screenSpacePanning = false;

		this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.8));
		const sun = new THREE.DirectionalLight(0xffffff, 1.6);
		sun.position.set(0.6, 1.2, 0.4);
		sun.castShadow = true;
		sun.shadow.mapSize.set(2048, 2048);
		const sc = sun.shadow.camera as THREE.OrthographicCamera;
		sc.left = sc.bottom = -0.6;
		sc.right = sc.top = 0.6;
		sc.near = 0.1;
		sc.far = 3;
		sun.shadow.bias = -0.0004;
		sun.shadow.normalBias = 0.002;
		this.scene.add(sun);
		this.scene.add(sun.target);

		this.root.scale.setScalar(MM);
		this.scene.add(this.root);
		this.root.add(this.piecesGroup, this.pillarGroup, this.portGroup, this.ghostGroup, this.ballGroup);

		const mk = (c: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
			new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.0, ...extra });
		this.materials = {
			track: mk(this.theme.track),
			mech: mk(this.theme.mech),
			support: mk(this.theme.support, { roughness: 0.7 }),
			selected: mk('#ffd23f', { emissive: '#5a4300', roughness: 0.4 }),
			plate: mk('#b8c0c8', { roughness: 0.9 }),
			port: mk('#ffffff', { emissive: '#3366ff', emissiveIntensity: 0.8 }),
			portActive: mk('#ffffff', { emissive: '#ff3366', emissiveIntensity: 1 })
		};
		this.ghostOk = mk('#4ade80', { transparent: true, opacity: 0.55, depthWrite: false });
		this.ghostBad = mk('#f87171', { transparent: true, opacity: 0.55, depthWrite: false });
		this.ballMats = {
			steel: new THREE.MeshStandardMaterial({ color: '#d7dbe0', metalness: 1, roughness: 0.15 }),
			plastic: new THREE.MeshStandardMaterial({ color: '#ff4f6d', roughness: 0.35 }),
			glass: new THREE.MeshPhysicalMaterial({ color: '#9fd8e8', roughness: 0.05, transmission: 0.9, thickness: 8, ior: 1.5, transparent: true, opacity: 0.85 }),
			brass: new THREE.MeshStandardMaterial({ color: '#d4a64a', metalness: 1, roughness: 0.25 }),
			aluminium: new THREE.MeshStandardMaterial({ color: '#c4c9cf', metalness: 0.9, roughness: 0.4 }),
			wood: new THREE.MeshStandardMaterial({ color: '#b07a45', roughness: 0.8 }),
			rubber: new THREE.MeshStandardMaterial({ color: '#7a3cff', roughness: 0.9 }),
			stuck: new THREE.MeshStandardMaterial({ color: '#ffb000', emissive: '#663300', roughness: 0.35 })
		};

		this.ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.18 }));
		this.ground.rotation.x = -Math.PI / 2;
		this.ground.position.y = -SUPPORT.plateT - 0.05;
		this.ground.receiveShadow = true;
		this.root.add(this.ground);

		this.cursorMarker = new THREE.Mesh(new THREE.ConeGeometry(5, 12, 16), this.materials.portActive);
		this.cursorMarker.visible = false;
		this.root.add(this.cursorMarker);
		this.heightLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0x334455, dashSize: 3, gapSize: 2 }));
		this.heightLine.visible = false;
		this.root.add(this.heightLine);
		this.setTheme(this.theme);
	}

	setTheme(t: Theme) {
		this.theme = t;
		this.materials.track.color.set(t.track);
		this.materials.mech.color.set(t.mech);
		this.materials.support.color.set(t.support);
		this.scene.background = new THREE.Color(t.background);
		const dark = new THREE.Color(t.background).getHSL({ h: 0, s: 0, l: 0 }).l < 0.3;
		if (this.grid) (this.grid.material as THREE.LineBasicMaterial).color.set(dark ? '#2c2f36' : '#c5ced6');
		this.materials.plate.color.set(dark ? '#1d1f24' : '#9099a3');
		(this.ground.material as THREE.ShadowMaterial).opacity = dark ? 0.35 : 0.18;
	}

	resize() {
		const w = this.canvas.clientWidth,
			h = this.canvas.clientHeight;
		if (!w || !h) return;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	private geometry(partId: string, body: number, g: GeometrySettings): THREE.BufferGeometry {
		const key = `${partId}|${body}|${g.ballDia}|${g.tol}`;
		let geo = this.geoCache.get(key);
		if (!geo) {
			geo = toGeometry(bodyMesh(partId, body, g));
			this.geoCache.set(key, geo);
		}
		return geo;
	}

	/** Build a group for a part at a placement (used for pieces and the ghost). */
	private partObject(p: Pick2, g: GeometrySettings, material?: THREE.Material): { group: THREE.Group; moving: [number, THREE.Object3D][] } {
		const def = PART_BY_ID[p.part];
		const group = new THREE.Group();
		group.matrixAutoUpdate = false;
		group.matrix.copy(affineToMatrix(pieceAffine(p)));
		const moving: [number, THREE.Object3D][] = [];
		if (!def) return { group, moving };
		const geo = partGeometry(def, g);
		geo.bodies.forEach((b, i) => {
			const own = b.role !== 'static' ? this.materials.mech : i === 0 ? this.materials.track : this.materials.support;
			const mesh = new THREE.Mesh(this.geometry(def.id, i, g), material ?? own);
			mesh.castShadow = !material;
			mesh.receiveShadow = !material;
			if (b.role === 'static' || b.role === 'slider') {
				// sliders are meshed in place (lowest position); the sim moves the holder
				const holder = new THREE.Group();
				holder.add(mesh);
				group.add(holder);
				if (b.role === 'slider') moving.push([i, holder]);
				return;
			}
			// gates and spinning parts are meshed around their origin
			const holder = new THREE.Group();
			const o = b.origin ?? [0, 0, 0];
			holder.position.set(o[0], o[1], o[2]);
			if (b.role === 'gate' && b.gate) holder.rotation.y = b.gate.limit; // resting against one stop
			holder.add(mesh);
			group.add(holder);
			moving.push([i, holder]);
		});
		return { group, moving };
	}

	/** Pieces shown lifted (a preview of raising a run), and by how much in mm. */
	private lift: { uids: Set<number>; dy: number } | null = null;

	/** Show these pieces (and their pillars) raised by `dy` mm without changing
	 * the layout; null puts them back. */
	previewLift(uids: number[] | null, dy = 0) {
		const key = uids && dy ? `${dy}|${uids.join(',')}` : '';
		const cur = this.lift ? `${this.lift.dy}|${[...this.lift.uids].join(',')}` : '';
		if (key === cur) return;
		this.applyLift(-1);
		this.lift = uids && dy ? { uids: new Set(uids), dy } : null;
		this.applyLift(1);
	}

	private applyLift(sign: 1 | -1) {
		if (!this.lift) return;
		const { uids, dy } = this.lift;
		for (const u of uids) {
			const o = this.pieceObjects.get(u);
			if (o) {
				// piece groups carry a fixed matrix (matrixAutoUpdate off)
				o.matrix.elements[13] += sign * dy;
				o.matrixWorldNeedsUpdate = true;
			}
		}
		for (const m of this.pillarGroup.children) {
			const d = m.userData as { piece?: number; top?: number; bridge?: boolean };
			if (d.piece === undefined || !uids.has(d.piece)) continue;
			if (d.bridge) m.position.y += sign * dy;
			else if (d.top && this.layout) (m as THREE.Mesh).geometry = this.pillarGeo(sign > 0 ? d.top + dy : d.top, this.layout.settings);
		}
		// the open-end arrows belong to the unlifted run
		this.portGroup.visible = sign < 0;
		if (sign > 0) this.cursorMarker.visible = false;
	}

	setLayout(l: Layout) {
		this.layout = l;
		this.lift = null;
		this.portGroup.visible = true;
		for (const o of this.pieceObjects.values()) this.piecesGroup.remove(o);
		this.pieceObjects.clear();
		this.movingObjects.clear();
		for (const p of l.pieces) {
			const { group, moving } = this.partObject(p, l.settings);
			group.userData.uid = p.uid;
			this.piecesGroup.add(group);
			this.pieceObjects.set(p.uid, group);
			for (const [bi, o] of moving) this.movingObjects.set(`${p.uid}|${bi}`, o);
		}
		this.rebuildPillars(l);
		this.rebuildPorts(l);
		this.rebuildGrid(l);
		this.setSelected(this.selected);
	}

	private pillarGeo(h: number, g: GeometrySettings): THREE.BufferGeometry {
		let geo = this.pillarCache.get(h);
		if (!geo) {
			geo = toGeometry(pillarMesh(h, g));
			this.pillarCache.set(h, geo);
		}
		return geo;
	}

	private rebuildPillars(l: Layout) {
		this.pillarGroup.clear();
		if (!this.showSupports) return;
		const plan = supportPlan(l);
		const list: Pillar[] = plan.pillars;
		for (const b of plan.bridges) {
			const k = `${b.span}|${b.pegs.map((p) => p.at + ':' + p.rise).join(',')}`;
			let geo = this.bridgeCache.get(k);
			if (!geo) {
				geo = toGeometry(bridgeMesh(b.span, b.pegs, l.settings, 0.7));
				this.bridgeCache.set(k, geo);
			}
			const m = new THREE.Mesh(geo, this.materials.support);
			m.position.set(b.x, b.top, b.z);
			m.rotation.y = -b.angle;
			m.userData = { piece: b.piece, bridge: true };
			m.castShadow = true;
			m.receiveShadow = true;
			this.pillarGroup.add(m);
		}
		for (const p of list) {
			const h = Math.round(p.top * 2) / 2;
			const m = new THREE.Mesh(this.pillarGeo(h, l.settings), this.materials.support);
			m.position.set(p.x, 0, p.z);
			m.userData = { piece: p.piece, top: h };
			m.castShadow = true;
			m.receiveShadow = true;
			this.pillarGroup.add(m);
		}
	}

	private rebuildGrid(l: Layout) {
		if (this.grid) this.root.remove(this.grid);
		if (this.plate) this.root.remove(this.plate);
		const b = cellBounds(l) ?? { x0: 0, z0: 0, x1: 3, z1: 3 };
		const pad = 4;
		const x0 = b.x0 - pad,
			x1 = b.x1 + 1 + pad,
			z0 = b.z0 - pad,
			z1 = b.z1 + 1 + pad;
		const pts: number[] = [];
		for (let x = x0; x <= x1; x++) pts.push(x * TILE, -SUPPORT.plateT, z0 * TILE, x * TILE, -SUPPORT.plateT, z1 * TILE);
		for (let z = z0; z <= z1; z++) pts.push(x0 * TILE, -SUPPORT.plateT, z * TILE, x1 * TILE, -SUPPORT.plateT, z * TILE);
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
		this.grid = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#9fb0bf', transparent: true, opacity: 0.7 }));
		this.root.add(this.grid);
		this.setTheme(this.theme);
		if (this.showPlate && l.pieces.length) {
			const w = (b.x1 - b.x0 + 1) * TILE + TILE / 2,
				d = (b.z1 - b.z0 + 1) * TILE + TILE / 2;
			this.plate = new THREE.Mesh(new THREE.BoxGeometry(w, SUPPORT.plateT, d), this.materials.plate);
			this.plate.position.set((b.x0 + (b.x1 + 1)) * TILE * 0.5, -SUPPORT.plateT / 2, (b.z0 + (b.z1 + 1)) * TILE * 0.5);
			this.plate.receiveShadow = true;
			this.root.add(this.plate);
		}
	}

	private rebuildPorts(l: Layout) {
		this.portGroup.clear();
		const c = connections(l);
		for (const port of c.openExits) {
			// the arrow is small, so it sits inside a larger invisible ball that takes the clicks
			const hit = new THREE.Mesh(this.portHitGeo, this.portHitMat);
			hit.add(new THREE.Mesh(this.portConeGeo, this.materials.port));
			this.placeArrow(hit, port);
			hit.userData.port = port;
			this.portGroup.add(hit);
		}
	}

	private placeArrow(m: THREE.Object3D, port: WorldPort) {
		const [dx, dz] = DIR_VEC[port.dir];
		m.position.set(port.pos[0] + dx * 8, port.pos[1] + 16, port.pos[2] + dz * 8);
		m.rotation.set(0, 0, 0);
		// cone points +Y; tip it to point along the exit direction
		m.rotation.z = dx ? (-Math.PI / 2) * dx : 0;
		m.rotation.x = dz ? (Math.PI / 2) * dz : 0;
	}

	/** Enlarge the arrow of the open end under the mouse (or named in the side panel). */
	highlightPort(key: string | null) {
		for (const o of this.portGroup.children) o.scale.setScalar(key && (o.userData.port as WorldPort).key === key ? 1.6 : 1);
	}

	setCursor(port: WorldPort | null) {
		this.cursorMarker.visible = !!port && !this.lift;
		if (port) this.placeArrow(this.cursorMarker, port);
		for (const o of this.portGroup.children) {
			const m = o as THREE.Mesh;
			m.visible = !port || (m.userData.port as WorldPort).key !== port.key;
		}
	}

	setSelected(uids: Iterable<number>) {
		this.selected = new Set(uids);
		for (const [id, g] of this.pieceObjects) {
			const on = this.selected.has(id);
			g.traverse((o) => {
				const m = o as THREE.Mesh;
				if (!m.isMesh) return;
				if (m.userData.baseMat === undefined) m.userData.baseMat = m.material;
				m.material = on ? this.materials.selected : m.userData.baseMat;
			});
		}
	}

	/** Pieces whose middle falls inside a rectangle on screen (client pixels). */
	piecesInRect(x0: number, y0: number, x1: number, y1: number): number[] {
		const r = this.canvas.getBoundingClientRect();
		const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
		const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
		const box = new THREE.Box3();
		const c = new THREE.Vector3();
		const out: number[] = [];
		for (const [id, g] of this.pieceObjects) {
			box.setFromObject(g).getCenter(c).project(this.camera);
			if (c.z > 1) continue; // behind the camera
			const sx = r.left + ((c.x + 1) / 2) * r.width,
				sy = r.top + ((1 - c.y) / 2) * r.height;
			if (sx >= ax && sx <= bx && sy >= ay && sy <= by) out.push(id);
		}
		return out;
	}

	private ghostKey = '';

	setGhost(p: Pick2 | null, ok: boolean, g?: GeometrySettings) {
		const key = p && g ? JSON.stringify([p, ok, g]) : '';
		if (key === this.ghostKey) return;
		this.ghostKey = key;
		this.ghostGroup.clear();
		this.heightLine.visible = false;
		if (!p || !g) return;
		const { group } = this.partObject(p, g, ok ? this.ghostOk : this.ghostBad);
		this.ghostGroup.add(group);
		// where the next piece would attach after this one
		if (ok)
			for (const port of piecePorts({ ...p, uid: -1 }))
				if (port.kind === 'exit') {
					const m = new THREE.Mesh(new THREE.ConeGeometry(4.5, 10, 14), this.ghostOk);
					this.placeArrow(m, port);
					this.ghostGroup.add(m);
				}
		// drop line to the ground under the anchor cell
		const x = (p.x + 0.5) * TILE,
			z = (p.z + 0.5) * TILE;
		const pos = this.heightLine.geometry.attributes.position as THREE.BufferAttribute;
		pos.setXYZ(0, x, p.h * HU, z);
		pos.setXYZ(1, x, -SUPPORT.plateT, z);
		pos.needsUpdate = true;
		this.heightLine.computeLineDistances();
		this.heightLine.visible = true;
	}

	pick(clientX: number, clientY: number, buildH: number): Pick | null {
		const r = this.canvas.getBoundingClientRect();
		const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
		this.raycaster.setFromCamera(ndc, this.camera);
		const portHits = this.raycaster.intersectObjects(this.portGroup.children.filter((c) => c.visible), false);
		if (portHits.length) return { kind: 'port', port: portHits[0].object.userData.port };
		// grid cell under the mouse at the build height; every pick carries it so the free
		// placement preview stays put when the mouse passes over the preview or a piece
		const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -buildH * HU * MM);
		const pt = new THREE.Vector3();
		const onPlane = this.raycaster.ray.intersectPlane(plane, pt) ? pt.divideScalar(MM) : null;
		const cell: [number, number] | undefined = onPlane ? [Math.floor(onPlane.x / TILE), Math.floor(onPlane.z / TILE)] : undefined;
		if (this.raycaster.intersectObjects(this.ghostGroup.children, true).length) return { kind: 'ghost', cell, point: onPlane ?? undefined };
		const hits = this.raycaster.intersectObjects(this.piecesGroup.children, true);
		if (hits.length) {
			let o: THREE.Object3D | null = hits[0].object;
			while (o && o.userData.uid === undefined) o = o.parent;
			const point = hits[0].point.clone().divideScalar(MM);
			if (o) return { kind: 'piece', uid: o.userData.uid, point, cell };
		}
		if (onPlane) return { kind: 'ground', cell, point: onPlane };
		return null;
	}

	/** Point the camera at the layout. */
	frame(l: Layout) {
		const b = cellBounds(l);
		if (!b) return;
		const cx = ((b.x0 + b.x1 + 1) / 2) * TILE * MM,
			cz = ((b.z0 + b.z1 + 1) / 2) * TILE * MM;
		const span = Math.max(b.x1 - b.x0 + 1, b.z1 - b.z0 + 1) * TILE * MM;
		this.controls.target.set(cx, 0.04, cz);
		const d = Math.max(0.25, span * 1.4);
		this.camera.position.set(cx + d * 0.6, d * 0.75, cz + d * 0.9);
	}

	// --- simulation ---------------------------------------------------------

	syncSim(sim: MarbleSim | null) {
		if (!sim) {
			for (const m of this.ballMeshes.values()) this.ballGroup.remove(m);
			this.ballMeshes.clear();
			return;
		}
		const alive = new Set<number>();
		// the sim runs at printed size; the view stays in design mm
		const k = MM * (this.layout ? scaleOf(this.layout.settings) : 1);
		for (const b of sim.balls) {
			alive.add(b.id);
			let m = this.ballMeshes.get(b.id);
			if (!m) {
				m = new THREE.Mesh(this.ballGeo, this.ballMats[b.spec.material]);
				m.scale.setScalar((b.spec.dia / 2) * (MM / k));
				m.castShadow = true;
				this.ballGroup.add(m);
				this.ballMeshes.set(b.id, m);
			}
			const p = b.body.translation(),
				q = b.body.rotation();
			m.position.set(p.x / k, p.y / k, p.z / k);
			m.quaternion.set(q.x, q.y, q.z, q.w);
			m.material = b.stuck ? this.ballMats.stuck : this.ballMats[b.spec.material];
		}
		for (const [id, m] of this.ballMeshes)
			if (!alive.has(id)) {
				this.ballGroup.remove(m);
				this.ballMeshes.delete(id);
			}
		for (const mv of sim.moving) {
			const o = this.movingObjects.get(`${mv.piece}|${mv.body}`);
			if (!o) continue;
			if (mv.kind === 'gate') o.rotation.y = mv.angle - mv.yaw;
			else if (mv.kind === 'slider') o.position.y = mv.angle / k;
			else if (mv.kind === 'spin') {
				if (mv.axis === 'z') o.rotation.z = -mv.angle - Math.PI / 2;
				else o.rotation.y = mv.angle;
			}
		}
	}

	private focusAnim: { from: THREE.Vector3; delta: THREE.Vector3; t0: number } | null = null;

	/** Glide the view so `pos` (mm) is centred, keeping the camera angle. */
	focus(pos: [number, number, number]) {
		const target = new THREE.Vector3(pos[0] * MM, Math.max(0.02, pos[1] * MM * 0.6), pos[2] * MM);
		this.focusAnim = { from: this.controls.target.clone(), delta: target.sub(this.controls.target), t0: performance.now() };
	}

	render() {
		const now = performance.now();
		if (this.focusAnim) {
			const k = Math.min(1, (now - this.focusAnim.t0) / 450);
			const e = k * k * (3 - 2 * k);
			const next = this.focusAnim.from.clone().addScaledVector(this.focusAnim.delta, e);
			this.camera.position.add(next.clone().sub(this.controls.target));
			this.controls.target.copy(next);
			if (k >= 1) this.focusAnim = null;
		}
		// the preview breathes so it reads as "not built yet"
		// gentle breathing so the preview reads as "not built yet" without flashing
		const pulse = 0.5 + 0.5 * Math.sin(now / 450);
		this.ghostOk.opacity = 0.45 + 0.15 * pulse;
		this.ghostBad.opacity = 0.45 + 0.15 * pulse;
		this.controls.update();
		this.renderer.render(this.scene, this.camera);
	}

	/** Small preview image of a part, for the palette. */
	thumbnail(partId: string, g: GeometrySettings, size = 112): string {
		const r = new THREE.WebGLRenderTarget(size, size, { samples: 4 });
		const scene = new THREE.Scene();
		scene.environment = this.scene.environment;
		scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.2));
		const sun = new THREE.DirectionalLight(0xffffff, 1.4);
		sun.position.set(1, 2, 1.5);
		scene.add(sun);
		const holder = new THREE.Group();
		const { group } = this.partObject({ part: partId, x: 0, z: 0, h: 0, rot: 0 }, g);
		holder.add(group);
		scene.add(holder);
		const box = new THREE.Box3().setFromObject(holder);
		const c = box.getCenter(new THREE.Vector3());
		const s = box.getSize(new THREE.Vector3()).length();
		const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 5000);
		cam.position.set(c.x + s * 0.9, c.y + s * 1.0, c.z + s * 1.3);
		cam.lookAt(c);
		this.renderer.setRenderTarget(r);
		this.renderer.setClearColor(0x000000, 0);
		this.renderer.clear();
		this.renderer.render(scene, cam);
		const px = new Uint8Array(size * size * 4);
		this.renderer.readRenderTargetPixels(r, 0, 0, size, size, px);
		this.renderer.setRenderTarget(null);
		r.dispose();
		const cv = document.createElement('canvas');
		cv.width = cv.height = size;
		const ctx = cv.getContext('2d')!;
		const img = ctx.createImageData(size, size);
		for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
		ctx.putImageData(img, 0, 0);
		return cv.toDataURL();
	}

	dispose() {
		this.controls.dispose();
		for (const g of this.geoCache.values()) g.dispose();
		for (const g of this.pillarCache.values()) g.dispose();
		for (const g of this.bridgeCache.values()) g.dispose();
		this.portConeGeo.dispose();
		this.portHitGeo.dispose();
		this.renderer.dispose();
	}
}

type Pick2 = Omit<PlacedPiece, 'uid'>;

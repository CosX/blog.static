// Rapier world built from a layout. Geometry is authored in mm; the world runs
// in metres so gravity, masses and restitution behave like the real thing.

import type RAPIER_DEFAULT from '@dimforge/rapier3d-compat';
import type * as RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Layout } from '../track';
import { applyAffine, pieceAffine } from '../track';
import { PART_BY_ID, partGeometry } from '../parts/catalog';
import { bodyMesh } from '../geometry/cache';
import { scaleOf, type BallSpec } from '../units';

type R = typeof RAPIER_DEFAULT;

const MM = 0.001;
// collision groups: membership << 16 | filter
const G_STATIC = 1,
	G_BALL = 2,
	G_GATE = 4;
const groups = (member: number, filter: number) => (member << 16) | filter;
export const SIM_DT = 1 / 240;

export interface Ball {
	id: number;
	spec: BallSpec;
	body: RAPIER_NS.RigidBody;
	born: number;
	finished: number | null; // sim time it reached an end tray
	stillFor: number;
	stuck: boolean;
	maxSpeed: number;
}

export interface MovingPart {
	piece: number;
	body: number; // index into the part's bodies
	rb: RAPIER_NS.RigidBody | null; // null for cosmetic
	kind: 'gate' | 'slider' | 'spin';
	/** World position of the body origin, m. */
	origin: [number, number, number];
	yaw: number;
	/** gate: current yaw; spin: angle about its axis; slider: current lift, m. */
	angle: number;
	stroke: number; // slider, m
	axis: 'y' | 'z';
}

export interface SimOptions {
	/** Drive speed for lifts, cycles per minute. */
	driveRpm: number;
}

function quatY(a: number): RAPIER_NS.Rotation {
	return { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) };
}

export class MarbleSim {
	readonly R: R;
	world: RAPIER_NS.World;
	balls: Ball[] = [];
	moving: MovingPart[] = [];
	spawns: [number, number, number][] = []; // mm
	catches: { min: [number, number, number]; max: [number, number, number] }[] = []; // mm
	time = 0;
	opts: SimOptions = { driveRpm: 40 };
	phase = 0;
	private nextId = 1;
	private acc = 0;
	/** Metres per design mm: the layout is simulated at its printed size. */
	private k = MM;

	constructor(R: R, layout: Layout) {
		this.R = R;
		this.world = new R.World({ x: 0, y: -9.81, z: 0 });
		this.world.lengthUnit = 0.01;
		this.world.timestep = SIM_DT;
		this.world.numSolverIterations = 6;
		this.build(layout);
	}

	private build(layout: Layout) {
		const R = this.R;
		const g = layout.settings;
		this.k = MM * scaleOf(g);
		// baseplate catches anything that falls
		const ground = this.world.createRigidBody(R.RigidBodyDesc.fixed());
		this.world.createCollider(R.ColliderDesc.cuboid(5, 0.01, 5).setTranslation(0, -0.01, 0).setFriction(0.6).setRestitution(0.2), ground);

		for (const p of layout.pieces) {
			const def = PART_BY_ID[p.part];
			if (!def) continue;
			const geo = partGeometry(def, g);
			const t = pieceAffine(p);
			const yaw = (-p.rot * Math.PI) / 2; // three/rapier yaw (CCW from above)
			for (const s of geo.spawns) this.spawns.push(applyAffine(t, s));
			for (const c of geo.catches) {
				const a = applyAffine(t, c.min),
					b = applyAffine(t, c.max);
				this.catches.push({
					min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
					max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])]
				});
			}
			geo.bodies.forEach((b, bi) => {
				const mesh = bodyMesh(def.id, bi, g);
				if (b.role === 'static') {
					const v = new Float32Array(mesh.positions.length);
					for (let i = 0; i < v.length; i += 3) {
						const w = applyAffine(t, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
						v[i] = w[0] * this.k;
						v[i + 1] = w[1] * this.k;
						v[i + 2] = w[2] * this.k;
					}
					const rb = this.world.createRigidBody(R.RigidBodyDesc.fixed());
					const cd = R.ColliderDesc.trimesh(v, new Uint32Array(mesh.indices), R.TriMeshFlags.FIX_INTERNAL_EDGES)
						.setFriction(0.5)
						.setRestitution(0.3);
					this.world.createCollider(cd, rb);
					return;
				}
				const o = applyAffine(t, b.origin ?? [0, 0, 0]);
				const origin: [number, number, number] = [o[0] * this.k, o[1] * this.k, o[2] * this.k];
				if (b.role === 'slider') {
					const local = new Float32Array(mesh.positions.length);
					for (let i = 0; i < local.length; i += 3) {
						const w = applyAffine(t, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
						local[i] = w[0] * this.k;
						local[i + 1] = w[1] * this.k;
						local[i + 2] = w[2] * this.k;
					}
					const rb = this.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
					this.world.createCollider(
						R.ColliderDesc.trimesh(local, new Uint32Array(mesh.indices), R.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.5).setRestitution(0.2),
						rb
					);
					this.moving.push({ piece: p.uid, body: bi, rb, kind: 'slider', origin: [0, 0, 0], yaw, angle: 0, stroke: (b.slider?.stroke ?? 0) * this.k, axis: 'y' });
				} else if (b.role === 'cosmetic') {
					this.moving.push({ piece: p.uid, body: bi, rb: null, kind: 'spin', origin, yaw, angle: 0, stroke: 0, axis: b.spin?.axis ?? 'y' });
				} else if (b.role === 'gate' && b.gate) {
					const gi = b.gate;
					const start = yaw + gi.limit; // rest against one stop
					const rb = this.world.createRigidBody(
						R.RigidBodyDesc.dynamic().setTranslation(...origin).setRotation(quatY(start)).setAngularDamping(4).setCanSleep(false)
					);
					const hx = ((gi.to - gi.from) / 2) * this.k,
						hy = ((gi.y1 - gi.y0) / 2) * this.k,
						hz = gi.halfThickness * this.k;
					this.world.createCollider(
						R.ColliderDesc.cuboid(hx, hy, hz)
							.setTranslation(((gi.to + gi.from) / 2) * this.k, ((gi.y1 + gi.y0) / 2) * this.k, 0)
							.setDensity(1200)
							.setFriction(0.2)
							.setRestitution(0.2)
							.setCollisionGroups(groups(G_GATE, G_BALL)),
						rb
					);
					const anchor = this.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(...origin).setRotation(quatY(yaw)));
					const jd = R.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
					const joint = this.world.createImpulseJoint(jd, anchor, rb, true) as RAPIER_NS.RevoluteImpulseJoint;
					joint.setLimits(-gi.limit, gi.limit);
					this.moving.push({ piece: p.uid, body: bi, rb, kind: 'gate', origin, yaw, angle: start, stroke: 0, axis: 'y' });
				}
			});
		}
	}

	spawn(spec: BallSpec, at: [number, number, number]): Ball {
		const R = this.R;
		const r = (spec.dia / 2) * MM;
		const jitter = () => (Math.random() - 0.5) * 0.0005;
		const body = this.world.createRigidBody(
			R.RigidBodyDesc.dynamic()
				.setTranslation(at[0] * this.k + jitter(), at[1] * this.k, at[2] * this.k + jitter())
				.setCcdEnabled(true)
				.setAngularDamping(spec.rolling ?? 0.15)
				.setLinearDamping(0.02)
				.setCanSleep(false)
		);
		this.world.createCollider(
			R.ColliderDesc.ball(r)
				.setDensity(spec.density)
				.setFriction(spec.friction)
				.setRestitution(spec.restitution)
				.setCollisionGroups(groups(G_BALL, G_STATIC | G_BALL | G_GATE)),
			body
		);
		const ball: Ball = { id: this.nextId++, spec, body, born: this.time, finished: null, stillFor: 0, stuck: false, maxSpeed: 0 };
		this.balls.push(ball);
		return ball;
	}

	spawnAtHoppers(spec: BallSpec): Ball[] {
		return this.spawns.map((s) => this.spawn(spec, s));
	}

	removeBall(b: Ball) {
		this.world.removeRigidBody(b.body);
		this.balls = this.balls.filter((x) => x !== b);
	}

	clearBalls() {
		for (const b of [...this.balls]) this.removeBall(b);
	}

	/** Advance by wall-clock `dt` seconds (scaled), in fixed steps. */
	advance(dt: number, maxSteps = 16): number {
		this.acc = Math.min(this.acc + dt, SIM_DT * maxSteps);
		let n = 0;
		while (this.acc >= SIM_DT) {
			this.stepOnce();
			this.acc -= SIM_DT;
			n++;
		}
		return n;
	}

	stepOnce() {
		this.phase += (this.opts.driveRpm / 60) * 2 * Math.PI * SIM_DT;
		for (const m of this.moving) {
			if (m.kind === 'slider' && m.rb) {
				m.angle = (m.stroke * (1 - Math.cos(this.phase))) / 2;
				m.rb.setNextKinematicTranslation({ x: 0, y: m.angle, z: 0 });
			} else if (m.kind === 'spin') m.angle = this.phase;
		}
		this.world.step();
		this.time += SIM_DT;
		for (const b of this.balls) {
			const p = b.body.translation();
			const v = b.body.linvel();
			const speed = Math.hypot(v.x, v.y, v.z);
			b.maxSpeed = Math.max(b.maxSpeed, speed);
			if (b.finished === null) {
				const mm = [p.x / this.k, p.y / this.k, p.z / this.k];
				for (const c of this.catches)
					if (mm[0] >= c.min[0] && mm[0] <= c.max[0] && mm[1] >= c.min[1] && mm[1] <= c.max[1] && mm[2] >= c.min[2] && mm[2] <= c.max[2])
						b.finished = this.time;
			}
			b.stillFor = speed < 0.01 ? b.stillFor + SIM_DT : 0;
			b.stuck = b.finished === null && b.stillFor > 2;
		}
		for (const m of this.moving) if (m.kind === 'gate' && m.rb) m.angle = 2 * Math.atan2(m.rb.rotation().y, m.rb.rotation().w);
		// drop balls that left the world
		for (const b of [...this.balls]) if (b.body.translation().y < -0.5) this.removeBall(b);
	}

	ballPositionMm(b: Ball): [number, number, number] {
		const p = b.body.translation();
		return [p.x / this.k, p.y / this.k, p.z / this.k];
	}

	dispose() {
		this.world.free();
	}
}

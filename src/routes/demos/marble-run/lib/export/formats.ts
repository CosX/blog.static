// Binary STL and 3MF writers (3MF is a zip of XML, via fflate).

import { strToU8, zipSync, type Zippable } from 'fflate';
import { mulAffine, rotationZ, translation, type MeshData } from '../geometry/mesh';
import type { Plate, PrintPlan } from './print';

export function stl(m: MeshData, name = 'marble-run'): Uint8Array {
	const n = m.indices.length / 3;
	const buf = new ArrayBuffer(84 + 50 * n);
	const dv = new DataView(buf);
	const head = strToU8(name.slice(0, 79));
	new Uint8Array(buf, 0, 80).set(head);
	dv.setUint32(80, n, true);
	const p = m.positions;
	let o = 84;
	for (let i = 0; i < n; i++) {
		const a = m.indices[i * 3] * 3,
			b = m.indices[i * 3 + 1] * 3,
			c = m.indices[i * 3 + 2] * 3;
		const ux = p[b] - p[a],
			uy = p[b + 1] - p[a + 1],
			uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a],
			vy = p[c + 1] - p[a + 1],
			vz = p[c + 2] - p[a + 2];
		let nx = uy * vz - uz * vy,
			ny = uz * vx - ux * vz,
			nz = ux * vy - uy * vx;
		const l = Math.hypot(nx, ny, nz) || 1;
		nx /= l;
		ny /= l;
		nz /= l;
		dv.setFloat32(o, nx, true);
		dv.setFloat32(o + 4, ny, true);
		dv.setFloat32(o + 8, nz, true);
		o += 12;
		for (const v of [a, b, c]) {
			dv.setFloat32(o, p[v], true);
			dv.setFloat32(o + 4, p[v + 1], true);
			dv.setFloat32(o + 8, p[v + 2], true);
			o += 12;
		}
		dv.setUint16(o, 0, true);
		o += 2;
	}
	return new Uint8Array(buf);
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
const num = (v: number) => (Math.round(v * 1000) / 1000).toString();

export interface ThreeMfObject {
	name: string;
	mesh: MeshData;
	/** Build items: 3x4 row-major transforms (rotation + translation). */
	items: number[][];
}

function modelXml(objects: ThreeMfObject[], title: string): string {
	const parts: string[] = [
		'<?xml version="1.0" encoding="UTF-8"?>\n',
		'<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
		`<metadata name="Title">${esc(title)}</metadata>\n<metadata name="Application">Marble run builder</metadata>\n<resources>\n`
	];
	objects.forEach((o, i) => {
		parts.push(`<object id="${i + 1}" type="model" name="${esc(o.name)}"><mesh><vertices>`);
		const p = o.mesh.positions;
		const vs: string[] = [];
		for (let k = 0; k < p.length; k += 3) vs.push(`<vertex x="${num(p[k])}" y="${num(p[k + 1])}" z="${num(p[k + 2])}"/>`);
		parts.push(vs.join(''), '</vertices><triangles>');
		const ix = o.mesh.indices;
		const ts: string[] = [];
		for (let k = 0; k < ix.length; k += 3) ts.push(`<triangle v1="${ix[k]}" v2="${ix[k + 1]}" v3="${ix[k + 2]}"/>`);
		parts.push(ts.join(''), '</triangles></mesh></object>\n');
	});
	parts.push('</resources>\n<build>\n');
	objects.forEach((o, i) => {
		for (const t of o.items) {
			// 3MF wants column-major 4x3: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32,
			// where the last row is translation and points are row vectors.
			const tr = [t[0], t[4], t[8], t[1], t[5], t[9], t[2], t[6], t[10], t[3], t[7], t[11]];
			parts.push(`<item objectid="${i + 1}" transform="${tr.map(num).join(' ')}"/>\n`);
		}
	});
	parts.push('</build>\n</model>\n');
	return parts.join('');
}

export function threeMf(objects: ThreeMfObject[], title: string): Uint8Array {
	const files: Zippable = {
		'[Content_Types].xml': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
		),
		'_rels/.rels': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
		),
		'3D/3dmodel.model': strToU8(modelXml(objects, title))
	};
	return zipSync(files, { level: 6 });
}

/** Item transform for a packed unit: optional 90° turn, then move onto the plate. */
function itemTransform(x: number, y: number, rotated: boolean, size: [number, number, number], plateOffsetX: number): number[] {
	if (!rotated) return translation(x + plateOffsetX, y, 0);
	// rotate +90° about Z around the origin: (sx, sy) -> occupies [-sy, 0] x [0, sx]
	return mulAffine(translation(x + plateOffsetX + size[1], y, 0), rotationZ(Math.PI / 2));
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const plateFileName = (p: Plate, i: number) => `plate-${String(i + 1).padStart(2, '0')}-${slug(p.title)}${p.settings === 'plain' ? '' : '-' + p.settings}.3mf`;

export interface ExportFiles {
	/** One 3MF with every plate laid out side by side. */
	all3mf: Uint8Array;
	/** Zip with one 3MF per plate. */
	plates3mf: Uint8Array;
	/** The same per-plate 3MFs, one each, in plate order. */
	plateFiles: Uint8Array[];
	/** Zip with one STL per distinct part (count in the file name) and a parts list. */
	stlZip: Uint8Array;
}

export function partsList(plan: PrintPlan, title: string): string {
	const lines = [`${title}`, '', 'Parts to print:', ''];
	for (const u of plan.units) {
		lines.push(`  ${String(u.count).padStart(3)} × ${u.name}  (${u.size.map((v) => v.toFixed(0)).join(' × ')} mm, ${u.note ?? ''})`);
		for (const r of u.risks) lines.push(`        ! ${r}`);
	}
	lines.push('', `Recommended plates: ${plan.plates.length}`);
	plan.plates.forEach((p, i) => {
		lines.push('', `  Plate ${i + 1}: ${p.title} (${plateFileName(p, i)})`, `    ${Math.round(p.height)} mm tall, about ${Math.round(p.grams)} g, ${Math.round(p.fill * 100)}% of the bed. ${p.advice}`);
		for (const c of p.contents) lines.push(`    ${String(c.count).padStart(3)} × ${c.name}`);
	});
	if (plan.warnings.length) lines.push('', 'Warnings:', ...plan.warnings.map((w) => '  ' + w));
	lines.push(
		'',
		'Assembly: push the pillars into the baseplate holes, then set each piece on its',
		'pillar pegs. Pieces join with a dovetail: lower each piece so the slot under its',
		'entry drops over the tab under the exit of the piece before it.',
		...plan.notes,
		'',
		'Track pieces print channel-up on their flat base, as oriented in the files.',
		'Pillars print lying on the face their pegs sit flush with.'
	);
	return lines.join('\n');
}

export function buildExportFiles(plan: PrintPlan, bed: [number, number, number], title: string): ExportFiles {
	const objectsFor = (plateIdx: number[] | null, spread: boolean): ThreeMfObject[] => {
		const objs = plan.units.map((u) => ({ name: u.name, mesh: u.mesh, items: [] as number[][] }));
		plan.plates.forEach((plate, pi) => {
			if (plateIdx && !plateIdx.includes(pi)) return;
			const off = spread ? pi * (bed[0] + 20) : 0;
			for (const it of plate.items) objs[it.unit].items.push(itemTransform(it.x, it.y, it.rotated, plan.units[it.unit].size, off));
		});
		return objs.filter((o) => o.items.length);
	};
	const all3mf = threeMf(objectsFor(null, true), title);
	const plateFiles = plan.plates.map((p, pi) => threeMf(objectsFor([pi], false), `${title} plate ${pi + 1}: ${p.title}`));
	const plateZip: Zippable = { 'parts-list.txt': strToU8(partsList(plan, title)) };
	plan.plates.forEach((p, pi) => (plateZip[plateFileName(p, pi)] = [plateFiles[pi], { level: 0 }]));
	const plates3mf = zipSync(plateZip);
	const stls: Zippable = { 'parts-list.txt': strToU8(partsList(plan, title)) };
	plan.units.forEach((u, i) => {
		stls[`${String(i + 1).padStart(2, '0')}-${slug(u.name)}-x${u.count}.stl`] = stl(u.mesh, u.name);
	});
	return { all3mf, plates3mf, plateFiles, stlZip: zipSync(stls, { level: 6 }) };
}

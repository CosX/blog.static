// Builds print files off the main thread.

import { buildPrintPlan, planStats, type Plate, type PrintOptions } from './print';
import { buildExportFiles, plateFileName } from './formats';
import type { Layout } from '../track';

export interface ExportRequest {
	layout: Layout;
	opts: PrintOptions;
}

export interface ExportSummaryUnit {
	name: string;
	kind: string;
	count: number;
	size: [number, number, number];
	note?: string;
	stats: { overhang: number; bed: number; height: number };
	risks: string[];
}

export type ExportMessage =
	| { type: 'progress'; done: number; total: number; label: string }
	| {
			type: 'done';
			all3mf: Uint8Array;
			plates3mf: Uint8Array;
			plateFiles: Uint8Array[];
			stlZip: Uint8Array;
			units: ExportSummaryUnit[];
			plates: (Plate & { file: string })[];
			warnings: string[];
			notes: string[];
			objects: number;
			triangles: number;
	  }
	| { type: 'error'; message: string };

self.onmessage = (e: MessageEvent<ExportRequest>) => {
	const post = (m: ExportMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
	try {
		const { layout, opts } = e.data;
		const plan = buildPrintPlan(layout, opts, (done, total, label) => post({ type: 'progress', done, total, label }));
		post({ type: 'progress', done: 1, total: 1, label: 'Writing files' });
		const files = buildExportFiles(plan, opts.bed, layout.name);
		const st = planStats(plan);
		post(
			{
				type: 'done',
				...files,
				units: plan.units.map((u) => ({ name: u.name, kind: u.kind, count: u.count, size: u.size, note: u.note, stats: u.stats, risks: u.risks })),
				plates: plan.plates.map((p, i) => ({ ...p, file: plateFileName(p, i) })),
				warnings: plan.warnings,
				notes: plan.notes,
				...st
			},
			[files.all3mf.buffer, files.plates3mf.buffer, files.stlZip.buffer, ...files.plateFiles.map((f) => f.buffer)]
		);
	} catch (err) {
		post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};

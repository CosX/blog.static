import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

// Plain JS so scripts/generate-sitemap.js can import it directly in node.
// Build-time only: import from +page.server.ts files, never from components.

const POSTS_DIR = path.join(process.cwd(), 'content/posts');

/**
 * @typedef {object} Post
 * @property {string} slug File name without .md
 * @property {string} title
 * @property {string} publishedAt ISO timestamp
 * @property {string} updatedAt ISO timestamp, defaults to publishedAt
 * @property {string[]} tags
 * @property {string | undefined} metaDescription
 * @property {string} body Markdown without frontmatter
 */

/**
 * @param {string} source
 * @param {string} slug
 * @returns {Post}
 */
export function parsePost(source, slug) {
	const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
	if (!match) throw new Error(`${slug}.md: missing frontmatter`);

	const data = parse(match[1]) ?? {};
	if (!data.title) throw new Error(`${slug}.md: missing title`);

	/** @param {string} field */
	const isoDate = (field) => {
		const date = new Date(data[field]);
		if (Number.isNaN(date.getTime())) throw new Error(`${slug}.md: missing or invalid ${field}`);
		return date.toISOString();
	};

	const publishedAt = isoDate('publishedAt');
	return {
		slug,
		title: String(data.title),
		publishedAt,
		updatedAt: data.updatedAt ? isoDate('updatedAt') : publishedAt,
		tags: data.tags ?? [],
		metaDescription: data.metaDescription,
		body: match[2].trim()
	};
}

/**
 * All posts, newest first.
 * @returns {Post[]}
 */
export function getPosts() {
	return fs
		.readdirSync(POSTS_DIR)
		.filter((file) => file.endsWith('.md'))
		.map((file) => parsePost(fs.readFileSync(path.join(POSTS_DIR, file), 'utf8'), file.slice(0, -3)))
		.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

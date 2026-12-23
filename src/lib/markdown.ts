import md from 'markdown-it';
import prism from 'markdown-it-prism';

const highlighted = new md().use(prism);
const plain = new md();

export function renderMarkdown(body: string, { highlight = true } = {}): string {
	return (highlight ? highlighted : plain).render(body);
}

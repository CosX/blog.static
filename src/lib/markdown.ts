import md from 'markdown-it';
import prism from 'markdown-it-prism';

// Raw HTML in markdown stays escaped (markdown-it's default), so every tag and
// attribute in the output comes from markdown-it itself.
const highlighted = new md().use(prism);
// Feed readers do not load the Prism stylesheet, so highlight spans only add bytes.
const plain = new md();

export function renderMarkdown(body: string, { highlight = true } = {}): string {
	return (highlight ? highlighted : plain).render(body);
}

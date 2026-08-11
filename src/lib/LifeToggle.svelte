<!--
	Easter egg: toggles a Conway's Game of Life field behind the page.
	Rendered server-side only (csr = false); the handler lives in static/life.js
	and finds this button through the data-life-toggle attribute.
	aria-pressed starts at "false" and is corrected by that script on load.
-->
<button
	class="chip life-toggle"
	data-life-toggle
	type="button"
	aria-pressed="false"
>
	<span aria-hidden="true">&gt;</span>
	<span>Life</span>
	<span class="toggle-box" aria-hidden="true"></span>
</button>

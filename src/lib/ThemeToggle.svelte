<!--
	Rendered server-side only (csr = false). The click handler lives in app.html
	and finds this button through the data-theme-toggle attribute.
	State is carried by aria-pressed for assistive tech; the [ ] / [x] box is the
	visual equivalent, so the state is never signalled by colour alone.
	aria-pressed starts at "false" and is corrected by that script on load.
-->
<button
	class="chip theme-toggle"
	data-theme-toggle
	type="button"
	aria-pressed="false"
>
	<span aria-hidden="true">&gt;</span>
	<span>Dark theme</span>
	<span class="toggle-box" aria-hidden="true"></span>
</button>

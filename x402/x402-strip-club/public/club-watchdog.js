// Entrance failsafe (see the comment above its <script> tag in index.html).
// A classic script on purpose, so a module failure cannot take it down, and a
// same-origin file rather than inline so a Content-Security-Policy with
// script-src 'self' allows it without a hash.
(function () {
	var STALL_MS = 15000;
	var FADED_MS = 1200;
	var POLL_MS = 500;
	var lastWidth = -1;
	var lastProgressAt = Date.now();
	var fadedSince = 0;

	function doorCanvas() { return document.getElementById('club-door-canvas'); }
	function barWidth() {
		var bar = document.getElementById('club-loader-bar');
		return bar ? (parseFloat(bar.style.width) || 0) : 0;
	}
	function reveal() {
		try {
			var canvas = doorCanvas();
			if (canvas) canvas.remove();
			var loader = document.getElementById('club-loader');
			if (loader) {
				loader.classList.add('is-done');
				setTimeout(function () { try { loader.remove(); } catch (e) {} }, 800);
			}
			window.dispatchEvent(new CustomEvent('club:enter-door'));
		} catch (e) {}
	}
	function tick() {
		var canvas = doorCanvas();
		if (!canvas) return;
		if (document.documentElement.getAttribute('data-club-mode') === 'lite') return;
		var op = parseFloat(getComputedStyle(canvas).opacity);
		if (isNaN(op)) op = 1;
		if (op <= 0.02) {
			if (!fadedSince) fadedSince = Date.now();
			if (Date.now() - fadedSince >= FADED_MS) { reveal(); return; }
		} else {
			fadedSince = 0;
		}
		var w = barWidth();
		if (w < 100) {
			if (w > lastWidth) { lastWidth = w; lastProgressAt = Date.now(); }
			if (Date.now() - lastProgressAt >= STALL_MS) { reveal(); return; }
		}
		setTimeout(tick, POLL_MS);
	}
	setTimeout(tick, POLL_MS);
})();

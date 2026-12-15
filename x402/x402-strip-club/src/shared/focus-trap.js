// Keep keyboard focus inside an open modal and give it back when it closes.
// Used by the avatar picker and the agent picker (the checkout dialog has its
// own trap inside its shadow root).

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * @param {HTMLElement} container  the dialog element
 * @param {{ initial?: HTMLElement|null, doc?: Document }} [opts]
 * @returns {() => void} release: removes the trap and restores focus to the opener
 */
export function trapFocus(container, { initial = null, doc = document } = {}) {
	const opener = doc.activeElement;
	const focusables = () => Array.from(container.querySelectorAll(FOCUSABLE))
		.filter((el) => !el.hidden && el.getAttribute('aria-hidden') !== 'true' && (el.offsetParent !== null || el === doc.activeElement));
	const onKey = (e) => {
		if (e.key !== 'Tab') return;
		const items = focusables();
		if (!items.length) { e.preventDefault(); return; }
		const first = items[0];
		const last = items[items.length - 1];
		const active = doc.activeElement;
		if (e.shiftKey && (active === first || !container.contains(active))) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && (active === last || !container.contains(active))) {
			e.preventDefault();
			first.focus();
		}
	};
	doc.addEventListener('keydown', onKey, true);
	try { (initial || focusables()[0] || container).focus({ preventScroll: true }); } catch {}
	let released = false;
	return () => {
		if (released) return;
		released = true;
		doc.removeEventListener('keydown', onKey, true);
		try { if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true }); } catch {}
	};
}

// Global Privacy Control: Cal. Civ. Code §1798.135/.136, 11 CCR §7025.
// This site loads no analytics, advertising or tracking scripts for anyone; when the
// browser sends the opt-out preference signal, say that it was honored.
if (typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true) {
	const el = document.getElementById('gpc-status');
	if (el) {
		el.textContent = 'Opt-out preference signal honored';
		el.hidden = false;
	}
}

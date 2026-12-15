// Viewer presence and emoji reactions.
//
// Presence: one heartbeat every 15s to POST /api/club/presence; the server
// counts a session for 30s after its last beat. One beat in flight at a time,
// each bounded to 10s, and none while the tab is hidden (a backgrounded tab is
// not a viewer). The live count also arrives as `presence` events on the tips
// stream; whichever is newer wins.
//
// Reactions are local confetti: a burst of floating emoji over the stage.

import { apiUrl } from './config.js';
import { formatCount, t } from './i18n/index.js';

const HEARTBEAT_MS = 15_000;
const EMOJIS = { fire: '\u{1F525}', heart: '\u{2764}\u{FE0F}', money: '\u{1F4B0}', clap: '\u{1F44F}' };

function newSession() {
	try {
		const b = new Uint8Array(8);
		crypto.getRandomValues(b);
		return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	} catch {
		return Math.random().toString(36).slice(2, 12);
	}
}

/** Render a viewer count into every place the page shows it. */
export function showViewerCount(count) {
	const n = Math.max(1, Number(count) || 1);
	const el = document.getElementById('club-viewer-count');
	if (el) el.textContent = formatCount(n);
	const bar = document.getElementById('club-viewer-bar-count');
	if (bar) bar.textContent = t('presence.watching_n', { n: formatCount(n) });
}

export function startPresence() {
	const session = newSession();
	let inflight = false;

	async function heartbeat() {
		if (inflight || document.hidden) return;
		inflight = true;
		try {
			const res = await fetch(apiUrl('/api/club/presence'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ session }),
				signal: AbortSignal.timeout?.(10_000),
			});
			if (res.ok) {
				const data = await res.json();
				showViewerCount(data?.count);
			}
		} catch {
			// Presence is decoration: a failed beat just keeps the last count.
		} finally {
			inflight = false;
		}
	}

	heartbeat();
	setInterval(heartbeat, HEARTBEAT_MS);
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) heartbeat();
	});
}

export function startReactions() {
	const layer = document.getElementById('club-reaction-canvas');
	const bar = document.getElementById('club-reactions');
	if (!layer || !bar) return;
	const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	bar.addEventListener('click', (e) => {
		const btn = e.target.closest('[data-react]');
		if (!btn) return;
		const emoji = EMOJIS[btn.dataset.react] || EMOJIS.fire;
		const n = reduced ? 1 : 3;
		for (let i = 0; i < n; i++) {
			const el = document.createElement('div');
			el.className = 'club-float-emoji';
			el.textContent = emoji;
			el.style.left = (30 + Math.random() * 40) + '%';
			const durationSec = 2 + Math.random();
			el.style.animationDuration = durationSec + 's';
			el.style.animationDelay = (i * 0.15) + 's';
			layer.appendChild(el);
			el.addEventListener('animationend', () => el.remove(), { once: true });
			// Suspended animations (hidden tab, reduced motion) never fire
			// animationend; the timer keeps a reaction spree from growing the DOM.
			setTimeout(() => el.remove(), (durationSec + 1) * 1000);
		}
	});
}

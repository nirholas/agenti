// The club without 3D: the fallback src/main.js loads when this browser cannot
// start WebGL (no GPU, a blocklisted driver, a locked-down or headless
// browser). Everything that is not a picture still works: the pole cards with
// their Tip buttons, the live tip feed, the leaderboard and the viewer count.
//
// It reuses the page's own markup (#club-poles, #club-tip-feed, #club-lb-rows)
// and the same API, so a tip paid here dances on every 3D screen in the room.

import { DANCES } from './club-dances.js';
import { apiUrl, dancerName, getConfig, priceLabel } from './config.js';
import { fromAtomics } from '../shared/money.js';
import { showViewerCount } from './club-presence.js';
import { dancerMeta } from './club-dancers.js';
import { formatCount, formatDecimal, formatTime, t } from './i18n/index.js';

const FEED_MAX = 20;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const seen = new Set();

function usd(atomics) {
	if (atomics == null) return '';
	try { return '$' + formatDecimal(fromAtomics(String(atomics), getConfig().decimals)); } catch { return ''; }
}

function setStatus(text, kind = 'info') {
	const el = document.getElementById('club-status');
	if (!el) return;
	el.textContent = text;
	el.dataset.kind = kind;
	el.hidden = false;
	clearTimeout(setStatus._t);
	setStatus._t = setTimeout(() => { el.hidden = true; }, 4000);
}

function setConnection(ok) {
	const dot = document.getElementById('club-conn-dot');
	const label = document.getElementById('club-conn-label');
	if (dot) dot.classList.toggle('is-offline', !ok);
	if (label) label.textContent = ok ? t('conn.connected') : t('conn.reconnecting');
}

function stripThreeD(reason) {
	document.body.classList.add('club-lite');
	for (const id of [
		'club-door', 'club-door-canvas', 'club-loader', 'club-journey', 'club-agent-switch',
		'club-minimap', 'club-controls-hint', 'club-door-prompt', 'club-bouncer-bubble',
		'club-joystick', 'club-bubbles', 'club-entrance', 'club-tags', 'club-venue-credit',
		'club-picker', 'club-audio-toggle', 'club-spatial-toggle',
	]) {
		document.getElementById(id)?.remove();
	}
	document.querySelectorAll('.club-toggle, .club-hint').forEach((el) => el.remove());

	const stage = document.getElementById('club-stage');
	const canvas = document.getElementById('club-canvas');
	canvas?.remove();
	if (stage && !stage.querySelector('.club-lite-notice')) {
		const notice = document.createElement('section');
		notice.className = 'club-lite-notice';
		notice.setAttribute('aria-labelledby', 'club-lite-title');
		notice.innerHTML = `
			<h2 id="club-lite-title">${esc(t(reason === 'forced' ? 'lite.title_forced' : 'lite.title_nowebgl'))}</h2>
			<p>${esc(t(reason === 'forced' ? 'lite.why_forced' : 'lite.why_nowebgl'))} ${esc(t('lite.body'))}</p>
			<p class="club-lite-mode">${esc(getConfig().payments === 'x402'
				? t('lite.mode_x402', { price: priceLabel('tip') })
				: t('lite.mode_demo'))}</p>`;
		stage.prepend(notice);
	}
}

function renderPoles(onTip) {
	const list = document.getElementById('club-poles');
	if (!list) return;
	list.replaceChildren();
	const looks = dancerMeta();
	for (const { id } of getConfig().dancers) {
		const name = dancerName(id);
		const card = document.createElement('div');
		card.className = 'club-pole-card';
		card.setAttribute('role', 'listitem');
		card.dataset.poleId = id;
		card.innerHTML = `
			<div class="club-pole-head">
				<div>
					<span class="club-dancer-name">${esc(name)}</span>
					<span class="club-dancer-bio">${esc(looks.find((d) => d.id === id)?.bio || '')}</span>
				</div>
			</div>
			<label class="club-pole-style">
				${esc(t('pole.style'))}
				<select class="club-pole-select" data-dancer="${id}" aria-label="${esc(t('pole.style_aria', { name }))}">
					${DANCES.map((d) => `<option value="${d.key}">${esc(d.label)}</option>`).join('')}
				</select>
			</label>
			<button type="button" class="club-tip-btn" data-dancer="${id}" aria-label="${esc(t('pole.tip_aria', { name, price: priceLabel('tip') }))}">${esc(t('pole.tip', { price: priceLabel('tip') }))}</button>`;
		list.appendChild(card);
	}
	list.addEventListener('click', (e) => {
		const btn = e.target.closest('.club-tip-btn');
		if (!btn || btn.disabled) return;
		const dancer = btn.dataset.dancer;
		const dance = list.querySelector(`.club-pole-select[data-dancer="${dancer}"]`)?.value || DANCES[0].key;
		onTip({ dancer, dance, button: btn });
	});
}

function renderTip(row, { live = false } = {}) {
	const feed = document.getElementById('club-tip-feed');
	if (!feed || !row) return;
	const id = row.ticket_id ?? row.ticketId;
	if (id) {
		if (seen.has(id)) return;
		seen.add(id);
	}
	feed.querySelector('.club-feed-empty')?.remove();
	feed.querySelector('.tws-es')?.remove();
	const who = row.payer ? `${row.payer.slice(0, 4)}…${row.payer.slice(-4)}` : t('common.someone');
	const time = formatTime(row.created_at ?? row.startsAt ?? Date.now());
	const el = document.createElement('div');
	el.className = 'club-tip-row' + (live ? ' is-live' : '');
	el.innerHTML = `
		<span class="club-tip-time">${esc(time)}</span>
		<span class="club-tip-mid"><span class="club-tip-who">${esc(who)}</span> ${esc(t('feed.tipped', { dancer: dancerName(row.dancer), dance: row.label ?? row.dance ?? '' }))}</span>
		<span class="club-tip-amt">${esc(usd(row.amount_atomics ?? row.amountAtomics))}</span>`;
	feed.prepend(el);
	for (const extra of Array.from(feed.children).slice(FEED_MAX)) extra.remove();
}

async function loadTips() {
	try {
		const res = await fetch(apiUrl('/api/club/tips?limit=20'), { cache: 'no-store' });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const { tips = [] } = await res.json();
		for (const t of tips.slice().reverse()) renderTip(t);
		const feed = document.getElementById('club-tip-feed');
		if (feed && !feed.children.length) feed.innerHTML = `<div class="club-feed-empty">${esc(t('feed.empty'))}</div>`;
	} catch {
		const st = document.getElementById('club-feed-status');
		if (st) { st.hidden = false; st.textContent = t('feed.history_failed'); st.dataset.kind = 'error'; }
	}
}

function subscribe() {
	if (typeof EventSource !== 'function') return;
	let delay = 1000;
	let lbRefreshTimer = 0;
	const open = () => {
		const es = new EventSource(apiUrl('/api/club/tips/stream'));
		es.addEventListener('hello', () => { delay = 1000; setConnection(true); });
		es.addEventListener('tip', (e) => {
			try { renderTip(JSON.parse(e.data), { live: true }); } catch {}
			// A burst of tips (agents tip in loops) refreshes the board once.
			clearTimeout(lbRefreshTimer);
			lbRefreshTimer = setTimeout(refreshLeaderboard, 1500);
		});
		es.addEventListener('presence', (e) => {
			try { showViewerCount(JSON.parse(e.data)?.count); } catch {}
		});
		es.onerror = () => {
			es.close();
			setConnection(false);
			setTimeout(open, delay);
			delay = Math.min(delay * 2, 30_000);
		};
	};
	open();
}

let lbWindow = 'day';
let lbSeq = 0;
async function refreshLeaderboard() {
	const rowsEl = document.getElementById('club-lb-rows');
	if (!rowsEl) return;
	const seq = ++lbSeq;
	const win = lbWindow;
	try {
		const res = await fetch(apiUrl(`/api/club/leaderboard?window=${encodeURIComponent(win)}`), { cache: 'no-store' });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const { rows = [] } = await res.json();
		if (seq !== lbSeq) return;
		if (!rows.some((r) => BigInt(r.total_atomics || '0') > 0n)) {
			rowsEl.innerHTML = `<div class="club-lb-empty">${esc(t('lb.empty_window'))}</div>`;
			return;
		}
		rowsEl.innerHTML = rows.map((r, i) => `
			<div class="club-lb-row">
				<span class="club-lb-rank${i < 3 ? ` is-${['gold', 'silver', 'bronze'][i]}` : ''}" aria-label="${esc(t('lb.rank', { n: i + 1 }))}">${i + 1}</span>
				<span class="club-lb-name">${esc(dancerName(r.dancer))}</span>
				<span class="club-lb-amt">${BigInt(r.total_atomics || '0') > 0n ? esc(usd(r.total_atomics)) : '—'}</span>
				<span class="club-lb-tips" aria-label="${esc(t('lb.tips', { n: Number(r.tip_count) || 0 }))}">${formatCount(Number(r.tip_count) || 0)}×</span>
			</div>`).join('');
	} catch {
		if (seq === lbSeq) rowsEl.innerHTML = `<div class="club-lb-empty club-lb-error">${esc(t('lb.unavailable'))}</div>`;
	}
}

function bindLeaderboardTabs() {
	const tabs = document.querySelectorAll('.club-lb-tab');
	for (const tab of tabs) {
		tab.addEventListener('click', () => {
			lbWindow = tab.dataset.window || 'day';
			for (const t of tabs) {
				const on = t === tab;
				t.classList.toggle('is-active', on);
				t.setAttribute('aria-selected', on ? 'true' : 'false');
			}
			refreshLeaderboard();
		});
	}
	document.getElementById('club-lb-details')?.setAttribute('open', '');
}

async function tip({ dancer, dance, button }) {
	if (button.getAttribute('aria-busy') === 'true') return;
	const label = button.textContent;
	// aria-busy rather than disabled: a disabled button drops keyboard focus,
	// and the checkout hands focus back to this button when it closes.
	button.setAttribute('aria-busy', 'true');
	button.textContent = t('pole.paying');
	try {
		const style = DANCES.find((d) => d.key === dance)?.label || dance;
		const out = await window.X402.pay({
			endpoint: apiUrl(`/api/x402/dance-tip?dancer=${encodeURIComponent(dancer)}&dance=${encodeURIComponent(dance)}`),
			merchant: getConfig().name,
			action: t('status.tip_action', { name: dancerName(dancer), dance: style }),
			autoConnect: true,
			autoClose: true,
		});
		const ticket = out?.result;
		if (!ticket?.ok) throw new Error(ticket?.message || t('status.tip_not_settled'));
		renderTip({
			ticket_id: ticket.ticketId, dancer: ticket.dancer, label: ticket.label, payer: ticket.payer,
			amount_atomics: ticket.amountAtomics, created_at: ticket.startsAt,
		}, { live: true });
		setStatus(t('status.dancing_for_you', { name: dancerName(ticket.dancer), dance: ticket.label }), 'ok');
		refreshLeaderboard();
	} catch (err) {
		if (err?.code !== 'cancelled') setStatus(err?.message || t('status.tip_failed'), 'error');
	} finally {
		button.removeAttribute('aria-busy');
		button.textContent = label;
	}
}

// On phones the panel is a bottom sheet. With no stage to look at, start it
// open so the Tip buttons are in reach, and keep the handle working.
function bindSheet() {
	const handle = document.getElementById('club-sheet-handle');
	const sheet = document.getElementById('club-right');
	if (!handle || !sheet) return;
	const set = (open) => {
		sheet.classList.toggle('is-expanded', open);
		handle.setAttribute('aria-expanded', open ? 'true' : 'false');
	};
	handle.addEventListener('click', () => set(!sheet.classList.contains('is-expanded')));
	if (window.matchMedia?.('(max-width: 800px)').matches) set(true);
}

/** @param {{ reason?: 'no-webgl' | 'forced' }} [opts] */
export function startLiteClub({ reason = 'no-webgl' } = {}) {
	stripThreeD(reason);
	bindSheet();
	renderPoles(tip);
	bindLeaderboardTabs();
	setConnection(true);
	loadTips();
	subscribe();
	refreshLeaderboard();
	setInterval(() => { if (!document.hidden) refreshLeaderboard(); }, 30_000);
}

// The checkout dialog and the demo toast, rendered in a shadow root so the
// club's stylesheet cannot reach in (and ours cannot leak out).
//
// Accessibility: role="dialog" + aria-modal with a labelled title, focus moves
// in on open and back to the opener on close, Tab is trapped inside, Escape
// closes (except while a payment is settling, when closing would hide a
// payment that is already on its way), and progress is announced through an
// aria-live region.

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.backdrop {
	position: fixed; inset: 0; z-index: 2147483000;
	display: grid; place-items: center; padding: 16px;
	background: rgba(4, 2, 8, 0.72);
	font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
	color: #f4eef8;
	animation: fade .16s ease-out;
}
.card {
	width: min(400px, 100%); max-height: calc(100dvh - 32px); overflow: auto;
	background: #140a1c; border: 1px solid rgba(255, 80, 200, .34); border-radius: 16px;
	box-shadow: 0 24px 80px rgba(0, 0, 0, .6), 0 0 40px rgba(255, 59, 214, .12);
	padding: 20px;
	animation: rise .2s ease-out;
}
.head { display: flex; align-items: flex-start; gap: 12px; }
.head-text { flex: 1; min-width: 0; }
.eyebrow { margin: 0 0 2px; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #c2a8d8; }
h2 { margin: 0; font-size: 18px; line-height: 1.25; color: #fff; overflow-wrap: anywhere; }
.x {
	flex: none; width: 34px; height: 34px; border-radius: 10px; border: 1px solid rgba(255,255,255,.14);
	background: transparent; color: #f4eef8; font-size: 18px; line-height: 1; cursor: pointer;
}
.x[aria-disabled="true"] { opacity: .35; cursor: not-allowed; }
.summary { margin: 16px 0 12px; display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; }
.summary dt { color: #c2a8d8; }
.summary dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.price { font-weight: 700; color: #fff; }
.note { margin: 0 0 12px; font-size: 12.5px; color: #c2a8d8; }
.status { min-height: 1.45em; margin: 8px 0 0; }
.status[data-kind="error"] { color: #ff9db0; }
.status[data-kind="ok"] { color: #8dffc6; }
.steps { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
.steps li { display: flex; gap: 8px; align-items: center; color: #8d7aa0; }
.steps li::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
.steps li[data-state="active"] { color: #fff; }
.steps li[data-state="active"]::before { background: #ff3bd6; box-shadow: 0 0 0 4px rgba(255, 59, 214, .2); animation: pulse 1s ease-in-out infinite; }
.steps li[data-state="done"] { color: #8dffc6; }
.wallets { display: grid; gap: 8px; margin-top: 12px; }
.btn {
	display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%;
	min-height: 44px; padding: 10px 14px; border-radius: 12px; cursor: pointer;
	border: 1px solid rgba(255, 80, 200, .34); background: rgba(255, 59, 214, .08); color: #fff;
	font: inherit; font-weight: 600; text-decoration: none;
}
.btn:hover { background: rgba(255, 59, 214, .16); }
.btn.primary { background: linear-gradient(135deg, #ff3bd6, #b84dff); border-color: transparent; }
.btn img { width: 22px; height: 22px; border-radius: 6px; }
.row { display: flex; gap: 8px; margin-top: 14px; }
.row .btn { flex: 1; }
a.link { color: #7fdcff; }
.btn:focus-visible, .x:focus-visible, a:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.toast {
	position: fixed; left: 50%; top: max(68px, calc(env(safe-area-inset-top) + 12px)); z-index: 2147483001;
	transform: translateX(-50%); max-width: calc(100vw - 32px);
	padding: 10px 16px; border-radius: 999px; background: #1d0f28; color: #fff;
	border: 1px solid rgba(255, 80, 200, .4); box-shadow: 0 10px 40px rgba(0,0,0,.5);
	font: 600 13px/1.3 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
	animation: rise .2s ease-out;
}
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@keyframes fade { from { opacity: 0; } }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
.toast { animation-name: toast; }
@keyframes toast { from { opacity: 0; transform: translate(-50%, 8px); } }
@keyframes pulse { 50% { box-shadow: 0 0 0 7px rgba(255, 59, 214, .05); } }
@media (prefers-reduced-motion: reduce) {
	.backdrop, .card, .toast, .steps li[data-state="active"]::before { animation: none; }
}
`;

import { t } from '../i18n/index.js';

// Labels resolve when the dialog renders, in the page's language.
const STEPS = [
	['connect', 'pay.step_connect'],
	['prepare', 'pay.step_prepare'],
	['sign', 'pay.step_sign'],
	['settle', 'pay.step_settle'],
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let hostEl = null;
let root = null;

function ensureRoot(doc) {
	if (root && hostEl?.isConnected) return root;
	hostEl = doc.createElement('x402-checkout');
	hostEl.setAttribute('data-x402-checkout', '');
	root = hostEl.attachShadow({ mode: 'open' });
	const style = doc.createElement('style');
	style.textContent = CSS;
	root.appendChild(style);
	doc.body.appendChild(hostEl);
	return root;
}

/**
 * Short, non-modal notice (the demo-mode "no money moved" toast).
 * @param {string} text
 * @param {{ doc?: Document, ms?: number, link?: { href: string, text: string }|null }} [opts]
 */
export function showToast(text, { doc = document, ms = 2600, link = null } = {}) {
	const r = ensureRoot(doc);
	r.querySelector('.toast')?.remove();
	const el = doc.createElement('div');
	el.className = 'toast';
	el.setAttribute('role', 'status');
	el.setAttribute('aria-live', 'polite');
	el.textContent = text;
	if (link?.href) {
		const a = doc.createElement('a');
		a.className = 'link';
		a.href = link.href;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		a.textContent = ` ${link.text || t('pay.details')}`;
		el.append(' ', a);
	}
	r.appendChild(el);
	setTimeout(() => el.remove(), ms);
	return el;
}

/**
 * Open the checkout dialog.
 * @param {{ doc?: Document, merchant: string, action: string, price: string, network: string,
 *   feeNote?: string|null, onClose: () => void }} opts
 */
export function openCheckout({ doc = document, merchant, action, price, network, feeNote = null, onClose }) {
	const r = ensureRoot(doc);
	r.querySelector('.backdrop')?.remove();
	const opener = doc.activeElement;
	let closable = true;
	let closed = false;

	const backdrop = doc.createElement('div');
	backdrop.className = 'backdrop';
	backdrop.innerHTML = `
		<div class="card" role="dialog" aria-modal="true" aria-labelledby="x402-title" aria-describedby="x402-status">
			<div class="head">
				<div class="head-text">
					<p class="eyebrow">${esc(merchant)}</p>
					<h2 id="x402-title">${esc(action)}</h2>
				</div>
				<button type="button" class="x" aria-label="${esc(t('pay.close'))}">&times;</button>
			</div>
			<dl class="summary">
				<dt>${esc(t('pay.price'))}</dt><dd class="price">${esc(price)}</dd>
				<dt>${esc(t('pay.network'))}</dt><dd>${esc(network)}</dd>
				<dt>${esc(t('pay.protocol'))}</dt><dd>x402</dd>
			</dl>
			${feeNote ? `<p class="note">${esc(feeNote)}</p>` : ''}
			<div class="body"></div>
			<p id="x402-status" class="status" role="status" aria-live="polite"></p>
		</div>`;
	r.appendChild(backdrop);
	const card = backdrop.querySelector('.card');
	const body = backdrop.querySelector('.body');
	const status = backdrop.querySelector('.status');
	const xBtn = backdrop.querySelector('.x');

	const focusables = () => Array.from(card.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));

	const requestClose = () => {
		if (!closable || closed) return;
		onClose?.();
	};
	xBtn.addEventListener('click', requestClose);
	backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) requestClose(); });
	backdrop.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			e.preventDefault();
			requestClose();
			return;
		}
		if (e.key !== 'Tab') return;
		const items = focusables();
		if (!items.length) return;
		const first = items[0];
		const last = items[items.length - 1];
		const active = r.activeElement;
		if (e.shiftKey && (active === first || !card.contains(active))) { e.preventDefault(); last.focus(); }
		else if (!e.shiftKey && (active === last || !card.contains(active))) { e.preventDefault(); first.focus(); }
	});
	// Keep the club's own key handlers (Escape leaves the door, digits switch
	// cameras) from firing underneath the dialog.
	backdrop.addEventListener('keyup', (e) => e.stopPropagation());
	queueMicrotask(() => xBtn.focus());

	const setStatus = (text, kind) => {
		status.textContent = text || '';
		if (kind) status.dataset.kind = kind;
		else delete status.dataset.kind;
	};

	const focusFirstAction = () => {
		const btn = body.querySelector('.btn');
		(btn || xBtn).focus();
	};

	return {
		setClosable(v) {
			closable = !!v;
			xBtn.setAttribute('aria-disabled', closable ? 'false' : 'true');
			xBtn.title = closable ? '' : t('pay.settling_wait');
		},
		/** @param {Array<{ id: string, name: string, icon: string }>} wallets */
		showWallets(wallets, onPick) {
			body.innerHTML = `<div class="wallets" role="group" aria-label="${esc(t('pay.choose_wallet_group'))}">${wallets.map((w, i) => `
				<button type="button" class="btn" data-i="${i}">${w.icon ? `<img src="${esc(w.icon)}" alt="">` : ''}${esc(w.name)}</button>`).join('')}
			</div>`;
			body.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => onPick(wallets[Number(b.dataset.i)])));
			setStatus(t('pay.choose_wallet'));
			focusFirstAction();
		},
		/** @param {Array<{ name: string, url: string }>} links */
		showNoWallet(links, onRetry) {
			body.innerHTML = `
				<p>${esc(t('pay.no_wallet_body'))}</p>
				<div class="wallets">${links.map((l) => `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(t('pay.get_wallet', { name: l.name }))}</a>`).join('')}</div>
				<div class="row"><button type="button" class="btn primary" data-retry>${esc(t('pay.installed_retry'))}</button></div>`;
			body.querySelector('[data-retry]').addEventListener('click', onRetry);
			setStatus(t('pay.no_wallet_status'), 'error');
			focusFirstAction();
		},
		progress(step, text) {
			const idx = STEPS.findIndex(([k]) => k === step);
			let list = body.querySelector('.steps');
			if (!list) {
				body.innerHTML = `<ol class="steps">${STEPS.map(([k, label]) => `<li data-step="${k}">${esc(t(label))}</li>`).join('')}</ol>`;
				list = body.querySelector('.steps');
			}
			list.querySelectorAll('li').forEach((li, i) => {
				li.dataset.state = i < idx ? 'done' : i === idx ? 'active' : 'todo';
				if (i === idx) li.setAttribute('aria-current', 'step');
				else li.removeAttribute('aria-current');
			});
			setStatus(text);
			if (!card.contains(r.activeElement)) xBtn.focus();
		},
		success({ text, explorerUrl }) {
			body.innerHTML = `
				<ol class="steps">${STEPS.map(([k, label]) => `<li data-step="${k}" data-state="done">${esc(t(label))}</li>`).join('')}</ol>
				${explorerUrl ? `<p><a class="link" href="${esc(explorerUrl)}" target="_blank" rel="noopener noreferrer">${esc(t('pay.view_solscan'))}</a></p>` : ''}
				<div class="row"><button type="button" class="btn primary" data-done>${esc(t('pay.done'))}</button></div>`;
			body.querySelector('[data-done]').addEventListener('click', () => onClose?.('done'));
			setStatus(text, 'ok');
			focusFirstAction();
		},
		error({ message, onRetry, retryLabel = t('common.try_again'), onAlt = null, altLabel = '' }) {
			body.innerHTML = `<div class="row">
				${onRetry ? `<button type="button" class="btn primary" data-retry>${esc(retryLabel)}</button>` : ''}
				${onAlt ? `<button type="button" class="btn" data-alt>${esc(altLabel)}</button>` : ''}
				<button type="button" class="btn" data-cancel>${esc(t('common.close'))}</button></div>`;
			body.querySelector('[data-retry]')?.addEventListener('click', onRetry);
			body.querySelector('[data-alt]')?.addEventListener('click', onAlt);
			body.querySelector('[data-cancel]').addEventListener('click', () => onClose?.());
			setStatus(message, 'error');
			focusFirstAction();
		},
		close() {
			if (closed) return;
			closed = true;
			backdrop.remove();
			// Next task: the caller usually re-enables the button that opened the
			// checkout once pay() settles, and a disabled button cannot take focus.
			setTimeout(() => {
				try { if (opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true }); } catch {}
			}, 0);
		},
		get element() { return card; },
	};
}

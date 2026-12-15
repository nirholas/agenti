// The dance styles the club sells. Shared by the server (server/routes/dance-tip.mjs),
// the in-browser API of the static demo (src/static-api/) and the client menu
// (src/club-dances.js mirrors the order and labels; tests/club-dances.test.js
// keeps the two in step). Isomorphic: no Node or DOM APIs.
//
// `track` names map to public/club/audio/<track>.{ogg,mp3}. Sequence styles
// chain clips back-to-back; `pole: true` turns the dancer into the pole.

export const STYLES = Object.freeze({
	// Free-floor (existing): single clip looped for the full duration.
	hiphop:   { clip: 'dance',    label: 'Hip Hop',  loop: true, durationSec: 12, track: 'hiphop' },
	rumba:    { clip: 'rumba',    label: 'Rumba',    loop: true, durationSec: 14, track: 'rumba' },
	silly:    { clip: 'silly',    label: 'Silly',    loop: true, durationSec: 10, track: 'silly' },
	thriller: { clip: 'thriller', label: 'Thriller', loop: true, durationSec: 14, track: 'thriller' },
	capoeira: { clip: 'capoeira', label: 'Capoeira', loop: true, durationSec: 12, track: 'capoeira' },
	// 16.1s of choreography, the longest single-clip style on the stage: booked
	// for one full pass rather than cut mid-routine.
	offabean: { clip: 'av-offabean-dance', label: 'Offabean', loop: true, durationSec: 16, track: 'hiphop' },

	// Pole work: `pole: true` tells the /club stage to turn the dancer into the
	// pole and dance against it (back to the crowd) rather than facing out like
	// the free-floor styles. The twerk loops on the pole for the full duration.
	twerk: {
		clip: 'twerk', label: 'Pole Twerk', loop: true, durationSec: 12,
		track: 'pole', pole: true,
	},

	// Choreographed routines: sequences chain multiple clips back-to-back at
	// PoleStation playback time (the feature free-floor styles lack). Every clip
	// here is a real, deployed entry in /animations/manifest.json so the routine
	// always performs; durationSec is the sum of the steps. The audio loop
	// crossfades to the dedicated `pole` track (/public/club/audio/pole.*).
	spin: {
		label: 'Spin',
		durationSec: 10,
		track: 'pole',
		sequence: [
			{ clip: 'capoeira', durationSec: 6 },
			{ clip: 'dance',    durationSec: 4 },
		],
	},
	climb: {
		label: 'Slow Burn',
		durationSec: 14,
		track: 'pole',
		sequence: [
			{ clip: 'thriller', durationSec: 7 },
			{ clip: 'capoeira', durationSec: 4 },
			{ clip: 'dance',    durationSec: 3 },
		],
	},
	combo: {
		label: 'Full Combo',
		durationSec: 18,
		track: 'pole',
		sequence: [
			{ clip: 'rumba',    durationSec: 4 },
			{ clip: 'capoeira', durationSec: 4 },
			{ clip: 'thriller', durationSec: 4 },
			{ clip: 'silly',    durationSec: 3 },
			{ clip: 'dance',    durationSec: 3 },
		],
	},
});

/** Stage slots a tip can book. */
export const DANCER_IDS = Object.freeze(['1', '2', '3']);

/**
 * The choreography a spectator needs to replay a tip row, or null for a style
 * this build no longer sells.
 * @param {string} key
 */
export function styleChoreography(key) {
	const style = Object.hasOwn(STYLES, key) ? STYLES[key] : null;
	if (!style) return null;
	const out = { durationSec: style.durationSec, track: style.track };
	if (style.pole) out.pole = true;
	if (style.sequence) out.sequence = style.sequence;
	return out;
}

export class InputError extends Error {
	/** @param {string} code @param {string} message */
	constructor(code, message) {
		super(message);
		this.name = 'InputError';
		this.status = 400;
		this.code = code;
	}
}

/** Resolve a `dance` query value to a normalized style descriptor. */
export function pickStyle(name) {
	const key = String(name ?? '').trim().toLowerCase();
	const style = Object.hasOwn(STYLES, key) ? STYLES[key] : null;
	if (!style) throw new InputError('unknown_dance', `Unknown dance "${String(name ?? '').slice(0, 40)}". Pick one of: ${Object.keys(STYLES).join(', ')}.`);
	return {
		key,
		label: style.label,
		durationSec: style.durationSec,
		track: style.track,
		clip: style.clip ?? style.sequence?.[0]?.clip ?? null,
		loop: style.loop ?? false,
		pole: style.pole ?? false,
		sequence: style.sequence,
	};
}

/** Validate a `dancer` query value against the stage slots. */
export function pickDancer(raw, ids = DANCER_IDS) {
	const id = String(raw ?? '').trim();
	if (ids.includes(id)) return id;
	throw new InputError('unknown_dancer', `dancer must be one of ${ids.join(', ')}; got "${String(raw ?? '').slice(0, 20)}"`);
}

/**
 * The ticket a settled tip returns. Pure.
 * @param {{ dancer: string, style: ReturnType<typeof pickStyle>, now?: Date, payer?: string|null,
 *   requirement?: { network?: string, amount?: string, asset?: string }|null, ticketId: string,
 *   transaction?: string|null, demo?: boolean }} p
 */
export function buildTicket({ dancer, style, now = new Date(), payer = null, requirement = null, ticketId, transaction = null, demo = false }) {
	const ends = new Date(now.getTime() + style.durationSec * 1000);
	const ticket = {
		ok: true,
		ticketId,
		dancer,
		dance: style.key,
		clip: style.clip,
		label: style.label,
		loop: style.loop,
		durationSec: style.durationSec,
		track: style.track,
		startsAt: now.toISOString(),
		endsAt: ends.toISOString(),
		payer,
		network: requirement?.network ?? null,
		amountAtomics: requirement?.amount ?? null,
		asset: requirement?.asset ?? null,
		transaction,
	};
	if (style.pole) ticket.pole = true;
	if (style.sequence) ticket.sequence = style.sequence;
	if (demo) ticket.demo = true;
	return ticket;
}

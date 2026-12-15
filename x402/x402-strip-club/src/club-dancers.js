// The three dancers' looks: bio, accent palette and the avatar each wears.
//
// Stage names come from the server (CLUB_DANCERS, served in /api/club/config)
// so the feed, the leaderboard and the cards agree; the names here are the
// defaults when the config does not set them. `avatar` is a GLB path on
// CLUB_ASSET_ORIGIN (or any absolute URL); `avatarId` instead resolves an
// avatar through <asset origin>/api/avatars/:id.
//
// Every rig listed is one the clip library can drive (idle, walk and the dance
// clips retarget onto it), so no dancer ever stands in a T-pose. Swap a rig
// only for another that retargets cleanly; the club falls back to the default
// rig if one does not.

import { getConfig } from './config.js';
import { t } from './i18n/index.js';

export const DANCER_LOOKS = Object.freeze([
	Object.freeze({ id: '1', name: 'Nyx', bio: 'Neon pink. Fast, precise, all sharp angles.', palette: 'pink', avatar: '/avatars/default.glb' }),
	Object.freeze({ id: '2', name: 'Ari', bio: 'Cyan cool. Fluid, hypnotic, never rushed.', palette: 'cyan', avatar: '/avatars/michelle.glb' }),
	Object.freeze({ id: '3', name: 'Sable', bio: 'Amber glow. Slow builds, big finishes.', palette: 'amber', avatar: '/avatars/realistic-female.glb' }),
]);

/** The looks with the configured stage names applied. */
export function dancerMeta() {
	const dancers = getConfig().dancers || [];
	return DANCER_LOOKS.map((look) => ({
		...look,
		name: dancers.find((d) => d.id === look.id)?.name || look.name,
		bio: t(`dancer.bio.${look.id}`) === `dancer.bio.${look.id}` ? look.bio : t(`dancer.bio.${look.id}`),
	}));
}

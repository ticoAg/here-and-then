import { isSameSpot, sameSpotBox } from '@hereandthen/core';
import { and, asc, desc, eq, ne } from 'drizzle-orm';

import { cloudPhotos, user, type Db } from '../db';
import { compareNewest, photoColumns, toPublicPhotos, type PublicPhoto } from './photo-detail-dto';
import { publicPhotoFilter } from './photos';

// Same-spot matching on the server (docs/tech-stack.md 7.4, decision 10): the `pub_*` columns
// narrow the candidates to a box around the base photo with a known heading and an exact
// position; each candidate is then rebuilt from its stored columns and the owner's zones as they
// are now, and `isSameSpot` runs on those public values, never on the stored ones. A photo whose
// owner hid the heading or published a ~500 m position has neither in its public values, so it
// cannot match, whatever its stored columns say.

/**
 * Most candidates read from the box. A box of 100 m has few photos in practice; the cap only
 * bounds the work for a spot that is a popular viewpoint.
 */
export const SAME_SPOT_CANDIDATE_LIMIT = 1000;

/** The public photos that are a same-spot match of `base`, newest first; never `base` itself. */
export async function findSameSpot(db: Db, base: PublicPhoto): Promise<PublicPhoto[]> {
  const box = sameSpotBox(base.dto);
  if (!box) return [];
  const rows = await db
    .select(photoColumns)
    .from(cloudPhotos)
    .innerJoin(user, eq(user.id, cloudPhotos.ownerId))
    .where(
      and(
        publicPhotoFilter({ bbox: box, headingOnly: true }),
        eq(cloudPhotos.pubApprox, false),
        ne(cloudPhotos.id, base.dto.id),
      ),
    )
    .orderBy(desc(cloudPhotos.pubTakenDate), asc(cloudPhotos.id))
    .limit(SAME_SPOT_CANDIDATE_LIMIT)
    .all();

  const matches = (await toPublicPhotos(db, rows)).filter(
    (p) => p.dto.id !== base.dto.id && isSameSpot(base.dto, p.dto),
  );
  return matches.sort((a, b) =>
    compareNewest({ date: a.dto.takenDate, id: a.dto.id }, { date: b.dto.takenDate, id: b.dto.id }),
  );
}

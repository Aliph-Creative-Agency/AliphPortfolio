// GET /api/admin/logos: every ACTIVE logo (a 'deleted' one is a staged removal
// and stays out), in strip order, with what the panel needs: the optimistic-
// lock rev, whether it is live and whether the draft differs from what is
// live (moved or new).

import type { Env } from "../index";
import { MEDIA_ORIGIN } from "../gallery/upload";
import { logoFromRow, logoPublishedJson, type LogoRow } from "../store";

export interface AdminLogo {
  id: string;
  key: string;
  /** the public address of the file (media.aliphcreative.com) */
  url: string;
  /** the admin-only preview address, works locally too */
  preview: string;
  w: number;
  h: number;
  position: number;
  /** optimistic lock: send it back with DELETE / order */
  rev: number;
  /** a published copy exists */
  published: boolean;
  /** the draft differs from the published copy (always true when unpublished) */
  changed: boolean;
}

type Row = LogoRow & { rev: number; published_json: string | null };

export function adminLogo(r: Row): AdminLogo {
  return {
    id: r.id,
    key: r.key,
    url: `${MEDIA_ORIGIN}/${r.key}`,
    preview: `/api/admin/media/${r.key}`,
    w: r.w,
    h: r.h,
    position: r.position,
    rev: r.rev,
    published: r.published_json !== null,
    // publish writes exactly logoPublishedJson(logo, its index) (CONTENT_API "Publish")
    changed: r.published_json !== logoPublishedJson(logoFromRow(r), r.position),
  };
}

const SQL = "SELECT id, key, w, h, position, rev, published_json FROM logos";

export async function logosList(env: Env): Promise<AdminLogo[]> {
  const { results } = await env.DB.prepare(`${SQL} WHERE state = 'active' ORDER BY position, id`).all<Row>();
  // positions are kept 0..n-1 by the writes; the strip index is what publish writes
  return results.map((r, i) => adminLogo({ ...r, position: i }));
}

export async function readLogo(env: Env, id: string): Promise<AdminLogo | null> {
  return (await logosList(env)).find((l) => l.id === id) ?? null;
}

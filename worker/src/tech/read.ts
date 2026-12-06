// GET /api/admin/tech: every ACTIVE Tech solutions profile (a 'deleted' one is
// a staged removal and stays out), in section order, with what the panel needs:
// the optimistic-lock rev, whether it is live, whether the draft differs from
// what is live (edited, moved or new), and preview addresses for its pictures.

import type { Env } from "../index";
import { TECH_COLS, techFromRow, techPublishedJson, type TechProfile, type TechRow } from "../store";
import { TECH_TYPES } from "../shared/regions.mjs";

export interface AdminTech extends TechProfile {
  position: number;
  /** optimistic lock: send it back with PUT / DELETE / order */
  rev: number;
  /** a published copy exists */
  published: boolean;
  /** the draft differs from the published copy (always true when unpublished) */
  changed: boolean;
  /** where the admin can show each picture: a site path as it is, an upload
   *  through the admin media route (works locally too) */
  previews: { cover: string; shots: string[] };
}

type Row = TechRow & { rev: number; published_json: string | null };

/** The admin preview address of an image ref ("" stays ""). */
export const previewOf = (ref: string): string => (!ref ? "" : ref.startsWith("/") ? ref : `/api/admin/media/${ref}`);

export function adminTech(r: Row, position: number): AdminTech {
  const t = techFromRow(r);
  return {
    ...t,
    position,
    rev: r.rev,
    published: r.published_json !== null,
    // publish writes exactly techPublishedJson(profile, its index) (CONTENT_API "Publish")
    changed: r.published_json !== techPublishedJson(t, position),
    previews: { cover: previewOf(t.cover), shots: t.shots.map(previewOf) },
  };
}

export async function techList(env: Env): Promise<AdminTech[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${TECH_COLS}, rev, published_json FROM tech WHERE state = 'active' ORDER BY position, id`,
  ).all<Row>();
  // positions are kept 0..n-1 by the writes; the section index is what publish writes
  return results.map((r, i) => adminTech(r, i));
}

export async function readTech(env: Env, id: string): Promise<AdminTech | null> {
  return (await techList(env)).find((t) => t.id === id) ?? null;
}

/** The types the panel offers, with their English and Arabic names. */
export const techTypes = () => TECH_TYPES.map(({ id, en, ar }) => ({ id, en, ar }));

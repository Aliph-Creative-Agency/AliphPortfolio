// Types for merge.mjs (plain ESM, mirrored into main.js by the boot merge).
import type { Tables } from "./regions.mjs";
/** A gallery item (store.ts GalleryItem). */
export interface MergeGalleryItem {
  id: string;
  src?: string;
  poster?: string;
  cat?: string;
  sub?: string;
  ratio?: number;
  date?: string;
  alt?: { ar?: string; en?: string };
  hidden?: boolean;
  sort?: number;
}
/** A Tech solutions profile (store.ts TechProfile). */
export interface MergeTechProfile {
  id: string;
  name: { ar: string; en: string };
  tagline: { ar: string; en: string };
  desc: { ar: string; en: string };
  body: { ar: string; en: string };
  type: string;
  url: string;
  date: string;
  cover: string;
  shots: readonly string[];
}
/** The published snapshot fields the merge reads (store.ts Snapshot). */
export interface MergeSnapshot {
  text?: Record<string, { ar?: string; en?: string }>;
  gallery?: readonly MergeGalleryItem[];
  tech?: readonly MergeTechProfile[];
}
export function fieldPath(T: Tables, key: string): (string | number)[] | null;
export function projectRow(t: MergeTechProfile): Record<string, any>;
export function mergeContent<T extends Tables>(T: T, s: MergeSnapshot | null | undefined): T;

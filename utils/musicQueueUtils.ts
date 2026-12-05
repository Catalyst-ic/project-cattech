import { QueueItem } from '../types';
import { cleanTrackTitle } from '../services/musicSearchService';

export interface QueueItemMeta {
  title: string;
  artist: string;
  coverUrl?: string;
}

export interface QueueMovePlacement {
  position?: number;
  before?: string;
  after?: string;
  to?: string;
}

export interface QueueAddPlacement {
  position?: number;
  before?: string;
  after?: string;
  next?: boolean;
}

const ENGLISH_ORDINALS: Record<string, number> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  sixth: 6,
  '6th': 6,
  seventh: 7,
  '7th': 7,
  eighth: 8,
  '8th': 8,
  ninth: 9,
  '9th': 9,
  tenth: 10,
  '10th': 10,
};

const queueMetaCache = new Map<string, QueueItemMeta>();

export function normalizeQueueMetaKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function getCachedQueueMeta(query: string): QueueItemMeta | undefined {
  const key = normalizeQueueMetaKey(query);
  if (!key) return undefined;
  return queueMetaCache.get(key);
}

export function setCachedQueueMeta(query: string, meta: QueueItemMeta): void {
  const key = normalizeQueueMetaKey(query);
  if (!key) return;
  queueMetaCache.set(key, meta);
}

export function clearCachedQueueMeta(): void {
  queueMetaCache.clear();
}

export function getQueueItemDisplay(
  item: QueueItem,
  cachedMeta?: QueueItemMeta
): QueueItemMeta {
  const fallback = cleanTrackTitle(item.query, '');
  const meta = cachedMeta ?? getCachedQueueMeta(item.query);
  return {
    title: meta?.title?.trim() || item.title?.trim() || fallback.title || item.query.trim(),
    artist: meta?.artist?.trim() || item.artist?.trim() || fallback.artist || '',
    coverUrl: meta?.coverUrl || item.coverUrl,
  };
}

function tokenizeForMatch(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return matches ? matches : [];
}

/**
 * Shared queue song reference resolver for `remove`, `move` (`target`, `before`, `after`),
 * and `add` (`before`, `after`).
 * - Numeric values / digits ("1", "2", ...): 1-based position (null if out of range).
 * - "next": index 0.
 * - "last": queue.length - 1.
 * - English ordinals ("first" through "tenth", plus "1st"-"10th"): 1-based position.
 * - Any other text: Tier 1 lowercase substring (`includes`), then Tier 2 word overlap
 *   against title, artist, and query. Returns best matching index or null.
 */
export function resolveQueueIndex(
  queue: readonly QueueItem[],
  target: string | number,
  metaLookup?: ReadonlyMap<string, QueueItemMeta>
): number | null {
  if (!Array.isArray(queue) || queue.length === 0) {
    return null;
  }

  if (typeof target === 'number') {
    if (!Number.isInteger(target) || target < 1 || target > queue.length) {
      return null;
    }
    return target - 1;
  }

  const trimmed = target.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    const pos = Number.parseInt(trimmed, 10);
    if (pos < 1 || pos > queue.length) {
      return null;
    }
    return pos - 1;
  }

  const needle = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (needle === 'next') {
    return 0;
  }
  if (needle === 'last') {
    return queue.length - 1;
  }

  const ordinalPos = ENGLISH_ORDINALS[needle];
  if (ordinalPos !== undefined) {
    if (ordinalPos < 1 || ordinalPos > queue.length) {
      return null;
    }
    return ordinalPos - 1;
  }

  const needleTokens = tokenizeForMatch(needle);
  const needleTokenSet = new Set(needleTokens);

  let bestIndex: number | null = null;
  let bestScore = -1;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    const cached = metaLookup
      ? metaLookup.get(normalizeQueueMetaKey(item.query))
      : getCachedQueueMeta(item.query);
    const display = getQueueItemDisplay(item, cached);

    const fields = [display.title, display.artist, item.query]
      .map((s) => (s || '').trim().toLowerCase().replace(/\s+/g, ' '))
      .filter(Boolean);

    // Tier 1: lowercase contains
    let tier1Score = 0;
    for (let fIdx = 0; fIdx < fields.length; fIdx++) {
      const field = fields[fIdx];
      if (field === needle) {
        tier1Score = Math.max(tier1Score, 200 - fIdx);
      } else if (field.startsWith(needle)) {
        tier1Score = Math.max(tier1Score, 150 + (needle.length / Math.max(1, field.length)) * 20 - fIdx);
      } else if (field.includes(needle)) {
        tier1Score = Math.max(tier1Score, 110 + (needle.length / Math.max(1, field.length)) * 20 - fIdx);
      }
    }

    let score = tier1Score;

    // Tier 2: word overlap when no direct substring match occurred
    if (score === 0 && needleTokenSet.size > 0) {
      const itemTokenSet = new Set<string>();
      for (const field of fields) {
        for (const token of tokenizeForMatch(field)) {
          itemTokenSet.add(token);
        }
      }

      if (itemTokenSet.size > 0) {
        let overlap = 0;
        for (const tok of needleTokenSet) {
          if (itemTokenSet.has(tok)) {
            overlap += 1;
          }
        }
        if (overlap > 0) {
          const recall = overlap / needleTokenSet.size;
          const jaccard = overlap / (needleTokenSet.size + itemTokenSet.size - overlap);
          // Scale into (0, 100) so any Tier 1 substring match strictly beats Tier 2
          score = recall * 60 + jaccard * 30 + Math.min(overlap, 9);
        }
      }
    }

    if (score > bestScore && score > 0) {
      bestScore = score;
      bestIndex = i;
    }
  }

  return bestIndex;
}

export const resolveQueueRemoveIndex = resolveQueueIndex;

export function moveQueueItemAtIndex(
  queue: readonly QueueItem[],
  fromIndex: number,
  toIndex: number
): QueueItem[] {
  if (
    fromIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex < 0 ||
    toIndex >= queue.length ||
    fromIndex === toIndex
  ) {
    return [...queue];
  }
  const next = [...queue];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
}

export function resolveMoveDestinationIndex(
  queue: readonly QueueItem[],
  fromIndex: number,
  placement: QueueMovePlacement,
  metaLookup?: ReadonlyMap<string, QueueItemMeta>
): number | null {
  if (fromIndex < 0 || fromIndex >= queue.length) {
    return null;
  }

  if (typeof placement.to === 'string' && placement.to.trim()) {
    const dest = placement.to.trim().toLowerCase();
    if (dest === 'next') return 0;
    if (dest === 'last') return queue.length - 1;
    return null;
  }

  if (typeof placement.position === 'number' && Number.isFinite(placement.position)) {
    const pos = Math.trunc(placement.position);
    if (pos < 1) return null;
    return Math.min(queue.length - 1, pos - 1);
  }

  if (typeof placement.before === 'string' && placement.before.trim()) {
    const refIdx = resolveQueueIndex(queue, placement.before, metaLookup);
    if (refIdx === null) return null;
    if (fromIndex === refIdx) return fromIndex;
    return fromIndex < refIdx ? refIdx - 1 : refIdx;
  }

  if (typeof placement.after === 'string' && placement.after.trim()) {
    const refIdx = resolveQueueIndex(queue, placement.after, metaLookup);
    if (refIdx === null) return null;
    if (fromIndex === refIdx) return fromIndex;
    return fromIndex < refIdx ? refIdx : Math.min(queue.length - 1, refIdx + 1);
  }

  return null;
}

export function insertQueueItemsAtPlacement(
  queue: readonly QueueItem[],
  items: readonly QueueItem[],
  placement?: QueueAddPlacement,
  metaLookup?: ReadonlyMap<string, QueueItemMeta>
): { queue: QueueItem[]; resolved: boolean } {
  if (!Array.isArray(items) || items.length === 0) {
    return { queue: [...queue], resolved: false };
  }

  let insertIndex = queue.length;

  if (placement?.next === true) {
    insertIndex = 0;
  } else if (typeof placement?.position === 'number' && Number.isFinite(placement.position)) {
    const pos = Math.trunc(placement.position);
    if (pos < 1) {
      return { queue: [...queue], resolved: false };
    }
    insertIndex = Math.min(queue.length, pos - 1);
  } else if (typeof placement?.before === 'string' && placement.before.trim()) {
    const refIdx = resolveQueueIndex(queue, placement.before, metaLookup);
    if (refIdx === null) {
      return { queue: [...queue], resolved: false };
    }
    insertIndex = refIdx;
  } else if (typeof placement?.after === 'string' && placement.after.trim()) {
    const refIdx = resolveQueueIndex(queue, placement.after, metaLookup);
    if (refIdx === null) {
      return { queue: [...queue], resolved: false };
    }
    insertIndex = Math.min(queue.length, refIdx + 1);
  }

  const next = [...queue];
  next.splice(insertIndex, 0, ...items);
  return { queue: next, resolved: true };
}

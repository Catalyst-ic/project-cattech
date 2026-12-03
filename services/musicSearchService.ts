export interface MusicSearchTrack {
    title: string;
    artist: string;
    coverUrl?: string;
    videoId: string;
    candidates: string[];
    durationSec: number;
    genre: undefined;
}

export interface TrackMetadata {
    title: string;
    artist: string;
    album?: string;
    year?: string;
    genre?: string;
    coverUrl?: string;
}

interface ApiMusicSearchResult {
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
    thumbnail: string;
}

const JUNK_BRACKET_RE = /\b(lyrics?|official|video|audio|hd|4k|remaster(?:ed)?|visuali[sz]er|music\s+video)\b/i;

function cleanChannelName(channel: string): string {
    return channel
        .replace(/\s*-\s*topic$/i, '')
        .replace(/vevo$/i, '')
        .replace(/\bofficial\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function cleanTrackTitle(rawTitle: string, channel: string): { title: string; artist: string } {
    const cleanedTitle = rawTitle
        .replace(/\[[^\]]*\]|\([^)]*\)/g, (segment) => (JUNK_BRACKET_RE.test(segment) ? '' : segment))
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–—|]+|[\s\-–—|]+$/g, '')
        .trim();

    const fallbackArtist = cleanChannelName(channel || '') || (channel || '').trim();
    const parts = cleanedTitle.split(/\s+[-–—]\s+/);

    if (parts.length >= 2) {
        const artistPart = parts[0].trim();
        const songPart = parts.slice(1).join(' - ').trim();
        if (artistPart && songPart) {
            return {
                title: songPart,
                artist: artistPart,
            };
        }
    }

    return {
        title: cleanedTitle || rawTitle.trim(),
        artist: fallbackArtist,
    };
}

interface ITunesSongResult {
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    releaseDate?: string;
    primaryGenreName?: string;
    artworkUrl100?: string;
}

const CLIENT_TRACK_CACHE_TTL_MS = 10 * 60 * 1000;

interface ClientTrackCacheEntry {
    track: MusicSearchTrack | null;
    expiresAt: number;
}

interface TrackMetaCacheEntry {
    meta: TrackMetadata | null;
    expiresAt: number;
}

const clientTrackCache = new Map<string, ClientTrackCacheEntry>();
const inFlightTrackSearches = new Map<string, Promise<MusicSearchTrack | null>>();
const clientMetaCache = new Map<string, TrackMetaCacheEntry>();
const inFlightMetaSearches = new Map<string, Promise<TrackMetadata | null>>();

function getNormalizedSearchKey(query: string, mode: 'original' | 'karaoke'): string {
    const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const searchQuery =
        mode === 'karaoke' && !/\bkaraoke\b/i.test(normalized)
            ? `${normalized} karaoke`
            : normalized;
    return `${mode}::${searchQuery}`;
}

export function getCachedClientTrack(
    query: string,
    mode: 'original' | 'karaoke' = 'original'
): MusicSearchTrack | null {
    const key = getNormalizedSearchKey(query, mode);
    const cached = clientTrackCache.get(key);
    if (!cached) return null;
    if (Date.now() >= cached.expiresAt) {
        clientTrackCache.delete(key);
        return null;
    }
    return cached.track;
}

export async function fetchTrackMeta(song: string, artist: string): Promise<TrackMetadata | null> {
    const cleanSong = song.trim();
    const cleanArtist = artist.trim();
    const term = [cleanSong, cleanArtist].filter(Boolean).join(' ');
    if (!term) return null;

    const metaKey = `${cleanSong.toLowerCase()}::${cleanArtist.toLowerCase()}`;
    const cachedMeta = clientMetaCache.get(metaKey);
    if (cachedMeta) {
        if (Date.now() < cachedMeta.expiresAt) {
            return cachedMeta.meta;
        }
        clientMetaCache.delete(metaKey);
    }

    const existingPromise = inFlightMetaSearches.get(metaKey);
    if (existingPromise) {
        return existingPromise;
    }

    const promise = (async (): Promise<TrackMetadata | null> => {
        try {
            const res = await fetch(
                `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=3`
            );
            if (!res.ok) return null;

            const data = (await res.json()) as { results?: ITunesSongResult[] };
            const results = Array.isArray(data.results) ? data.results : [];
            if (results.length === 0) {
                clientMetaCache.set(metaKey, { meta: null, expiresAt: Date.now() + CLIENT_TRACK_CACHE_TTL_MS });
                return null;
            }

            const normalizedArtist = cleanArtist.toLowerCase();
            const match = results.find((item) => {
                if (!item.artistName) return false;
                if (!normalizedArtist) return true;
                return item.artistName.toLowerCase().includes(normalizedArtist);
            });

            if (!match) {
                clientMetaCache.set(metaKey, { meta: null, expiresAt: Date.now() + CLIENT_TRACK_CACHE_TTL_MS });
                return null;
            }

            const releaseYear =
                typeof match.releaseDate === 'string' && /^\d{4}/.test(match.releaseDate)
                    ? match.releaseDate.slice(0, 4)
                    : undefined;

            const coverUrl =
                typeof match.artworkUrl100 === 'string' && match.artworkUrl100
                    ? match.artworkUrl100.replace(/100x100/g, '600x600')
                    : undefined;

            const meta: TrackMetadata = {
                title: match.trackName?.trim() || cleanSong,
                artist: match.artistName?.trim() || cleanArtist,
                album: match.collectionName?.trim() || undefined,
                year: releaseYear,
                genre: match.primaryGenreName?.trim() || undefined,
                coverUrl,
            };
            clientMetaCache.set(metaKey, { meta, expiresAt: Date.now() + CLIENT_TRACK_CACHE_TTL_MS });
            return meta;
        } catch {
            return null;
        } finally {
            inFlightMetaSearches.delete(metaKey);
        }
    })();

    inFlightMetaSearches.set(metaKey, promise);
    return promise;
}

/**
 * Searches for a full-length track via the backend /api/music/search endpoint.
 */
export async function searchTrack(
    query: string,
    mode: 'original' | 'karaoke' = 'original'
): Promise<MusicSearchTrack | null> {
    const clean = query.trim();
    if (!clean) return null;

    const cacheKey = getNormalizedSearchKey(clean, mode);
    const cached = clientTrackCache.get(cacheKey);
    if (cached) {
        if (Date.now() < cached.expiresAt) {
            return cached.track;
        }
        clientTrackCache.delete(cacheKey);
    }

    const existingPromise = inFlightTrackSearches.get(cacheKey);
    if (existingPromise) {
        return existingPromise;
    }

    const searchQuery =
        mode === 'karaoke' && !/\bkaraoke\b/i.test(clean)
            ? `${clean} karaoke`
            : clean;

    const promise = (async (): Promise<MusicSearchTrack | null> => {
        try {
            console.log(`[MusicSearch] Searching for: "${searchQuery}" in mode: ${mode}`);

            const response = await fetch(`/api/music/search?q=${encodeURIComponent(searchQuery)}`);
            if (response.status === 429) {
                console.warn("[MusicSearch] YouTube quota exceeded");
                return null;
            }
            if (!response.ok) {
                throw new Error(`Music search API returned status: ${response.status}`);
            }

            const data = (await response.json()) as { results?: ApiMusicSearchResult[] };
            const results = Array.isArray(data.results) ? data.results : [];

            if (results.length > 0) {
                const [primary, ...rest] = results;
                const track: MusicSearchTrack = {
                    title: primary.title,
                    artist: primary.channel,
                    coverUrl: primary.thumbnail,
                    videoId: primary.videoId,
                    candidates: rest.map((r) => r.videoId),
                    durationSec: primary.durationSec,
                    genre: undefined,
                };
                clientTrackCache.set(cacheKey, {
                    track,
                    expiresAt: Date.now() + CLIENT_TRACK_CACHE_TTL_MS,
                });
                return track;
            }

            console.warn(`[MusicSearch] No results found for: ${searchQuery}`);
            return null;
        } catch (error) {
            console.error("[MusicSearch] Search failed:", error);
            return null;
        } finally {
            inFlightTrackSearches.delete(cacheKey);
        }
    })();

    inFlightTrackSearches.set(cacheKey, promise);
    return promise;
}

/**
 * Prefetches track search results and artwork metadata in the background
 * so queued transitions start without buffering stalls.
 */
export function prefetchTrack(
    query: string,
    mode: 'original' | 'karaoke' = 'original'
): void {
    const clean = query.trim();
    if (!clean) return;
    void searchTrack(clean, mode).then((track) => {
        if (!track) return;
        const cleaned = cleanTrackTitle(track.title, track.artist);
        void fetchTrackMeta(cleaned.title, cleaned.artist);
    });
}

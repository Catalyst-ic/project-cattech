export interface MusicSearchTrack {
    title: string;
    artist: string;
    coverUrl?: string;
    videoId: string;
    candidates: string[];
    durationSec: number;
    genre: undefined;
}

interface ApiMusicSearchResult {
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
    thumbnail: string;
}

/**
 * Searches for a full-length track via the backend /api/music/search endpoint.
 */
export async function searchTrack(
    query: string,
    mode: 'original' | 'karaoke' = 'original'
): Promise<MusicSearchTrack | null> {
    try {
        const searchQuery =
            mode === 'karaoke' && !/\bkaraoke\b/i.test(query)
                ? `${query} karaoke`
                : query;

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
            return {
                title: primary.title,
                artist: primary.channel,
                coverUrl: primary.thumbnail,
                videoId: primary.videoId,
                candidates: rest.map((r) => r.videoId),
                durationSec: primary.durationSec,
                genre: undefined,
            };
        }

        console.warn(`[MusicSearch] No results found for: ${searchQuery}`);
        return null;
    } catch (error) {
        console.error("[MusicSearch] Search failed:", error);
        return null;
    }
}

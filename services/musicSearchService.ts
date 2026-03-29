/**
 * Searches for a track using the public iTunes Search API.
 * Maps the result to the format expected by App.tsx.
 */
export async function searchTrack(query: string, mode: 'original' | 'karaoke' = 'original') {
    try {
        console.log(`[MusicSearch] Searching for: "${query}" in mode: ${mode}`);

        // iTunes Search API URL
        const encodedQuery = encodeURIComponent(query);
        const url = `https://itunes.apple.com/search?term=${encodedQuery}&media=music&limit=1`;

        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`iTunes API returned status: ${response.status}`);
        }

        const data = await response.json();

        if (data.results && data.results.length > 0) {
            const track = data.results[0];

            return {
                title: track.trackName,
                artist: track.artistName,
                coverUrl: track.artworkUrl100?.replace('100x100', '600x600'), // Get higher res if available
                audioUrl: track.previewUrl,
                genre: track.primaryGenreName
            };
        }

        console.warn(`[MusicSearch] No results found for: ${query}`);
        return null;
    } catch (error) {
        console.error("[MusicSearch] Search failed:", error);
        return null;
    }
}

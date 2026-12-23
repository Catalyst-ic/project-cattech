import React, { useEffect } from "react";
import { Play, X, Music2, Video } from "lucide-react";
import { formatVideoDuration, type MediaPickerCandidate } from "../utils/videoSearchUtils";

interface MediaCandidatePickerProps {
  isOpen: boolean;
  query: string;
  mediaType: "music" | "video";
  candidates: MediaPickerCandidate[];
  onSelect: (candidate: MediaPickerCandidate, index: number) => void;
  onClose: () => void;
}

export const MediaCandidatePicker: React.FC<MediaCandidatePickerProps> = ({
  isOpen,
  query,
  mediaType,
  candidates,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || candidates.length === 0) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Choose a song or video"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-cyan-500/25 bg-zinc-950/95 shadow-2xl shadow-cyan-950/40 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
              {mediaType === "video" ? <Video className="w-4 h-4" /> : <Music2 className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white tracking-wide truncate">
                Pick the right {mediaType === "video" ? "video" : "song"}
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                Results for &ldquo;{query}&rdquo; &middot; Tap a card or say &ldquo;play 1&ndash;{candidates.length}&rdquo;
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close picker"
            className="ml-3 rounded-lg p-2 text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto divide-y divide-white/5 p-2">
          {candidates.slice(0, 5).map((item, idx) => (
            <button
              key={`${item.videoId}-${idx}`}
              type="button"
              onClick={() => onSelect(item, idx)}
              className="group w-full flex items-center gap-3.5 rounded-xl p-2.5 text-left hover:bg-cyan-500/10 focus-visible:bg-cyan-500/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400/60 transition-colors"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 font-mono text-xs font-semibold text-cyan-300 group-hover:bg-cyan-400 group-hover:text-zinc-950 transition-colors">
                {idx + 1}
              </span>

              <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-zinc-900 border border-white/10">
                {item.thumbnail ? (
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-zinc-600">
                    {mediaType === "video" ? <Video className="w-5 h-5" /> : <Music2 className="w-5 h-5" />}
                  </div>
                )}
                {item.durationSec > 0 && (
                  <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
                    {formatVideoDuration(item.durationSec)}
                  </span>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-zinc-100 line-clamp-1 group-hover:text-white">
                  {item.title}
                </p>
                <p className="text-xs text-zinc-400 line-clamp-1 mt-0.5">
                  {item.subtitle || (mediaType === "video" ? "YouTube" : "Artist")}
                </p>
              </div>

              <div className="shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-white/5 text-zinc-400 group-hover:bg-cyan-400 group-hover:text-zinc-950 transition-colors">
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

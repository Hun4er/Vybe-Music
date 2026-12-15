import { useEffect, useRef, useState } from 'react';
import {
  MoreHorizontal,
  Play,
  ListStart,
  ListPlus,
  Bookmark,
  FolderPlus,
  AudioLines,
} from 'lucide-react';
import { getTrackCreator } from '../../utils/track.js';

export function TrackContextMenu({
  track,
  onPlayNow,
  onPlayNext,
  onAddToQueue,
  onSaveTrack,
  onAddToPlaylist,
  onStartSession,
  isSaved = false,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const firstItem = menuRef.current?.querySelector('button[role="menuitem"]');
    firstItem?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function handleOutsideClick(event) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target) &&
        !triggerRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [open]);

  function runAndClose(action) {
    setOpen(false);
    action?.(track);
  }

  const actions = [
    { label: 'Play now', icon: Play, onClick: onPlayNow },
    { label: 'Play next', icon: ListStart, onClick: onPlayNext },
    { label: 'Add to queue', icon: ListPlus, onClick: onAddToQueue },
    {
      label: isSaved ? 'Saved to library' : 'Save track',
      icon: Bookmark,
      onClick: onSaveTrack,
    },
    { label: 'Add to playlist', icon: FolderPlus, onClick: onAddToPlaylist },
    { label: 'Start Vibe Session', icon: AudioLines, onClick: onStartSession },
  ];

  return (
    <div className="track-menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="icon-button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More options for ${track.title}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <>
          <button
            type="button"
            className="menu-sheet-backdrop"
            aria-label="Close track options"
            onClick={() => setOpen(false)}
          />
          <div
            ref={menuRef}
            className="track-context-menu"
            role="menu"
            aria-label={`Actions for ${track.title}`}
          >
            <div className="track-menu-header">
              <strong>{track.title}</strong>
              <span>{getTrackCreator(track)}</span>
            </div>
            {actions.map(({ label, icon: Icon, onClick }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                onClick={() => runAndClose(onClick)}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

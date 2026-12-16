"use client";

/** Archive hides an item from search: ask first, so a mis-tap next to "Verify" does nothing. */
export function ArchiveButton({ label, confirmText }: { label: string; confirmText: string }) {
  return (
    <button className="btn small ghost danger" onClick={(e) => { if (!window.confirm(confirmText)) e.preventDefault(); }}>
      {label}
    </button>
  );
}

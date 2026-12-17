/** Small stroke icons (24px grid). Decorative: always paired with a visible label. */
const base = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const IconChat = () => (
  <svg {...base}><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z" /></svg>
);
export const IconWork = () => (
  <svg {...base}><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="m8 9 1.6 1.6L12.5 7.7M8 15.5h8" /></svg>
);
export const IconDash = () => (
  <svg {...base}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
);
export const IconBook = () => (
  <svg {...base}><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19" /></svg>
);
export const IconGear = () => (
  <svg {...base}><circle cx="12" cy="12" r="3" /><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" /></svg>
);
export const IconCheck = () => (
  <svg {...base} width={16} height={16} strokeWidth={2.4}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const IconChevron = () => (
  <svg {...base} width={18} height={18} className="chev"><path d="m9 6 6 6-6 6" /></svg>
);
export const IconPlus = () => (
  <svg {...base} width={18} height={18} strokeWidth={2.2}><path d="M12 5v14M5 12h14" /></svg>
);
export const Mark = () => (
  <svg {...base} width={18} height={18} strokeWidth={2}><path d="M8.5 7.5a3.5 3.5 0 1 1 3.5 3.5v2M12 17h.01" /></svg>
);

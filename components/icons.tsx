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
/** Points in the reading direction: add className="flip" so it turns in Arabic. */
export const IconSend = () => (
  <svg {...base} width={20} height={20} strokeWidth={2} className="flip"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
);
export const IconMic = () => (
  <svg {...base} width={20} height={20} strokeWidth={2}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></svg>
);
export const IconStop = () => (
  <svg {...base} width={20} height={20} strokeWidth={2}><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
);
export const IconUndo = () => (
  <svg {...base} width={16} height={16} strokeWidth={2} className="flip"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
);
export const IconEdit = () => (
  <svg {...base} width={16} height={16} strokeWidth={2}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></svg>
);
export const IconBriefcase = () => (
  <svg {...base} width={18} height={18}><rect x="3" y="7" width="18" height="13" rx="2.5" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 13h18" /></svg>
);
export const IconWifiOff = () => (
  <svg {...base} width={18} height={18}><path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.6M14.5 10.5A10 10 0 0 1 19 13M2 9.5a15 15 0 0 1 4.5-2.8M11 6a15 15 0 0 1 11 3.5" /><circle cx="12" cy="20" r=".8" /></svg>
);
export const IconTheme = () => (
  <svg {...base} width={18} height={18}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" /></svg>
);
export const IconGlobe = () => (
  <svg {...base} width={18} height={18}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5S9.6 5.8 12 3.5z" /></svg>
);
export const IconLogout = () => (
  <svg {...base} width={18} height={18} className="flip"><path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14M10 8l-4 4 4 4M6 12h9" /></svg>
);

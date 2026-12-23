// Colours for the Analytics screen. The first colours of each palette are the ones on its button; the rest
// keep questions with many answers readable. `dark` replaces colours that would vanish on a dark card.
export const PALETTES = [
  { id: "guut", name: "GUUT", colors: ["#001547", "#F6B91E", "#4F7CFF", "#9FB3E8", "#C7CEDD", "#B8860B", "#2E5AAC", "#F9D77E", "#5C6578", "#7A9BFF"], dark: { "#001547": "#8FA6E8", "#5C6578": "#8A94A8" } },
  { id: "ocean", name: "Ocean", colors: ["#0B5FA5", "#16A5C8", "#7BD3EA", "#2E3E74", "#B7C9E2", "#0E7C86", "#5B8DB8", "#A3E4D7", "#6176B5", "#84A9C0"], dark: { "#2E3E74": "#7086CC" } },
  { id: "soft", name: "Soft", colors: ["#6C7BB5", "#E9B949", "#8FC1A9", "#D98E8E", "#B9B2D6", "#7FA7C9", "#C9A27E", "#A8B96B", "#C58BB0", "#9AA5B1"], dark: {} },
];
export const paletteOf = (id) => PALETTES.find((p) => p.id === id) || PALETTES[0];
export const isDark = () => document.documentElement.dataset.theme === "dark";
export function paletteColor(id, i, dark = isDark()) {
  const p = paletteOf(id), c = p.colors[i % p.colors.length];
  return dark ? p.dark[c] || c : c;
}
/** Navy or white text, whichever is easier to read on a colour. */
export function textOn(hex) {
  const h = hex.length === 4 ? hex.slice(1).split("").map((c) => c + c).join("") : hex.slice(1);
  const n = parseInt(h, 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140 ? "#001547" : "#ffffff";
}

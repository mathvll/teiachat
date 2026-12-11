#!/usr/bin/env bun
// Generates the standard section banners of the README in docs/assets/sections/.
// The top banner (docs/assets/banner-{dark,light}.svg) is static: its text is converted to outlines (Inter, OFL).
// Usage: bun scripts/readme-art.ts   (edit SECTIONS below, run again, commit the SVGs)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dir, "..", "docs", "assets");
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif`;
const ACCENT = "#4f6cf7";
const ACCENT_2 = "#7c3aed";
const ACCENT_SOFT = "#7c95ff";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const f = (n: number) => +n.toFixed(1);

/** A spider web: spokes plus rings that sag toward the center between spokes. */
function web(cx: number, cy: number, r: number, opts: { spokes?: number; rings?: number; stroke: string; width: number; opacity?: number }) {
  const n = opts.spokes ?? 8;
  const rings = opts.rings ?? 4;
  const pt = (i: number, rr: number) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] as const;
  };
  let d = "";
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(i, r);
    d += `M${f(cx)} ${f(cy)}L${f(x)} ${f(y)}`;
  }
  for (let k = 1; k <= rings; k++) {
    const rr = (r * k) / rings;
    const [x0, y0] = pt(0, rr);
    d += `M${f(x0)} ${f(y0)}`;
    for (let i = 1; i <= n; i++) {
      const [x, y] = pt(i % n, rr);
      const [qx, qy] = pt(i - 0.5, rr * 0.82);
      d += `Q${f(qx)} ${f(qy)} ${f(x)} ${f(y)}`;
    }
  }
  return `<path d="${d}" fill="none" stroke="${opts.stroke}" stroke-width="${opts.width}" stroke-linecap="round" stroke-linejoin="round"${opts.opacity != null ? ` opacity="${opts.opacity}"` : ""}/>`;
}

// 24×24 line icons (stroke = currentColor style, drawn white on the tile)
const ICONS: Record<string, string> = {
  play: `<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l5.5-3.5z" fill="#fff"/>`,
  download: `<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>`,
  zap: `<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>`,
  sparkles: `<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>`,
  terminal: `<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3"/><path d="M13 15h4"/>`,
  shield: `<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>`,
  code: `<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13.5 5-3 14"/>`,
  plug: `<path d="M9 3v5"/><path d="M15 3v5"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v4"/>`,
  scale: `<path d="M12 4v16"/><path d="M8 20h8"/><path d="M5 7h14"/><path d="m5 7-3 7a3 3 0 0 0 6 0z"/><path d="m19 7-3 7a3 3 0 0 0 6 0z"/>`,
};

type Section = { slug: string; title: string; subtitle: string; icon: keyof typeof ICONS };

// Order = numbering shown on each banner.
const SECTIONS: Section[] = [
  { slug: "demo", title: "Em ação", subtitle: "Notebook e celular na mesma conversa, em tempo real", icon: "play" },
  { slug: "instalacao", title: "Instalação", subtitle: "Um comando no macOS, Linux ou Windows", icon: "download" },
  { slug: "uso", title: "Uso rápido", subtitle: "Suba o servidor e compartilhe o endereço", icon: "zap" },
  { slug: "recursos", title: "Recursos", subtitle: "Rápido, seguro e sem nuvem", icon: "sparkles" },
  { slug: "comandos", title: "Comandos", subtitle: "Servidor, diagnóstico, banco e serviço de login", icon: "terminal" },
  { slug: "identidade", title: "Identidade", subtitle: "LAN × tailnet: quem é quem", icon: "shield" },
  { slug: "desenvolvimento", title: "Desenvolvimento", subtitle: "Bun, TypeScript e JavaScript sem build", icon: "code" },
  { slug: "licenca", title: "Licença", subtitle: "Sustainable Use License 1.0", icon: "scale" },
];

function sectionSvg(s: Section, i: number) {
  const W = 1280, H = 140;
  const num = String(i + 1).padStart(2, "0");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t">
  <title id="t">${num} · ${esc(s.title)}</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#121624"/><stop offset="1" stop-color="#0d0f16"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.08" cy="0.5" r="0.45">
      <stop offset="0" stop-color="${ACCENT}" stop-opacity=".38"/><stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${ACCENT}"/><stop offset="1" stop-color="${ACCENT_2}"/>
    </linearGradient>
    <clipPath id="clip"><rect width="${W}" height="${H}" rx="18"/></clipPath>
  </defs>
  <g clip-path="url(#clip)">
    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <rect width="${W}" height="${H}" fill="url(#glow)"/>
    ${web(1170, 70, 150, { stroke: ACCENT_SOFT, width: 1.2, opacity: 0.16, rings: 5 })}
    <rect x="0" y="0" width="5" height="${H}" fill="url(#tile)"/>
  </g>
  <rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="17.5" fill="none" stroke="#ffffff" stroke-opacity=".08"/>
  <rect x="40" y="34" width="72" height="72" rx="18" fill="url(#tile)"/>
  <g transform="translate(52 46) scale(2)" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[s.icon]}</g>
  <text x="140" y="60" font-family="${FONT}" font-size="17" font-weight="700" letter-spacing="2.5" fill="${ACCENT_SOFT}">${num}<tspan fill="#8b93aa" font-weight="500" letter-spacing="0.4">  ·  ${esc(s.subtitle)}</tspan></text>
  <text x="139" y="101" font-family="${FONT}" font-size="36" font-weight="800" letter-spacing="-0.5" fill="#f3f5fa">${esc(s.title)}</text>
</svg>
`;
}

mkdirSync(join(OUT, "sections"), { recursive: true });
SECTIONS.forEach((s, i) => writeFileSync(join(OUT, "sections", `${String(i + 1).padStart(2, "0")}-${s.slug}.svg`), sectionSvg(s, i)));
console.log(`${SECTIONS.length} section banners → ${OUT}`);

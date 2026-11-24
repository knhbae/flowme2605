/**
 * 공개 Flow v4.2 small picture (style C: a line drawing with one accent, no words or faces), from the mockup's coverSvg.
 * Drawn whole at 16:10 (72×45 on the page, v4.2: no crop) with a name for screen readers.
 */
import type { CoverKind } from '../../../../lib/flow/task-unit/flow/public-plan';

const line = { fill: 'none', stroke: 'var(--ill-ink)', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function Drawing({ kind }: { kind: CoverKind }) {
  if (kind === 'bag') return <g {...line}>
    <path d="M146 58c0-22 40-22 40 0" /><rect x="124" y="56" width="86" height="106" rx="22" fill="var(--ill-a1)" />
    <path d="M124 92c28 10 58 10 86 0" /><rect x="157" y="84" width="20" height="18" rx="5" fill="var(--ill-paper)" />
    <rect x="140" y="112" width="54" height="38" rx="10" fill="var(--ill-paper)" /><path d="M152 124h30" />
    <g transform="rotate(-10 86 150)"><rect x="62" y="132" width="46" height="34" rx="4" fill="var(--ill-paper)" /><path d="M70 142h28M70 150h22M70 158h16" /></g>
    <path d="M108 150l14-22" /><path d="M120 126l4-4 3 3-4 4z" fill="var(--ill-paper)" />
    <path d="M222 150c0-9 7-15 16-15h14c13 0 22 6 26 15z" fill="var(--ill-paper)" /><path d="M220 150h60c2 0 3 4 0 6h-60c-3-2-2-6 0-6z" fill="var(--ill-paper)" /><path d="M240 136v14" />
    <path d="M232 172c0-9 7-15 16-15h14c13 0 22 6 26 15z" fill="var(--ill-paper)" /><path d="M230 172h60c2 0 3 4 0 6h-60c-3-2-2-6 0-6z" fill="var(--ill-paper)" /><path d="M250 158v14" />
  </g>;
  if (kind === 'walk') return <g {...line}>
    <path d="M52 150c40-14 70-6 100-24s64-26 112-18" /><path d="M62 172c50-12 86-2 120-20s56-22 92-16" />
    <circle cx="96" cy="66" r="24" fill="var(--ill-a2)" /><path d="M96 90v26M96 104l-8-8M96 98l8-8" />
    <circle cx="236" cy="58" r="18" fill="var(--ill-a2)" /><path d="M236 76v22" /><circle cx="270" cy="74" r="13" fill="var(--ill-a2)" /><path d="M270 87v16" />
    <path d="M132 168v-22c0-6 4-10 10-10h10l8 12 10 2c14 3 30 7 40 10 8 2 12 6 12 12v2z" fill="var(--ill-paper)" />
    <path d="M128 168h96c2 0 4 2 4 4v2c0 3-2 5-5 5h-91c-3 0-5-2-5-5v-2c0-2 1-4 1-4z" fill="var(--ill-a2)" />
    <path d="M156 150l10-4M162 156l10-4M168 162l10-4" /><path d="M142 136v8" />
  </g>;
  if (kind === 'box') return <g {...line}>
    <rect x="70" y="96" width="96" height="70" rx="4" fill="var(--ill-a3)" /><path d="M70 96l14-20h68l14 20M118 76v20M104 122h28" />
    <rect x="166" y="112" width="84" height="54" rx="4" fill="var(--ill-paper)" /><path d="M166 112l10-16h64l10 16M208 96v16" />
    <rect x="112" y="40" width="72" height="56" rx="4" fill="var(--ill-a1)" /><path d="M130 58h36M130 70h24" />
    <path d="M40 166h240" /><circle cx="262" cy="70" r="16" fill="var(--ill-a2)" /><path d="M262 86v24" />
  </g>;
  return <g {...line}>
    <path d="M70 132l18-34c4-8 10-12 20-12h76c10 0 16 4 22 12l22 34" fill="var(--ill-a3)" />
    <rect x="58" y="130" width="182" height="36" rx="12" fill="var(--ill-a3)" /><path d="M96 98h48v32H84zM150 98h40l14 32h-54z" fill="var(--ill-paper)" />
    <circle cx="98" cy="168" r="15" fill="var(--ill-paper)" /><circle cx="200" cy="168" r="15" fill="var(--ill-paper)" /><path d="M68 146h14M218 146h14" />
    <g transform="rotate(35 268 88)"><rect x="262" y="58" width="12" height="58" rx="5" fill="var(--ill-paper)" /><path d="M258 58c0-12 20-12 20 0l-6 4h-8z" fill="var(--ill-paper)" /></g>
    <rect x="246" y="128" width="44" height="40" rx="6" fill="var(--ill-paper)" /><path d="M246 140h44M256 124v8M280 124v8M256 152h6M270 152h6" />
  </g>;
}

export function PublicCover({ kind, label }: { kind: CoverKind; label: string }) {
  return <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid meet" role="img" aria-label={label} data-public-cover={kind}><Drawing kind={kind} /></svg>;
}

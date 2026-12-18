import { memo, useEffect, useId, useRef } from 'react';
import { proLabels } from '../tiers.js';
import './plan-emblem.css';

// A different cut and crest for each tier, so the silhouette also works without colour.
const cuts = {
  plus:   { sides: 8, flat: true,  crest: 'M100 38Q102 51 115 53Q102 55 100 68Q98 55 85 53Q98 51 100 38Z' },
  pro100: { sides: 6, flat: false, crest: 'M79 55L100 42L121 55V64L100 52L79 64Z' },
  pro200: { sides: 8, flat: false, crest: 'M78 48L100 36L122 48V56L100 45L78 56ZM82 60L100 50L118 60V67L100 58L82 67Z' },
  pro500: { sides: 10, flat: true, crest: 'M74 40L90 50L100 34L110 50L126 40L119 60H81ZM82 63H118V67H82Z' },
};

function rim({ sides, flat }, radius) {
  return Array.from({ length: sides }, (_, i) => {
    const angle = (i + (flat ? .5 : 0)) * 2 * Math.PI / sides;
    return [Math.round(100 + radius * Math.sin(angle)), Math.round(96 - radius * Math.cos(angle))];
  });
}

export const PlanEmblem = memo(function PlanEmblem({ plan, animated = false }) {
  const ref = useRef(null);
  const id = useId();
  const cut = cuts[plan];
  const label = proLabels[plan] ?? 'Plus';
  const outer = rim(cut, 92);
  const inner = rim(cut, 74);
  const paint = name => `url(#${id}-${name})`;
  useEffect(() => {
    if (!animated) return;
    const node = ref.current;
    if (!window.IntersectionObserver) {
      node.setAttribute('data-visible', '');
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      node.toggleAttribute('data-visible', entry.isIntersecting);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [animated]);

  return <span ref={ref} className="plan-emblem" aria-hidden="true" data-animated={animated || undefined}>
    <span className="emblem-body" style={{ '--cut': 'polygon(' + outer.map(([x, y]) => x / 2 + '% ' + y / 2 + '%').join(',') + ')' }}>
      <svg viewBox="0 0 200 200" focusable="false">
        <defs>
          <linearGradient id={id + '-metal'} x1="0" y1="0" x2=".8" y2="1">
            <stop stopColor="var(--tone)" /><stop offset=".21" stopColor="white" />
            <stop offset=".34" stopColor="var(--gem)" /><stop offset=".5" stopColor="var(--deep)" />
            <stop offset=".74" stopColor="var(--tone)" /><stop offset=".86" stopColor="white" />
            <stop offset="1" stopColor="var(--gem)" />
          </linearGradient>
          <radialGradient id={id + '-core'} cx=".4" cy=".18" r=".89">
            <stop stopColor="var(--gem)" /><stop offset=".55" stopColor="var(--deep)" />
            <stop offset=".84" stopColor="var(--shade)" /><stop offset="1" stopColor="var(--gem)" />
          </radialGradient>
          <linearGradient id={id + '-ink'} x2="0" y2="1">
            <stop stopColor="white" /><stop offset=".49" stopColor="var(--tint)" />
            <stop offset=".52" stopColor="white" /><stop offset="1" stopColor="var(--tone)" />
          </linearGradient>
          <polygon id={id + '-edge'} points={outer.join(' ')} />
          <text id={id + '-label'} x="100" y="123" textAnchor="middle" textLength={label === '5x' ? 80 : 111}
            lengthAdjust="spacingAndGlyphs" fontSize={plan === 'plus' ? 46 : 61}>{label}</text>
        </defs>
        <use href={'#' + id + '-edge'} y="7" fill={paint('metal')} stroke="var(--gem)" strokeWidth="2" />
        <use href={'#' + id + '-edge'} fill={paint('metal')} stroke="var(--tint)" strokeWidth="2" />
        {outer.map((a, i) => {
          const j = (i + 1) % outer.length;
          const b = outer[j];
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          return <g className="emblem-cut" key={i} style={{ '--phase': i % 3 }}>
            <polygon points={[a, inner[i], mid].join(' ')} fill="var(--deep)" opacity=".58" />
            <polygon points={[mid, inner[j], b].join(' ')} fill="white" opacity={i % 2 ? .12 : .5} />
            <polygon className="emblem-flare" points={[mid, inner[i], inner[j]].join(' ')} fill="white" opacity=".08" />
          </g>;
        })}
        <polygon points={inner.join(' ')} fill={paint('core')} stroke="var(--shade)" strokeWidth="3" />
        <polygon points={rim(cut, 71).join(' ')} fill="none" stroke={paint('metal')} strokeWidth="2" />
        <path d={cut.crest} fill={paint('ink')} />
        <path d="M62 139L93 145L99 151L70 145ZM138 139L107 145L101 151L130 145Z" fill={paint('metal')} />
        <path d="M100 136L105 141L100 146L95 141Z" fill="var(--tint)" />
        <g transform="translate(13 0) skewX(-7)">
          <use href={'#' + id + '-label'} y="4" fill="var(--shade)" stroke="var(--shade)" strokeWidth="4" />
          <use href={'#' + id + '-label'} y="2" fill="var(--gem)" />
          <use href={'#' + id + '-label'} fill={paint('ink')} />
        </g>
      </svg>
    </span>
  </span>;
});

import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';

/** Render Font Awesome SVG path data directly without runtime CSS injection. */
export function FaIcon({ icon, className, size }: { icon: IconDefinition; className?: string; size?: number }) {
  const [width, height, , , svgPathData] = icon.icon;
  const paths = Array.isArray(svgPathData) ? svgPathData : [svgPathData];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={size}
      height={size}
      className={className}
      fill="currentColor"
      aria-hidden="true"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

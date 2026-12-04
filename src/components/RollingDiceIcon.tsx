import type { SVGProps } from 'react';

export type DiceFace = 1 | 2 | 3 | 4 | 5 | 6;

const PIP_COORDS: Record<DiceFace, ReadonlyArray<readonly [number, number]>> = {
  1: [[12, 12]],
  2: [
    [7.5, 7.5],
    [16.5, 16.5],
  ],
  3: [
    [7.5, 7.5],
    [12, 12],
    [16.5, 16.5],
  ],
  4: [
    [7.5, 7.5],
    [16.5, 7.5],
    [7.5, 16.5],
    [16.5, 16.5],
  ],
  5: [
    [7.5, 7.5],
    [16.5, 7.5],
    [12, 12],
    [7.5, 16.5],
    [16.5, 16.5],
  ],
  6: [
    [8, 6.8],
    [16, 6.8],
    [8, 12],
    [16, 12],
    [8, 17.2],
    [16, 17.2],
  ],
};

interface RollingDiceIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  face?: DiceFace;
  rolling?: boolean;
  idleAnimate?: boolean;
  variant?: 'ivory' | 'brand' | 'dark';
}

export function RollingDiceIcon({
  face = 5,
  rolling = false,
  idleAnimate = false,
  variant = 'ivory',
  className = 'w-4 h-4',
  ...rest
}: RollingDiceIconProps) {
  const pips = PIP_COORDS[face] ?? PIP_COORDS[5];

  const palette =
    variant === 'ivory'
      ? {
          body: '#ffffff',
          edge: '#d4d4d8',
          stroke: 'rgba(9, 9, 11, 0.16)',
          pip: '#09090b',
        }
      : variant === 'brand'
        ? {
            body: '#f47521',
            edge: '#c25510',
            stroke: 'rgba(255, 255, 255, 0.22)',
            pip: '#09090b',
          }
        : {
            body: '#18181b',
            edge: '#09090b',
            stroke: 'rgba(244, 117, 33, 0.45)',
            pip: '#f47521',
          };

  const animClass = rolling
    ? 'animate-burg-dice-roll'
    : idleAnimate
      ? 'animate-burg-dice-idle group-hover:animate-burg-dice-roll'
      : 'group-hover:animate-burg-dice-roll';

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${className} ${animClass} shrink-0`}
      {...rest}
    >
      {/* Subtle 3D bottom lip for physical die depth */}
      <rect x="2.5" y="3.75" width="19" height="18.25" rx="5" fill={palette.edge} />
      {/* Top die face */}
      <rect
        x="2.5"
        y="2"
        width="19"
        height="18.5"
        rx="5"
        fill={palette.body}
        stroke={palette.stroke}
        strokeWidth="1"
      />
      {pips.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy - 0.75} r="1.75" fill={palette.pip} />
      ))}
    </svg>
  );
}

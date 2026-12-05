import type { SVGProps } from 'react';

/**
 * A QR code as SVG, black on white, its margin included: `side` and `path`
 * from `qrSide` and `qrSvgPath` (`src/lib/qr.ts`). The share panel's preview
 * draws it in the browser, and a signup's printed sheet on the server, so
 * the two codes look alike. The rest of the props (its name, its size) are
 * the caller's.
 */
export function QrSvg({
  side,
  path,
  ...props
}: { side: number; path: string } & Omit<
  SVGProps<SVGSVGElement>,
  'viewBox' | 'shapeRendering' | 'children'
>) {
  return (
    <svg viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" {...props}>
      <rect width={side} height={side} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

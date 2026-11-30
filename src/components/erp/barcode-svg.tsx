import { barcodeBars } from "@/lib/erp/barcode";

/** Código de barras Code 128 en SVG nítido para imprimir (negro sobre blanco, sin escalar las barras). */
export function BarcodeSvg({ value, height = 40, className }: { value: string; height?: number; className?: string }) {
  let data: ReturnType<typeof barcodeBars>;
  try {
    data = barcodeBars(value);
  } catch {
    return <span className="text-[10px]">{value}</span>;
  }
  return (
    <svg viewBox={`0 0 ${data.width} ${height}`} preserveAspectRatio="none" className={className} role="img" aria-label={`Código de barras ${value}`} shapeRendering="crispEdges">
      <rect width={data.width} height={height} fill="white" />
      {data.bars.map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="black" />)}
    </svg>
  );
}

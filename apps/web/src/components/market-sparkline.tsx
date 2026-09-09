type MarketSparklineProps = {
  values: number[];
  className?: string;
  width?: number;
  height?: number;
};

export function MarketSparkline({
  values,
  className,
  width = 68,
  height = 22,
}: MarketSparklineProps) {
  if (values.length < 2) return null;

  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  const span = highest - lowest;
  const inset = 1.5;
  const usableHeight = height - inset * 2;

  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const ratio = span === 0 ? 0.5 : (value - lowest) / span;
      const y = inset + (1 - ratio) * usableHeight;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
      className={className}
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

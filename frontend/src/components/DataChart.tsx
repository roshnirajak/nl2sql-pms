// Copyright (c) 2026 Roshni. All rights reserved.
import React, { useState } from 'react';

export interface ChartConfig {
  type: 'bar' | 'line' | 'pie' | 'none';
  xKey: string;
  yKeys: string[];
  title: string;
}

interface DataChartProps {
  config: ChartConfig;
  data: Record<string, unknown>[];
}

interface TooltipState {
  x: number;
  y: number;
  label: string;
  value: string | number;
  seriesName?: string;
  visible: boolean;
}

const PALETTE = [
  { stroke: '#6366f1', fill: 'url(#grad-indigo)', color: 'rgb(99, 102, 241)' },
  { stroke: '#10b981', fill: 'url(#grad-emerald)', color: 'rgb(16, 185, 129)' },
  { stroke: '#f59e0b', fill: 'url(#grad-amber)', color: 'rgb(245, 158, 11)' },
  { stroke: '#ec4899', fill: 'url(#grad-rose)', color: 'rgb(236, 72, 153)' },
  { stroke: '#3b82f6', fill: 'url(#grad-blue)', color: 'rgb(59, 130, 246)' },
];

const getDonutSlicePath = (
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  startAngle: number,
  endAngle: number,
) => {
  // Handle full 360 circle limit
  let actualEndAngle = endAngle;
  if (endAngle - startAngle >= 360) {
    actualEndAngle = startAngle + 359.99;
  }

  const startRad = ((startAngle - 90) * Math.PI) / 180;
  const endRad = ((actualEndAngle - 90) * Math.PI) / 180;

  const x1Inner = cx + innerRadius * Math.cos(startRad);
  const y1Inner = cy + innerRadius * Math.sin(startRad);
  const x2Inner = cx + innerRadius * Math.cos(endRad);
  const y2Inner = cy + innerRadius * Math.sin(endRad);

  const x1Outer = cx + outerRadius * Math.cos(startRad);
  const y1Outer = cy + outerRadius * Math.sin(startRad);
  const x2Outer = cx + outerRadius * Math.cos(endRad);
  const y2Outer = cy + outerRadius * Math.sin(endRad);

  const largeArcFlag = actualEndAngle - startAngle <= 180 ? '0' : '1';

  return [
    'M', x1Outer, y1Outer,
    'A', outerRadius, outerRadius, 0, largeArcFlag, 1, x2Outer, y2Outer,
    'L', x2Inner, y2Inner,
    'A', innerRadius, innerRadius, 0, largeArcFlag, 0, x1Inner, y1Inner,
    'Z',
  ].join(' ');
};

export const DataChart: React.FC<DataChartProps> = ({ config, data }) => {
  const { type, xKey, yKeys, title } = config;
  const [tooltip, setTooltip] = useState<TooltipState>({
    x: 0,
    y: 0,
    label: '',
    value: '',
    visible: false,
  });

  if (type === 'none' || !data || data.length === 0 || !xKey || !yKeys || yKeys.length === 0) {
    return null;
  }

  // Pre-process and clean data (convert values to numbers)
  const yKey = yKeys[0] || '';

  // Aggregate duplicate xKey values for Bar and Pie charts
  let processedData = data;
  if (type === 'bar' || type === 'pie') {
    const groupedMap: Record<string, Record<string, number>> = {};
    const seenXValues: string[] = [];

    data.forEach((row) => {
      const xVal = String(row[xKey] ?? '').trim();
      if (!groupedMap[xVal]) {
        groupedMap[xVal] = {};
        yKeys.forEach((key) => {
          groupedMap[xVal]![key] = 0;
        });
        seenXValues.push(xVal);
      }
      yKeys.forEach((key) => {
        const val = Number(row[key]);
        if (!isNaN(val)) {
          groupedMap[xVal]![key] += val;
        }
      });
    });

    processedData = seenXValues.map((xVal) => {
      const newRow: Record<string, unknown> = { [xKey]: xVal };
      yKeys.forEach((key) => {
        // Round to 2 decimal places to avoid floating point precision issues
        newRow[key] = Math.round((groupedMap[xVal]![key] ?? 0) * 100) / 100;
      });
      return newRow;
    });
  }

  const sortedData = [...processedData].sort((a, b) => Number(b[yKey] || 0) - Number(a[yKey] || 0));

  let chartData = sortedData;
  if (type === 'pie' && sortedData.length > 5) {
    const top5 = sortedData.slice(0, 5);
    const others = sortedData.slice(5);
    const othersSum = others.reduce((acc, d) => acc + Number(d[yKey] || 0), 0);
    if (othersSum > 0) {
      chartData = [
        ...top5,
        {
          [xKey]: 'Other',
          [yKey]: othersSum,
        },
      ];
    } else {
      chartData = top5;
    }
  }

  // Dimension settings
  const width = 600;
  const height = 300;
  const padding = { top: 40, right: 30, bottom: 50, left: 60 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  // Find overall max Y value for Bar & Line Charts
  let maxY = 0;
  chartData.forEach((row) => {
    yKeys.forEach((key) => {
      const val = Number(row[key] || 0);
      if (val > maxY) maxY = val;
    });
  });
  if (maxY === 0) maxY = 10;
  // Round maxY to a nice round number (multiple of 5 or 10)
  const magnitude = Math.pow(10, Math.floor(Math.log10(maxY)));
  const normalizedMax = maxY / (magnitude || 1);
  let roundedMax = maxY;
  if (normalizedMax <= 1) roundedMax = magnitude;
  else if (normalizedMax <= 2) roundedMax = magnitude * 2;
  else if (normalizedMax <= 5) roundedMax = magnitude * 5;
  else roundedMax = magnitude * 10;
  if (roundedMax < maxY) roundedMax = Math.ceil(maxY * 1.15);

  const getXCoordinate = (index: number, total: number) => {
    if (total <= 1) return padding.left + plotWidth / 2;
    return padding.left + index * (plotWidth / (total - 1));
  };

  const getBarXCoordinate = (index: number, total: number) => {
    return padding.left + index * (plotWidth / total);
  };

  const getYCoordinate = (val: number) => {
    return padding.top + plotHeight - (val / roundedMax) * plotHeight;
  };

  // Format short labels
  const formatLabel = (val: unknown): string => {
    const s = String(val ?? '');
    if (s.length > 15) return s.slice(0, 12) + '...';
    return s;
  };

  // Donut chart totals
  const totalPieVal = chartData.reduce((acc, d) => acc + Number(d[yKey] || 0), 0);

  // Hover handlers
  const handleMouseEnter = (
    e: React.MouseEvent,
    label: string,
    value: string | number,
    seriesName?: string,
  ) => {
    const svgEl = e.currentTarget.closest('svg');
    if (svgEl) {
      const rect = svgEl.getBoundingClientRect();
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;
      setTooltip({
        x: clientX,
        y: clientY - 15,
        label,
        value,
        seriesName,
        visible: true,
      });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const svgEl = e.currentTarget.closest('svg');
    if (svgEl && tooltip.visible) {
      const rect = svgEl.getBoundingClientRect();
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;
      setTooltip((prev) => ({ ...prev, x: clientX, y: clientY - 15 }));
    }
  };

  const handleMouseLeave = () => {
    setTooltip((prev) => ({ ...prev, visible: false }));
  };

  return (
    <div className="chart-wrapper-card">
      <div className="chart-header-row">
        <h4 className="chart-card-title">{title}</h4>
        {/* Legend */}
        {type !== 'pie' && yKeys.length > 1 && (
          <div className="chart-legend-list">
            {yKeys.map((key, idx) => {
              const pal = PALETTE[idx % PALETTE.length];
              return (
                <div key={key} className="legend-chip-item">
                  <span className="legend-dot" style={{ backgroundColor: pal?.stroke }} />
                  <span className="legend-label-text">{key}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="chart-svg-container" style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg">
          {/* Gradients definitions */}
          <defs>
            <linearGradient id="grad-indigo" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0.3" />
            </linearGradient>
            <linearGradient id="grad-emerald" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#34d399" stopOpacity="0.3" />
            </linearGradient>
            <linearGradient id="grad-amber" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.3" />
            </linearGradient>
            <linearGradient id="grad-rose" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ec4899" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#f472b6" stopOpacity="0.3" />
            </linearGradient>
            <linearGradient id="grad-blue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.3" />
            </linearGradient>

            <linearGradient id="line-area-indigo" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="line-area-emerald" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines for Bar and Line */}
          {type !== 'pie' && (
            <g className="grid-lines-group">
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = padding.top + plotHeight * ratio;
                const value = Math.round(roundedMax * (1 - ratio));
                return (
                  <g key={ratio}>
                    <line
                      x1={padding.left}
                      y1={y}
                      x2={width - padding.right}
                      y2={y}
                      stroke="var(--chart-grid)"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={padding.left - 10}
                      y={y + 4}
                      fill="var(--chart-text)"
                      fontSize="10"
                      textAnchor="end"
                    >
                      {value}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Bar Chart rendering */}
          {type === 'bar' && (
            <g className="chart-bars-group">
              {chartData.map((row, idx) => {
                const groupWidth = plotWidth / chartData.length;
                const totalSeries = yKeys.length;
                const barSpacing = 4;
                const activeWidth = groupWidth - 20;
                const barWidth = Math.max((activeWidth - barSpacing * (totalSeries - 1)) / totalSeries, 4);
                
                const groupStartX = getBarXCoordinate(idx, chartData.length) + 10;

                return (
                  <g key={idx}>
                    {/* Render bars for each series key */}
                    {yKeys.map((key, sIdx) => {
                      const val = Number(row[key] || 0);
                      const barHeight = (val / roundedMax) * plotHeight;
                      const x = groupStartX + sIdx * (barWidth + barSpacing);
                      const y = getYCoordinate(val);
                      const pal = PALETTE[sIdx % PALETTE.length];

                      return (
                        <rect
                          key={key}
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barHeight}
                          rx={Math.min(barWidth / 2, 4)}
                          fill={pal?.fill}
                          stroke={pal?.stroke}
                          strokeWidth="1"
                          style={{ transition: 'all 0.3s ease-in-out', cursor: 'pointer' }}
                          className="chart-bar-rect"
                          onMouseEnter={(e) => handleMouseEnter(e, String(row[xKey] ?? ''), val, key)}
                          onMouseMove={handleMouseMove}
                          onMouseLeave={handleMouseLeave}
                        />
                      );
                    })}

                    {/* Category X axis labels */}
                    <text
                      x={groupStartX + activeWidth / 2}
                      y={height - padding.bottom + 20}
                      fill="var(--chart-text)"
                      fontSize="10"
                      textAnchor="middle"
                    >
                      {formatLabel(row[xKey])}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Line Chart rendering */}
          {type === 'line' && (
            <g className="chart-lines-group">
              {/* Category labels */}
              {chartData.map((row, idx) => {
                const x = getXCoordinate(idx, chartData.length);
                return (
                  <text
                    key={idx}
                    x={x}
                    y={height - padding.bottom + 20}
                    fill="var(--chart-text)"
                    fontSize="10"
                    textAnchor="middle"
                  >
                    {formatLabel(row[xKey])}
                  </text>
                );
              })}

              {/* Render area path and line path */}
              {yKeys.map((key, sIdx) => {
                const pal = PALETTE[sIdx % PALETTE.length];
                const areaGrad = sIdx === 0 ? 'line-area-indigo' : 'line-area-emerald';

                // Points path generator
                const points = chartData.map((row, idx) => ({
                  x: getXCoordinate(idx, chartData.length),
                  y: getYCoordinate(Number(row[key] || 0)),
                  val: Number(row[key] || 0),
                  label: String(row[xKey] ?? ''),
                }));

                const linePath = points
                  .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                  .join(' ');

                const areaPath = points.length > 0
                  ? `${linePath} L ${points[points.length - 1]!.x} ${padding.top + plotHeight} L ${points[0]!.x} ${padding.top + plotHeight} Z`
                  : '';

                return (
                  <g key={key}>
                    {/* Fill Area underneath line */}
                    {areaPath && (
                      <path
                        d={areaPath}
                        fill={`url(#${areaGrad})`}
                        stroke="none"
                        style={{ transition: 'all 0.3s' }}
                      />
                    )}
                    {/* Stroke line path */}
                    <path
                      d={linePath}
                      fill="none"
                      stroke={pal?.stroke}
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      style={{ transition: 'all 0.3s' }}
                    />
                    {/* Point circles */}
                    {points.map((p, pIdx) => (
                      <circle
                        key={pIdx}
                        cx={p.x}
                        cy={p.y}
                        r="4"
                        fill="var(--chart-donut-center)"
                        stroke={pal?.stroke}
                        strokeWidth="2"
                        style={{ cursor: 'pointer', transition: 'all 0.1s' }}
                        className="chart-line-dot"
                        onMouseEnter={(e) => handleMouseEnter(e, p.label, p.val, key)}
                        onMouseMove={handleMouseMove}
                        onMouseLeave={handleMouseLeave}
                      />
                    ))}
                  </g>
                );
              })}
            </g>
          )}

          {/* Pie / Donut Chart rendering */}
          {type === 'pie' && (
            <g className="chart-pie-group">
              {(() => {
                const cx = 180;
                const cy = 150;
                const innerRadius = 55;
                const outerRadius = 88;
                let startAngle = 0;

                return (
                  <>
                    {chartData.map((row, idx) => {
                      const val = Number(row[yKey] || 0);
                      const sliceAngle = totalPieVal > 0 ? (val / totalPieVal) * 360 : 0;
                      const endAngle = startAngle + sliceAngle;
                      const pal = PALETTE[idx % PALETTE.length];
                      
                      const pathD = getDonutSlicePath(cx, cy, innerRadius, outerRadius, startAngle, endAngle);
                      const percent = totalPieVal > 0 ? Math.round((val / totalPieVal) * 100) : 0;
                      const label = String(row[xKey] ?? '');

                      startAngle = endAngle;

                      if (val === 0) return null;

                      return (
                        <path
                          key={idx}
                          d={pathD}
                          fill={pal?.stroke}
                          stroke="var(--chart-donut-center)"
                          strokeWidth="1.5"
                          style={{ transition: 'all 0.2s', cursor: 'pointer' }}
                          className="chart-donut-slice"
                          onMouseEnter={(e) =>
                            handleMouseEnter(e, label, `${val} (${percent}%)`)
                          }
                          onMouseMove={handleMouseMove}
                          onMouseLeave={handleMouseLeave}
                        />
                      );
                    })}

                    {/* Donut Center text */}
                    <circle cx={cx} cy={cy} r={innerRadius - 2} fill="var(--chart-donut-center)" />
                    <text
                      x={cx}
                      y={cy - 4}
                      fill="var(--chart-text)"
                      fontSize="10"
                      textAnchor="middle"
                    >
                      TOTAL
                    </text>
                    <text
                      x={cx}
                      y={cy + 12}
                      fill="var(--chart-text-strong)"
                      fontSize="15"
                      fontWeight="bold"
                      textAnchor="middle"
                    >
                      {totalPieVal}
                    </text>

                    {/* Right side Legend List for Donut segments */}
                    <g transform="translate(330, 60)">
                      {chartData.map((row, idx) => {
                        const val = Number(row[yKey] || 0);
                        const percent = totalPieVal > 0 ? Math.round((val / totalPieVal) * 100) : 0;
                        const label = String(row[xKey] ?? '');
                        const pal = PALETTE[idx % PALETTE.length];
                        const rowY = idx * 25;

                        return (
                          <g key={idx} transform={`translate(0, ${rowY})`}>
                            <rect
                              width="12"
                              height="12"
                              rx="3"
                              fill={pal?.stroke}
                            />
                            <text
                              x="20"
                              y="10"
                              fill="var(--chart-text-strong)"
                              fontSize="11"
                              fontWeight="500"
                            >
                              {formatLabel(label)}
                            </text>
                            <text
                              x="180"
                              y="10"
                              fill="var(--chart-text)"
                              fontSize="10.5"
                              textAnchor="end"
                            >
                              {val} ({percent}%)
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  </>
                );
              })()}
            </g>
          )}

          {/* Simple Axis Lines for Bar & Line */}
          {type !== 'pie' && (
            <g className="chart-axes">
              {/* X Axis */}
              <line
                x1={padding.left}
                y1={height - padding.bottom}
                x2={width - padding.right}
                y2={height - padding.bottom}
                stroke="var(--chart-axis)"
                strokeWidth="1"
              />
              {/* Y Axis */}
              <line
                x1={padding.left}
                y1={padding.top}
                x2={padding.left}
                y2={height - padding.bottom}
                stroke="var(--chart-axis)"
                strokeWidth="1"
              />
            </g>
          )}
        </svg>

        {/* Hover Floating Tooltip */}
        {tooltip.visible && (
          <div
            className="chart-hover-tooltip"
            style={{
              position: 'absolute',
              left: `${tooltip.x}px`,
              top: `${tooltip.y - 25}px`,
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              zIndex: 1000,
            }}
          >
            <div className="tooltip-inner-card">
              <span className="tooltip-label">{tooltip.label}</span>
              {tooltip.seriesName && (
                <span className="tooltip-series">{tooltip.seriesName}:</span>
              )}
              <span className="tooltip-val">{tooltip.value}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

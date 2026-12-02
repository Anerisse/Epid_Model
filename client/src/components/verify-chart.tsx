// ============================================================
// components/verify-chart.tsx — график верификации:
// кривая модели и наблюдения (обучающие/контрольные) на общем
// временном масштабе с границей разделения train/test.
// ============================================================
import { useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { VerifyPoint } from "../lib/api";
import { useTheme } from "../lib/theme";

interface VerifyChartProps {
  time: number[];
  model: number[];
  points: VerifyPoint[];
  boundaryT: number | null;
}

function formatAxisValue(v: number): string {
  if (v >= 10_000) return `${Math.round(v / 1000)} тыс.`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)} тыс.`;
  return String(Math.round(v));
}

export function VerifyChart({ time, model, points, boundaryT }: VerifyChartProps) {
  const rows = useMemo(() => {
    const stride = Math.max(1, Math.ceil(time.length / 900));
    const data: Record<string, number>[] = [];
    for (let i = 0; i < time.length; i += stride) {
      data.push({
        t: Math.round(time[i] * 100) / 100,
        model: Math.round(model[i] * 100) / 100,
      });
    }
    return data;
  }, [time, model]);

  const trainPoints = useMemo(
    () => points.filter((p) => p.split === "train").map((p) => ({ t: p.t, train: p.value })),
    [points],
  );
  const testPoints = useMemo(
    () => points.filter((p) => p.split === "test").map((p) => ({ t: p.t, test: p.value })),
    [points],
  );

  const { theme } = useTheme();
  const palette =
    theme === "light"
      ? { grid: "#e2e8f0", axis: "#64748b", tipBg: "#ffffff", tipBorder: "#cbd5e1" }
      : { grid: "#1e293b", axis: "#64748b", tipBg: "#0f172a", tipBorder: "#334155" };

  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart margin={{ top: 30, right: 16, bottom: 4, left: 12 }}>
          <CartesianGrid stroke={palette.grid} strokeDasharray="3 3" />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            stroke={palette.axis}
            fontSize={11}
            tickLine={false}
            allowDuplicatedCategory={false}
            label={{ value: "дни", position: "insideBottomRight", offset: -2, fill: palette.axis, fontSize: 11 }}
          />
          <YAxis
            stroke={palette.axis}
            fontSize={11}
            width={80}
            tickFormatter={formatAxisValue}
            tickLine={false}
            label={{ value: "людей", angle: -90, position: "insideLeft", offset: 12, fill: palette.axis, fontSize: 11 }}
          />
          <Tooltip
            contentStyle={{ backgroundColor: palette.tipBg, border: `1px solid ${palette.tipBorder}`, borderRadius: 10, fontSize: 12 }}
            labelFormatter={(v) => `t = ${v} дн.`}
          />
          <Legend wrapperStyle={{ fontSize: 12, color: palette.axis }} />
          {boundaryT !== null && (
            <ReferenceLine
              x={boundaryT}
              stroke={palette.axis}
              strokeDasharray="5 4"
              label={{ value: "граница", fill: palette.axis, fontSize: 10, position: "insideTopRight", dy: 12 }}
            />
          )}
          <Line
            data={rows}
            type="monotone"
            dataKey="model"
            name="Модель"
            stroke="#e11d48"
            strokeWidth={2.5}
            dot={false}
            isAnimationActive={false}
          />
          <Scatter
            data={trainPoints}
            dataKey="train"
            name="Обучающие"
            fill="#059669"
            shape="circle"
          />
          <Scatter
            data={testPoints}
            dataKey="test"
            name="Контрольные"
            fill="#0284c7"
            shape="diamond"
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

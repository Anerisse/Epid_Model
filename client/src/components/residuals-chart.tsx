// ============================================================
// components/residuals-chart.tsx — график остатков верификации:
// отклонения (наблюдение − модель) по времени с нулевой линией.
// Случайный разброс вокруг нуля — признак адекватности модели;
// систематический тренд/смещение — признак структурной ошибки.
// ============================================================
import { useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "../lib/theme";

interface ResidualsChartProps {
  points: { t: number; value: number; split: "train" | "test" }[];
}

function formatAxisValue(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toFixed(1)} тыс.`;
  if (a >= 100) return String(Math.round(v));
  return v.toFixed(1);
}

export function ResidualsChart({ points }: ResidualsChartProps) {
  const train = useMemo(
    () => points.filter((p) => p.split === "train").map((p) => ({ t: p.t, train: p.value })),
    [points],
  );
  const test = useMemo(
    () => points.filter((p) => p.split === "test").map((p) => ({ t: p.t, test: p.value })),
    [points],
  );

  const { theme } = useTheme();
  const palette =
    theme === "light"
      ? { grid: "#e2e8f0", axis: "#64748b", tipBg: "#ffffff", tipBorder: "#cbd5e1" }
      : { grid: "#1e293b", axis: "#64748b", tipBg: "#0f172a", tipBorder: "#334155" };

  return (
    <div className="h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart margin={{ top: 8, right: 16, bottom: 4, left: 12 }}>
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
            label={{ value: "остаток", angle: -90, position: "insideLeft", offset: 12, fill: palette.axis, fontSize: 11 }}
          />
          <Tooltip
            contentStyle={{ backgroundColor: palette.tipBg, border: `1px solid ${palette.tipBorder}`, borderRadius: 10, fontSize: 12 }}
            labelFormatter={(v) => `t = ${v} дн.`}
            formatter={(value) => [typeof value === "number" ? value.toFixed(2) : String(value ?? ""), "e"]}
          />
          <Legend wrapperStyle={{ fontSize: 12, color: palette.axis }} />
          <ReferenceLine y={0} stroke={palette.axis} strokeWidth={1.5} />
          <Scatter data={train} dataKey="train" name="Обучающие" fill="#059669" shape="circle" />
          <Scatter data={test} dataKey="test" name="Контрольные" fill="#0284c7" shape="diamond" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

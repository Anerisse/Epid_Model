// ============================================================
// components/plan-ui.tsx — общие элементы эскизов разделов.
//
// Разделы «Анализ чувствительности» и «Сценарный анализ» пока
// существуют как интерактивные наброски интерфейса: серверных
// расчётов ещё нет, но состав блоков и элементы управления уже
// зафиксированы. Здесь собраны мелкие компоненты: пунктирный блок,
// кликабельный чип-настройка, таблица с демо-значениями и простое
// SVG-полотно для «примерных» графиков без вычислительного ядра.
// ============================================================
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

// Пунктирный блок: место будущего графика, таблицы или результата
export function BlockStub({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={cn(
        "grid h-[110px] place-items-center rounded-lg border border-dashed border-slate-800 px-4 text-center text-xs leading-relaxed text-slate-500",
        className,
      )}
    >
      {text}
    </div>
  );
}

// Чип настройки: тон выделяет рекомендованный вариант или предупреждение.
// С onClick чип становится настоящей кнопкой с aria-pressed (эскиз выбора).
const CHIP_TONES = {
  default: "border-slate-700 bg-ink-800 text-slate-300",
  emerald: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  sky: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  rose: "border-rose-500/40 bg-rose-500/10 text-rose-300",
} as const;

export type PlanChipTone = keyof typeof CHIP_TONES;

export function PlanChip({
  children,
  tone = "default",
  active,
  onClick,
  title,
  className,
}: {
  children: ReactNode;
  tone?: PlanChipTone;
  /** Выбран ли чип (только для кликабельного варианта). */
  active?: boolean;
  /** Обработчик клика: превращает чип в кнопку. */
  onClick?: () => void;
  title?: string;
  className?: string;
}) {
  const classes = cn(
    "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] leading-snug transition-all",
    CHIP_TONES[tone],
    onClick &&
      "cursor-pointer hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60",
    onClick && active === false && "opacity-60 hover:opacity-100",
    onClick && active === true && "ring-1 ring-emerald-400/60 shadow-[0_0_0_1px_rgba(16,185,129,0.2)]",
    className,
  );

  // Без onClick — обычная плашка (например, подпись результата)
  if (!onClick) {
    return (
      <span className={classes} title={title}>
        {children}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={Boolean(active)}
      className={classes}
    >
      {children}
    </button>
  );
}

// Таблица результата: колонки известны заранее, значения — демо-ряд
// (реальные появятся после серверного расчёта). rowLabels — имена
// параметров/сценариев, values — строки ячеек без первого столбца.
export function MockTable({
  columns,
  rowLabels,
  values,
  rows = 4,
  className,
}: {
  columns: string[];
  rowLabels?: string[];
  values?: string[][];
  rows?: number;
  className?: string;
}) {
  const count = Math.max(rows, rowLabels?.length ?? 0, values?.length ?? 0);
  const bodyColumns = columns.slice(1);
  return (
    <div
      className={cn(
        "overflow-x-auto rounded-lg border border-slate-800/80",
        className,
      )}
    >
      <table className="w-full text-left text-[11px]">
        <thead className="bg-ink-800/60 text-[10px] uppercase tracking-wider text-slate-500">
          <tr>
            {columns.map((c) => (
              <th key={c} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: count }).map((_, i) => (
            <tr key={i} className="border-t border-slate-800/70 text-slate-400">
              <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-slate-200">
                {rowLabels?.[i] ?? "—"}
              </td>
              {bodyColumns.map((c, j) => (
                <td key={c} className="whitespace-nowrap px-2.5 py-1.5 font-mono">
                  {values?.[i]?.[j] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Одна линия примерного графика: значения в произвольных единицах,
// stroke/dot — Tailwind-классы, чтобы цвета менялись вместе с темой.
export interface PlanSeries {
  label: string;
  values: number[];
  stroke: string;
  dot: string;
  dash?: boolean;
}

// Простое SVG-полотно: оси, сетка, линии (или ступени) и легенда.
// Ничего не считает: точки заданы заранее как «примерный эскиз».
export function PlanChart({
  series,
  xLabels = ["0", "25", "50", "75", "100"],
  yMax,
  height: _height,
  step = false,
  band,
  className,
}: {
  series: PlanSeries[];
  xLabels?: string[];
  /** Верхняя граница оси Y; по умолчанию — максимум по всем рядам. */
  yMax?: number;
  /** Необязательная подсказка высоты (сейчас график заполняет ширину контейнера). */
  height?: number;
  /** Ступенчатая линия (для траекторий u(t)). */
  step?: boolean;
  /** Коридор неопределённости: нижняя и верхняя границы по точкам. */
  band?: { low: number[]; high: number[]; label?: string };
  className?: string;
}) {
  const W = 640;
  const H = 200;
  const left = 42;
  const right = 12;
  const top = 12;
  const bottom = 26;
  const plotW = W - left - right;
  const plotH = H - top - bottom;

  const all = [...series.flatMap((s) => s.values), ...(band?.low ?? []), ...(band?.high ?? [])];
  const rawMax = yMax ?? Math.max(1, ...all) * 1.1;
  const max = rawMax > 0 ? rawMax : 1;

  // Перевод «доли оси» в координаты SVG
  const X = (i: number, n: number) => left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const Y = (v: number) => top + plotH - (Math.max(0, v) / max) * plotH;

  return (
    <div className={cn("space-y-1.5", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ aspectRatio: `${W} / ${H}` }}
        className="block h-auto w-full"
        role="img"
        aria-label="Примерный график (эскиз, без расчёта)"
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Горизонтальная сетка и подписи оси Y */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = top + plotH - f * plotH;
          return (
            <g key={f}>
              <line x1={left} y1={y} x2={W - right} y2={y} className="stroke-slate-800/70" strokeWidth="1" />
              <text x={left - 6} y={y + 3} textAnchor="end" className="fill-slate-500" fontSize="9">
                {(max * f).toFixed(max < 10 ? 1 : 0)}
              </text>
            </g>
          );
        })}
        {/* Подписи оси X */}
        {xLabels.map((label, i) => (
          <text
            key={`${label}-${i}`}
            x={X(i, xLabels.length)}
            y={H - 7}
            textAnchor="middle"
            className="fill-slate-500"
            fontSize="9"
          >
            {label}
          </text>
        ))}

        {/* Коридор неопределённости — заливка между границами */}
        {band && band.low.length > 0 && (
          <path
            d={`${band.low
              .map((v, i) => `${i === 0 ? "M" : "L"} ${X(i, band.low.length)} ${Y(v)}`)
              .join(" ")} ${band.high
              .map((v, i) => `L ${X(band.high.length - 1 - i, band.high.length)} ${Y(band.high[band.high.length - 1 - i])}`)
              .join(" ")} Z`}
            className="fill-emerald-400/10"
          />
        )}

        {/* Линии рядов: step=true рисует ступени с переключениями */}
        {series.map((s) => {
          const path = s.values
            .map((v, i) => {
              const x = X(i, s.values.length);
              const y = Y(v);
              if (i === 0) return `M ${x} ${y}`;
              return step ? `H ${x} V ${y}` : `L ${x} ${y}`;
            })
            .join(" ");
          return (
            <path
              key={s.label}
              d={path}
              fill="none"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              className={cn(s.stroke, s.dash && "opacity-70")}
              strokeDasharray={s.dash ? "5 4" : undefined}
            />
          );
        })}
      </svg>
      {/* Легенда */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-1 text-[10px] text-slate-400">
        {series.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", s.dot)} />
            {s.label}
          </span>
        ))}
        {band?.label && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-emerald-400/30" />
            {band.label}
          </span>
        )}
      </div>
    </div>
  );
}

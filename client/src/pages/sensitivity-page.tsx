// ============================================================
// pages/sensitivity-page.tsx — раздел «Анализ чувствительности».
//
// Интерактивный эскиз по требованиям из Docs/SA Scenario: целевая
// переменная, диапазоны и распределения параметров, метод (OAT /
// Моррис / Соболь) или «Авто», бюджет прогонов, прогресс и отмена,
// торнадо-диаграмма, таблица индексов, сравнение методов, проверка
// устойчивости, сохранение и пометка «готово для сценариев».
//
// Серверных расчётов нет: всё состояние локальное, графики и
// значения таблиц — демонстрационные. Модель выбирается в шапке.
// ============================================================
import { useEffect, useState } from "react";
import {
  Check,
  CirclePlay,
  FlaskConical,
  Gauge,
  GitCompareArrows,
  Radar,
  Save,
  SlidersHorizontal,
  Table2,
  Target,
  Tornado,
} from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Hint } from "../components/ui/hint";
import { MockTable, PlanChart, PlanChip } from "../components/plan-ui";
import { useModel } from "../lib/model-context";

// Компактный формат границы диапазона
function fmt(v: number): string {
  return String(Number(v.toFixed(3)));
}

// Параметры для эскиза: реальные из текущей модели, иначе пример SIR
const FALLBACK_PARAMS = ["β", "σ", "γ", "μ"];

// Типы распределений, переключаемые по клику на чипе
const DISTRIBUTIONS = ["равномерное", "нормальное", "логнормальное"];

// Методы анализа и демо-индексы влияния (по убыванию)
const METHODS = [
  { id: "auto", label: "Авто — рекомендуется" },
  { id: "oat", label: "OAT + торнадо" },
  { id: "morris", label: "Моррис" },
  { id: "sobol", label: "Соболь" },
] as const;
type MethodId = (typeof METHODS)[number]["id"];

const TARGETS = ["Заболеваемость", "Смертность", "Доля устойчивого штамма", "Интегральный J"];
const INFLUENCE = [0.42, 0.24, 0.15, 0.08];
const TORNADO_WEIGHTS = [92, 66, 42, 24];

export function SensitivityPage() {
  const { structure, presets, labels } = useModel();
  const modelParams = (structure?.parameters ?? []).filter((p) => p !== "N" && p !== "n");
  const params = (modelParams.length ? modelParams : FALLBACK_PARAMS).slice(0, 4);

  // Локальное состояние эскиза: ничего не уходит на сервер
  const [target, setTarget] = useState(TARGETS[0]);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [distributions, setDistributions] = useState<Record<string, string>>({});
  const [method, setMethod] = useState<MethodId>("auto");
  const [budget, setBudget] = useState(2400);
  const [notify, setNotify] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [resultMethod, setResultMethod] = useState<Exclude<MethodId, "auto">>("sobol");
  const [sampleSize, setSampleSize] = useState(1000);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState("");
  const [comment, setComment] = useState("β доминирует, но взаимодействие с σ значимо…");

  // Демо-прогресс: простое «прокручивание» шкалы без расчётов
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setProgress((p) => Math.min(100, p + 2)), 60);
    return () => window.clearInterval(id);
  }, [running]);
  useEffect(() => {
    if (running && progress >= 100) setRunning(false);
  }, [running, progress]);

  const activeParams = params.filter((p) => enabled[p] !== false);
  const effectiveMethod: Exclude<MethodId, "auto"> =
    method === "auto" ? (params.length > 3 ? "sobol" : "morris") : method;
  const estimateSeconds = Math.max(5, Math.round(budget / 60));
  const done = progress >= 100;

  // Строки таблицы индексов зависят от выбранного метода (демо-значения)
  const tableValues = params.map((_, i) => {
    const inf = INFLUENCE[i] ?? 0.04;
    if (resultMethod === "oat") {
      return [inf.toFixed(2), (inf * 0.17).toFixed(2), "—", "—", `± ${(inf * 0.05).toFixed(2)}`, String(i + 1)];
    }
    if (resultMethod === "morris") {
      return [inf.toFixed(2), (inf * 0.21).toFixed(2), "—", "—", `± ${(inf * 0.06).toFixed(2)}`, String(i + 1)];
    }
    return [
      "—",
      "—",
      (inf * 0.9).toFixed(2),
      Math.min(0.95, inf * 1.3).toFixed(2),
      `± ${(inf * 0.04).toFixed(2)}`,
      String(i + 1),
    ];
  });

  // Порядок топ-3 у методов слегка отличается — для сравнения
  const topByMethod: Record<Exclude<MethodId, "auto">, string[]> = {
    oat: params.slice(0, 3),
    morris: params.slice(0, 3),
    sobol: [params[0], params[2], params[1]].filter(Boolean),
  };

  const start = () => {
    setProgress(0);
    setRunning(true);
    setNotice("");
  };

  return (
    // Ниже xl блоки идут друг за другом, выше — две колонки во всю высоту окна
    <div className="grid h-full min-h-0 auto-rows-min content-start grid-cols-1 gap-4 overflow-y-auto p-5 xl:auto-rows-auto xl:content-normal xl:grid-cols-[minmax(320px,400px)_1fr] xl:overflow-hidden">
      {/* Левая колонка — настройка анализа */}
      <div className="min-h-0 space-y-4 pr-1 xl:overflow-y-auto">
        {/* Статус раздела (модель выбирается в шапке) */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Gauge className="size-4 text-emerald-300" />
                Анализ чувствительности
              </CardTitle>
              <Badge variant="amber">эскиз</Badge>
            </div>
            <CardDescription>
              Какие параметры определяют исход эпидемии и насколько устойчив этот вывод.
              Модель выбирается в шапке; серверный модуль — POST /api/sensitivity (в разработке).
            </CardDescription>
          </CardHeader>
        </Card>

        {/* 1. Целевая переменная */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Target className="size-4 text-slate-400" />
              Целевая переменная
            </CardTitle>
            <CardDescription>Выход модели, чувствительность которого исследуется.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {TARGETS.map((t) => (
                <PlanChip key={t} active={target === t} onClick={() => setTarget(t)}>
                  {t}
                </PlanChip>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Список строится по выходам модели; для каждого показателя — свой прогон.
            </p>
          </CardContent>
        </Card>

        {/* 2. Параметры и диапазоны */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-slate-400" />
              Параметры и диапазоны
              <Hint text="Для каждого параметра задаются границы и тип распределения: равномерное, нормальное или логнормальное. Снятая галочка фиксирует параметр — он не участвует в анализе." />
            </CardTitle>
            <CardDescription>Границы, распределение и участие в анализе.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {params.map((p) => {
              const preset = presets?.[p];
              const isOn = enabled[p] !== false;
              const dist = distributions[p] ?? DISTRIBUTIONS[0];
              return (
                <div
                  key={p}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 bg-ink-800/40 px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setEnabled((prev) => ({ ...prev, [p]: !isOn }))}
                    title={isOn ? "Зафиксировать параметр" : "Включить параметр в анализ"}
                    aria-pressed={isOn}
                    className={
                      isOn
                        ? "grid size-4 shrink-0 place-items-center rounded border border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
                        : "grid size-4 shrink-0 place-items-center rounded border border-slate-600 bg-ink-800 text-slate-500"
                    }
                  >
                    {isOn && <Check className="size-3" />}
                  </button>
                  <span className="font-mono text-xs text-slate-200">{p}</span>
                  <span className="min-w-0 truncate text-[11px] text-slate-500">
                    {labels[p]?.ru ?? "название не задано"}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-slate-400">
                    {preset ? `${fmt(preset.min)}…${fmt(preset.max)}` : "—"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDistributions((prev) => ({
                        ...prev,
                        [p]: DISTRIBUTIONS[(DISTRIBUTIONS.indexOf(dist) + 1) % DISTRIBUTIONS.length],
                      }))
                    }
                    title="Сменить распределение"
                    className="shrink-0 rounded-full border border-slate-700 bg-ink-800 px-2 py-0.5 text-[10px] text-slate-400 transition-colors hover:border-emerald-500/50 hover:text-emerald-300"
                  >
                    {dist}
                  </button>
                </div>
              );
            })}
            <p className="text-[11px] text-slate-500">
              В анализе участвуют: {activeParams.length || "—"} · нажмите на распределение, чтобы сменить тип
            </p>
          </CardContent>
        </Card>

        {/* 3. Метод и бюджет */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-slate-400" />
              Метод и бюджет
              <Hint text="«Авто» предложит метод по числу параметров, бюджету времени и требуемой точности и объяснит выбор. Бюджет ограничивает число прогонов модели и/или время расчёта." />
            </CardTitle>
            <CardDescription>Три метода, автоматический выбор и ограничения расчёта.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {METHODS.map((m) => (
                <PlanChip key={m.id} active={method === m.id} onClick={() => setMethod(m.id)}>
                  {m.label}
                </PlanChip>
              ))}
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>Бюджет прогонов</span>
                <span className="font-mono text-slate-300">≈ {budget.toLocaleString("ru-RU")}</span>
              </div>
              <input
                type="range"
                min={200}
                max={5000}
                step={100}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="sim-range w-full"
                aria-label="Бюджет прогонов"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: "прогонов", value: `≈ ${budget.toLocaleString("ru-RU")}` },
                { label: "время", value: `≈ ${estimateSeconds} с` },
                { label: "точность", value: effectiveMethod === "sobol" ? "0.01" : "0.03" },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-dashed border-slate-800 p-2 text-center">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">{m.label}</p>
                  <p className="font-mono text-[11px] text-slate-300">{m.value}</p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">
              Выбран метод: <span className="text-emerald-300">{effectiveMethod}</span>. Набор настроек можно
              сохранить как шаблон.
            </p>
          </CardContent>
        </Card>

        {/* 4. Запуск и контроль */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <CirclePlay className="size-4 text-slate-400" />
              Запуск и контроль
            </CardTitle>
            <CardDescription>Прогресс, отмена без потери промежуточных результатов.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-emerald-500/70 transition-[width] duration-100"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {done ? "завершено" : running ? `${Math.round((progress / 100) * budget)}` : "0"} из ≈{" "}
                {budget.toLocaleString("ru-RU")} прогонов
              </span>
              <span>{done ? "готово" : running ? `≈ ${Math.max(1, Math.round((estimateSeconds * (100 - progress)) / 100))} с` : "осталось —"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" onClick={start} disabled={running}>
                {running ? "Расчёт идёт…" : progress > 0 ? "Повторить прогон" : "Запустить прогон"}
              </Button>
              <PlanChip
                onClick={() => setRunning(false)}
                title={running ? "Остановить демонстрационный прогресс" : "Нет активного расчёта"}
              >
                Отменить расчёт
              </PlanChip>
              <PlanChip active={notify} onClick={() => setNotify((v) => !v)}>
                Уведомить о завершении
              </PlanChip>
            </div>
            {done && (
              <p className="text-[11px] text-emerald-300">Прогон завершён — результаты справа обновлены (демо).</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Правая колонка — результаты анализа */}
      <div className="min-h-0 space-y-4 pr-1 xl:overflow-y-auto">
        {/* 5. Торнадо-диаграмма (OAT) */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Tornado className="size-4 text-slate-400" />
              Торнадо-диаграмма (OAT)
              <Hint text="Параметры меняются по одному при фиксированных остальных. Чем длиннее полоса, тем сильнее параметр сдвигает целевую переменную вниз (слева) или вверх (справа)." />
            </CardTitle>
            <CardDescription>Влияние одиночного изменения каждого параметра · цель: {target.toLowerCase()}.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="space-y-1.5">
              {params.map((p, i) => {
                const w = TORNADO_WEIGHTS[i] ?? 20;
                const faded = enabled[p] === false;
                return (
                  <div key={p} className={faded ? "grid grid-cols-[76px_1fr] opacity-40" : "grid grid-cols-[76px_1fr]"}>
                    <span className="truncate text-right font-mono text-[11px] text-slate-300">{p}</span>
                    <div className="relative h-4">
                      <span className="absolute left-1/2 top-0 h-full w-px bg-slate-700" />
                      <span
                        className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm bg-rose-500/30"
                        style={{ right: "50%", width: `${w / 2}%` }}
                      />
                      <span
                        className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm bg-emerald-500/30"
                        style={{ left: "50%", width: `${(w * 0.72) / 2}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between px-1 text-[10px] text-slate-600">
              <span>← снижение отклика</span>
              <span>рост отклика →</span>
            </div>
          </CardContent>
        </Card>

        {/* 6. Результаты по методам */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Table2 className="size-4 text-slate-400" />
              Результаты по методам
            </CardTitle>
            <CardDescription>
              Ранжирование параметров с индексами влияния, доверительными интервалами и пояснением,
              как читать показатели.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {(["oat", "morris", "sobol"] as const).map((m) => (
                <PlanChip key={m} active={resultMethod === m} onClick={() => setResultMethod(m)}>
                  {m === "oat" ? "OAT" : m === "morris" ? "Моррис (μ*, σ)" : "Соболь (Sᵢ, Sₜᵢ)"}
                </PlanChip>
              ))}
            </div>
            <MockTable
              columns={["Параметр", "μ*", "σ", "Sᵢ", "Sₜᵢ", "ДИ", "Ранг"]}
              rowLabels={params}
              values={tableValues}
            />
            <p className="text-[11px] text-slate-500">
              Сортировка и фильтрация по силе влияния; при наведении — значение параметра и его вклад.
            </p>
          </CardContent>
        </Card>

        {/* 7. Сравнение методов */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <GitCompareArrows className="size-4 text-slate-400" />
              Сравнение методов
            </CardTitle>
            <CardDescription>
              Три метода рядом: ранги параметров, совпадение топ-3 и стоимость в прогонах — без ручного
              сведения таблиц.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              {(["oat", "morris", "sobol"] as const).map((m) => (
                <div key={m} className="rounded-lg border border-dashed border-slate-800 p-2">
                  <p className="text-[10px] uppercase tracking-wider text-slate-500">
                    {m === "oat" ? "OAT" : m === "morris" ? "Моррис" : "Соболь"}
                  </p>
                  <p className="font-mono text-[11px] text-slate-400">
                    {m === "oat" ? "2n прогонов" : m === "morris" ? "r·(n+1)" : "N·(2n+2)"}
                  </p>
                  <ol className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                    {topByMethod[m].map((p, i) => (
                      <li key={p}>{i + 1}. {p}</li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <PlanChip tone="emerald">Совпадение топ-3: 2/3</PlanChip>
              <PlanChip tone="amber">Расхождения: σ ↔ γ</PlanChip>
            </div>
          </CardContent>
        </Card>

        {/* 8. Устойчивость результата */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Radar className="size-4 text-slate-400" />
              Устойчивость результата
              <Hint text="Индексы чувствительности пересчитываются при разном размере выборки и разных диапазонах. Если при увеличении N ранжирование не меняется, вывод можно считать стабильным." />
            </CardTitle>
            <CardDescription>Стабилизация индексов при росте выборки и смене диапазонов.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {[100, 500, 1000, 5000].map((n) => (
                <PlanChip key={n} active={sampleSize === n} onClick={() => setSampleSize(n)}>
                  N = {n}
                </PlanChip>
              ))}
            </div>
            <PlanChart
              height={150}
              xLabels={["100", "500", "1000", "2000", "5000"]}
              yMax={0.6}
              series={[
                {
                  label: "Sᵢ β (демо)",
                  values: [0.28, 0.38, 0.41, 0.42, 0.42],
                  stroke: "stroke-emerald-400",
                  dot: "bg-emerald-400",
                },
                {
                  label: "Sᵢ σ (демо)",
                  values: [0.1, 0.17, 0.2, 0.21, 0.21],
                  stroke: "stroke-sky-400",
                  dot: "bg-sky-400",
                },
              ]}
            />
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-800 p-2">
              <Badge variant={sampleSize >= 1000 ? "emerald" : "amber"}>
                {sampleSize >= 1000 ? "стабилизировалось" : "ещё нет"}
              </Badge>
              <p className="text-[11px] leading-relaxed text-slate-500">
                При N = {sampleSize} ранжирование {sampleSize >= 1000 ? "не меняется" : "может меняться"}.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 9. Сохранение и передача */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Save className="size-4 text-slate-400" />
              Сохранение и передача
            </CardTitle>
            <CardDescription>
              Конфигурация прогона, комментарий к результату, экспорт и пометка «готово для сценариев».
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={2}
              placeholder="Комментарий исследователя…"
              className="w-full resize-y rounded-lg border border-slate-800 bg-ink-800/40 px-2.5 py-2 text-[11px] italic text-slate-300 outline-none focus:border-emerald-500/50"
            />
            <div className="flex flex-wrap gap-1.5">
              <PlanChip
                onClick={() => {
                  setSaved(true);
                  setNotice("Конфигурация сохранена локально (демо).");
                }}
              >
                Сохранить конфигурацию
              </PlanChip>
              <PlanChip onClick={() => setNotice("Экспорт CSV / JSON появится после серверного расчёта.")}>
                CSV / JSON
              </PlanChip>
              <PlanChip onClick={() => setNotice("Ссылка коллеге появится после сохранения прогона.")}>
                Ссылка коллеге
              </PlanChip>
              <PlanChip
                tone={ready ? "emerald" : "default"}
                active={ready}
                onClick={() => {
                  setReady((v) => !v);
                  setNotice(ready ? "Пометка снята." : "Пометка «готово для сценариев» выставлена.");
                }}
              >
                {ready ? "✓ Готово для сценариев" : "Пометить «готово для сценариев»"}
              </PlanChip>
            </div>
            {(saved || notice) && (
              <p className="text-[11px] text-emerald-300">
                {notice || "Конфигурация сохранена локально (демо)."}
              </p>
            )}
            <p className="text-[11px] text-slate-500">
              Пометка передаёт ранжирование параметров в модуль сценарного анализа и привязывает его к
              версии модели.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

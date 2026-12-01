// ============================================================
// pages/scenario-page.tsx — раздел «Сценарный анализ».
//
// Интерактивный эскиз по требованиям из Docs/SA Scenario:
// управляющие параметры с индексами чувствительности, горизонт
// и веса, бюджет, три режима (ручной / сравнение / оптимальный),
// прогресс и отмена, графики заболеваемости и смертности,
// сравнительная таблица, диаграмма «затраты-выгода», траектории
// u(t), проверка устойчивости и отчёт.
//
// Серверных расчётов нет: состояние локальное, графики — примерные.
// Модель выбирается в шапке приложения, а не на этой вкладке.
// ============================================================
import { useEffect, useState } from "react";
import {
  CalendarRange,
  ChartLine,
  ChartSpline,
  Check,
  CirclePlay,
  Coins,
  FileText,
  FlaskConical,
  Radar,
  SlidersHorizontal,
  Table2,
  Workflow,
} from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Hint } from "../components/ui/hint";
import { MockTable, PlanChart, PlanChip } from "../components/plan-ui";
import { useModel } from "../lib/model-context";

// Параметры для эскиза: реальные из модели, иначе пример SIR
const FALLBACK_PARAMS = ["β", "σ", "γ"];

// Эскизные индексы чувствительности рядом с управляющими параметрами
const INFLUENCE = [0.42, 0.18, 0.11];

// Сценарии comparative таблицы и графика
const SCENARIOS = ["Базовый", "Карантин", "Вакцинация"] as const;
type ScenarioName = (typeof SCENARIOS)[number];

// Цвета линий сценариев: Tailwind-классы, чтобы слушать тему
const SERIES_STYLE: Record<ScenarioName, { stroke: string; dot: string }> = {
  Базовый: { stroke: "stroke-slate-400", dot: "bg-slate-400" },
  Карантин: { stroke: "stroke-sky-400", dot: "bg-sky-400" },
  Вакцинация: { stroke: "stroke-emerald-400", dot: "bg-emerald-400" },
};

// Тон чипа сценария совпадает с цветом его линии на графике
const CHIP_TONE: Record<ScenarioName, "default" | "sky" | "emerald"> = {
  Базовый: "default",
  Карантин: "sky",
  Вакцинация: "emerald",
};

// Демо-ряды: заболеваемость и смертность по сценариям
const INCIDENCE: Record<ScenarioName, number[]> = {
  Базовый: [100, 420, 1800, 3900, 3100, 1400, 500],
  Карантин: [100, 380, 1200, 2100, 1700, 800, 260],
  Вакцинация: [100, 340, 950, 1400, 900, 350, 90],
};
const DEATHS: Record<ScenarioName, number[]> = {
  Базовый: [0, 4, 32, 135, 290, 450, 620],
  Карантин: [0, 3, 24, 86, 170, 265, 380],
  Вакцинация: [0, 2, 14, 48, 88, 125, 150],
};

const CRITERIA = [
  { id: "incidence", label: "минимум заболеваемости" },
  { id: "deaths", label: "минимум смертности" },
  { id: "cost", label: "минимум затрат" },
  { id: "benefit", label: "максимум выгоды" },
] as const;
type CriterionId = (typeof CRITERIA)[number]["id"];

const WINNER: Record<CriterionId, ScenarioName> = {
  incidence: "Вакцинация",
  deaths: "Вакцинация",
  cost: "Базовый",
  benefit: "Вакцинация",
};

export function ScenarioPage() {
  const { structure, labels } = useModel();
  const modelParams = (structure?.parameters ?? []).filter((p) => p !== "N" && p !== "n");
  const params = (modelParams.length ? modelParams : FALLBACK_PARAMS).slice(0, 3);

  // Локальное состояние эскиза: серверные расчёты пока не вызываются
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<"manual" | "compare" | "optimal">("compare");
  const [horizon, setHorizon] = useState("5 лет");
  const [customYears, setCustomYears] = useState(4);
  const [w1, setW1] = useState(0.6);
  const [budget, setBudget] = useState(1_000_000);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState<Record<ScenarioName, boolean>>({
    Базовый: true,
    Карантин: true,
    Вакцинация: true,
  });
  const [corridor, setCorridor] = useState(true);
  const [criterion, setCriterion] = useState<CriterionId>("incidence");
  const [morrisDone, setMorrisDone] = useState(false);
  const [note, setNote] = useState("вариант с вакцинацией снижает пик на 64% при том же бюджете…");
  const [notice, setNotice] = useState("");

  // Демо-прогресс по пяти сценариям (без обращения к серверу)
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setProgress((p) => Math.min(100, p + 3)), 70);
    return () => window.clearInterval(id);
  }, [running]);
  useEffect(() => {
    if (running && progress >= 100) setRunning(false);
  }, [running, progress]);

  const done = progress >= 100;
  const activeParams = params.filter((p) => enabled[p] !== false);
  const shownScenarios = SCENARIOS.filter((s) => visible[s]);

  // Значения сравнительной таблицы — демонстрационные
  const tableValues: string[][] = [
    ["3 900", "4 100", "620", "0", "—", "3"],
    ["2 100", "2 350", "380", "350 000", "+38%", "2"],
    ["1 400", "980", "150", "620 000", "+61%", "1"],
  ];

  const start = () => {
    setProgress(0);
    setRunning(true);
    setNotice("");
  };

  return (
    // Ниже xl блоки идут друг за другом, выше — две колонки во всю высоту окна
    <div className="grid h-full min-h-0 auto-rows-min content-start grid-cols-1 gap-4 overflow-y-auto p-5 xl:auto-rows-auto xl:content-normal xl:grid-cols-[minmax(320px,410px)_1fr] xl:overflow-hidden">
      {/* Левая колонка — настройка сценариев */}
      <div className="min-h-0 space-y-4 pr-1 xl:overflow-y-auto">
        {/* Статус раздела (модель выбирается в шапке) */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Workflow className="size-4 text-emerald-300" />
                Сценарный анализ
              </CardTitle>
              <Badge variant="amber">эскиз</Badge>
            </div>
            <CardDescription>
              Сравнение вмешательств и поиск оптимального управления. Модель выбирается в шапке;
              серверный модуль — POST /api/scenario (в разработке).
            </CardDescription>
          </CardHeader>
        </Card>

        {/* 1. Управляющие параметры */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-slate-400" />
              Управляющие параметры
              <Hint text="Список предлагается по результатам анализа чувствительности: чем выше индекс, тем сильнее параметр влияет на исход. Параметр можно добавить вручную, но система предупредит, что он слабо влияет." />
            </CardTitle>
            <CardDescription>
              Отбор параметров, которые будут меняться в сценарии, с показателем влияния.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {params.map((p, i) => {
              const isOn = enabled[p] !== false;
              return (
                <div
                  key={p}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 bg-ink-800/40 px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setEnabled((prev) => ({ ...prev, [p]: !isOn }))}
                    aria-pressed={isOn}
                    title={isOn ? "Исключить параметр" : "Включить параметр"}
                    className={
                      isOn
                        ? "grid size-4 shrink-0 place-items-center rounded border border-emerald-500/60 bg-emerald-500/20 text-emerald-300"
                        : "grid size-4 shrink-0 place-items-center rounded border border-slate-600 text-slate-500"
                    }
                  >
                    {isOn && <Check className="size-3" />}
                  </button>
                  <span className="font-mono text-xs text-slate-200">{p}</span>
                  <span className="min-w-0 truncate text-[11px] text-slate-500">
                    {labels[p]?.ru ?? "название не задано"}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-emerald-300">
                    Sᵢ {(INFLUENCE[i] ?? 0.05).toFixed(2)}
                  </span>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-1.5 pt-1">
              <PlanChip tone="emerald">Ранжирование из SA</PlanChip>
              <PlanChip
                active={enabled["A"] === true}
                onClick={() => {
                  setEnabled((prev) => ({ ...prev, A: !prev.A }));
                  setNotice(enabled["A"] ? "Параметр A убран." : "Параметр A добавлен вручную (демо).");
                }}
                title="Добавить параметр вручную (демо)"
              >
                + добавить параметр вручную
              </PlanChip>
            </div>
            <p className="text-[11px] text-slate-500">
              В сценарии участвуют: {activeParams.length || "—"} · слабо влияющие параметры помечаются предупреждением.
            </p>
          </CardContent>
        </Card>

        {/* 2. Настройка сценариев */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <CalendarRange className="size-4 text-slate-400" />
              Настройка сценариев
              <Hint text="Горизонт — период прогноза (обычно 3–5 лет). Веса w₁ и w₂ задают важность снижения заболеваемости и смертности: чем больше вес, тем сильнее этот показатель влияет на итоговую оценку сценария." />
            </CardTitle>
            <CardDescription>Горизонт, веса целевых показателей и бюджет.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {/* Режим работы */}
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Режим</p>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "manual", title: "Ручной", note: "свои значения" },
                  { id: "compare", title: "Сравнение", note: "2–5 вариантов" },
                  { id: "optimal", title: "Оптимальный", note: "SLSQP" },
                ].map((m) => {
                  const active = mode === m.id;
                  return (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => setMode(m.id as typeof mode)}
                      aria-pressed={active}
                      className={
                        active
                          ? "rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2 text-left transition-colors"
                          : "rounded-lg border border-slate-800 bg-ink-800/40 p-2 text-left transition-colors hover:border-slate-600"
                      }
                    >
                      <p className={active ? "text-[11px] font-semibold text-emerald-300" : "text-[11px] font-semibold text-slate-300"}>
                        {m.title}
                      </p>
                      <p className="text-[10px] text-slate-500">{m.note}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Горизонт */}
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Горизонт</p>
              <div className="flex flex-wrap gap-1.5">
                {["3 года", "5 лет", "свой период"].map((h) => (
                  <PlanChip key={h} active={horizon === h} onClick={() => setHorizon(h)}>
                    {h}
                  </PlanChip>
                ))}
              </div>
              {horizon === "свой период" && (
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={customYears}
                    onChange={(e) => setCustomYears(Number(e.target.value))}
                    className="sim-range flex-1"
                    aria-label="Горизонт в годах"
                  />
                  <span className="font-mono text-[11px] text-slate-300">{customYears} лет</span>
                </div>
              )}
            </div>

            {/* Веса и бюджет */}
            <div className="space-y-2">
              <div className="rounded-lg border border-dashed border-slate-800 p-2">
                <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                  <span>Веса</span>
                  <span className="font-mono normal-case tracking-normal text-slate-400">w₁ + w₂ = 1</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={w1}
                  onChange={(e) => setW1(Number(e.target.value))}
                  className="sim-range w-full"
                  aria-label="Вес заболеваемости"
                />
                <p className="mt-1 font-mono text-[11px] text-slate-300">
                  w₁ = {w1.toFixed(1)} · заболеваемость
                </p>
                <p className="font-mono text-[11px] text-slate-300">
                  w₂ = {(1 - w1).toFixed(1)} · смертность
                </p>
              </div>
              <div className="rounded-lg border border-dashed border-slate-800 p-2">
                <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                  <span>Бюджет</span>
                  <span className="font-mono normal-case tracking-normal text-slate-400">ограничение SLSQP</span>
                </div>
                <input
                  type="range"
                  min={100_000}
                  max={3_000_000}
                  step={100_000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  className="sim-range w-full"
                  aria-label="Бюджет вмешательств"
                />
                <p className="mt-1 font-mono text-[11px] text-slate-300">{budget.toLocaleString("ru-RU")} ед.</p>
              </div>
            </div>

            <p className="text-[11px] text-slate-500">
              Конфигурацию сценария можно сохранить как шаблон.
            </p>
          </CardContent>
        </Card>

        {/* 3. Запуск и контроль */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <CirclePlay className="size-4 text-slate-400" />
              Запуск и контроль
            </CardTitle>
            <CardDescription>Оценка времени, прогресс и отмена с сохранением результатов.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-emerald-500/70 transition-[width] duration-100"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>{done ? "завершено" : `${Math.round((progress / 100) * 5)} из 5 сценариев`}</span>
              <span>≈ 8 с · ≈ 750 прогонов</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" onClick={start} disabled={running}>
                {running ? "Расчёт идёт…" : progress > 0 ? "Повторить прогон" : "Запустить прогон"}
              </Button>
              <PlanChip onClick={() => setRunning(false)}>Отменить расчёт</PlanChip>
            </div>
            {done && <p className="text-[11px] text-emerald-300">Прогон завершён — результаты справа обновлены (демо).</p>}
          </CardContent>
        </Card>
      </div>

      {/* Правая колонка — результаты сценариев */}
      <div className="min-h-0 space-y-4 pr-1 xl:overflow-y-auto">
        {/* 4. Динамика по сценариям */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <ChartLine className="size-4 text-slate-400" />
              Динамика по сценариям
              <Hint text="Кривые заболеваемости и смертности для каждого сценария на одном графике. «Коридор» показывает разброс исходов с учётом неопределённости наиболее влиятельных параметров." />
            </CardTitle>
            <CardDescription>Заболеваемость и смертность по сценариям на одном экране.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {SCENARIOS.map((s) => (
                <PlanChip
                  key={s}
                  tone={CHIP_TONE[s]}
                  active={visible[s]}
                  onClick={() => setVisible((prev) => ({ ...prev, [s]: !prev[s] }))}
                  title="Показать / скрыть сценарий на графике"
                >
                  {visible[s] ? "✓ " : ""}{s}
                </PlanChip>
              ))}
              <PlanChip active={corridor} onClick={() => setCorridor((v) => !v)}>
                коридор неопределённости
              </PlanChip>
            </div>
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Заболеваемость I(t)</p>
              <PlanChart
                height={180}
                xLabels={["0", "10", "20", "30", "40", "50", "60"]}
                yMax={4200}
                series={shownScenarios.map((s) => ({
                  label: s,
                  values: INCIDENCE[s],
                  ...SERIES_STYLE[s],
                }))}
                band={
                  corridor && shownScenarios.includes("Вакцинация")
                    ? {
                        low: INCIDENCE.Вакцинация.map((v) => v * 0.82),
                        high: INCIDENCE.Вакцинация.map((v) => v * 1.22),
                        label: "коридор",
                      }
                    : undefined
                }
              />
            </div>
            <div>
              <p className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Смертность D(t)</p>
              <PlanChart
                height={140}
                xLabels={["0", "10", "20", "30", "40", "50", "60"]}
                yMax={650}
                series={shownScenarios.map((s) => ({
                  label: s,
                  values: DEATHS[s],
                  ...SERIES_STYLE[s],
                }))}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Пояснения к показателям — простым языком, без математических обозначений.
            </p>
          </CardContent>
        </Card>

        {/* 5. Сравнительная таблица */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Table2 className="size-4 text-slate-400" />
              Сравнительная таблица
            </CardTitle>
            <CardDescription>
              Ключевые показатели сценариев; лучший вариант выделяется по выбранному критерию.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <MockTable
              columns={["Сценарий", "Пик I", "Итог I", "Смертность", "Затраты", "Выгода", "Ранг"]}
              rowLabels={[...SCENARIOS]}
              values={tableValues}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {CRITERIA.map((c) => (
                <PlanChip key={c.id} active={criterion === c.id} onClick={() => setCriterion(c.id)}>
                  {c.label}
                </PlanChip>
              ))}
              <Badge variant="emerald">лучший: {WINNER[criterion]}</Badge>
            </div>
          </CardContent>
        </Card>

        {/* 6. Затраты — выгода */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Coins className="size-4 text-slate-400" />
              Затраты — выгода
              <Hint text="По горизонтали — затраты сценария, по вертикали — достигнутый эффект. Лучшие варианты расположены выше и левее: больше пользы при меньших затратах." />
            </CardTitle>
            <CardDescription>Какой сценарий даёт лучший результат при заданном бюджете.</CardDescription>
          </CardHeader>
          <CardContent>
            <svg
              viewBox="0 0 300 170"
              style={{ aspectRatio: "300 / 170" }}
              className="block h-auto w-full"
              role="img"
              aria-label="Эскиз диаграммы затраты-выгода"
            >
              {/* Оси и уровень бюджета */}
              <line x1="34" y1="146" x2="292" y2="146" className="stroke-slate-700" strokeWidth="1" />
              <line x1="34" y1="146" x2="34" y2="10" className="stroke-slate-700" strokeWidth="1" />
              <line x1="34" y1="118" x2="292" y2="118" className="stroke-slate-700" strokeWidth="1" strokeDasharray="4 4" />
              <text x="40" y="114" className="fill-slate-500" fontSize="6">уровень бюджета</text>
              <text x="160" y="164" className="fill-slate-500" fontSize="6">затраты →</text>
              <text x="6" y="20" className="fill-slate-500" fontSize="6">выгода ↑</text>
              <text x="38" y="22" className="fill-emerald-300" fontSize="6">лучше</text>
              {/* Точки сценариев */}
              <circle cx="110" cy="46" r="3" className="fill-emerald-400/70" />
              <text x="118" y="46" className="fill-slate-300" fontSize="6">Вакцинация</text>
              <circle cx="170" cy="84" r="3" className="fill-sky-400/70" />
              <text x="178" y="84" className="fill-slate-300" fontSize="6">Карантин</text>
              <circle cx="96" cy="128" r="3" className="fill-slate-400/70" />
              <text x="104" y="128" className="fill-slate-300" fontSize="6">Базовый</text>
            </svg>
          </CardContent>
        </Card>

        {/* 7. Оптимальные траектории u(t) */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <ChartSpline className="size-4 text-slate-400" />
              Оптимальные траектории u(t)
            </CardTitle>
            <CardDescription>
              Для оптимального режима — что и когда менять: рекомендуемые значения управляющих
              параметров во времени.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <PlanChart
              height={150}
              step
              xLabels={["0", "1", "2", "3", "4", "5"]}
              yMax={1}
              series={[
                {
                  label: "усиление β (демо)",
                  values: [0, 0.6, 0.6, 0.3, 0.3, 0],
                  stroke: "stroke-emerald-400",
                  dot: "bg-emerald-400",
                },
                {
                  label: "контроль σ (демо)",
                  values: [0.2, 0.2, 0.8, 0.8, 0.5, 0.5],
                  stroke: "stroke-sky-400",
                  dot: "bg-sky-400",
                },
              ]}
            />
            <div className="flex flex-wrap gap-1.5">
              <PlanChip active={mode === "manual"} onClick={() => setMode("manual")}>
                Ручной режим — траектории не строятся
              </PlanChip>
              <PlanChip active={mode === "optimal"} onClick={() => setMode("optimal")}>
                Оптимальный режим · SLSQP
              </PlanChip>
            </div>
          </CardContent>
        </Card>

        {/* 8. Проверка устойчивости */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Radar className="size-4 text-slate-400" />
              Проверка устойчивости
              <Hint text="Быстрый прогон упрощённого анализа чувствительности (метод Морриса) прямо из окна результатов: показывает, зависит ли вывод о лучшем сценарии от неопределённости параметров." />
            </CardTitle>
            <CardDescription>Быстрый Моррис: не случаен ли вывод о лучшем сценарии.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-800 p-2">
              <FlaskConical className="size-4 shrink-0 text-slate-500" />
              <p className="text-[11px] leading-relaxed text-slate-500">
                {morrisDone
                  ? "Результат (демо): вывод устойчив — ранжирование сценариев сохраняется при изменении параметров."
                  : "Результат: «вывод устойчив» / «зависит от неопределённости» с перечнем параметров, которые меняют ранжирование."}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <PlanChip
                active={morrisDone}
                onClick={() => {
                  setMorrisDone((v) => !v);
                  setNotice(morrisDone ? "Проверка сброшена." : "Быстрый Моррис завершён (демо).");
                }}
              >
                {morrisDone ? "✓ Проверено" : "Запустить быстрый Моррис"}
              </PlanChip>
              <PlanChip onClick={() => setNotice("Настройки проверки появятся после серверного расчёта.")}>
                Другие настройки проверки
              </PlanChip>
            </div>
          </CardContent>
        </Card>

        {/* 9. Сохранение и отчётность */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <FileText className="size-4 text-emerald-300" />
              Сохранение и отчётность
            </CardTitle>
            <CardDescription>
              Прогон целиком, клонирование с изменением параметра, PDF-отчёт и дополнение к нему.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="Примечание аналитика…"
              className="w-full resize-y rounded-lg border border-slate-800 bg-ink-800/40 px-2.5 py-2 text-[11px] italic text-slate-300 outline-none focus:border-emerald-500/50"
            />
            <div className="flex flex-wrap gap-1.5">
              {["Сохранить прогон", "Клонировать и изменить", "Сравнить с исходным", "PDF по шаблону", "Дополнение к отчёту"].map((label) => (
                <PlanChip key={label} onClick={() => setNotice(`${label}: демо-действие, сервер пока не подключён.`)}>
                  {label}
                </PlanChip>
              ))}
            </div>
            {notice && <p className="text-[11px] text-emerald-300">{notice}</p>}
            <p className="text-[11px] text-slate-500">
              В отчёт входят резюме, постановка задачи, модель, сценарии, сравнение и рекомендация.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

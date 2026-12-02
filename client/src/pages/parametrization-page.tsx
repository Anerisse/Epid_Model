// ============================================================
// pages/parametrization-page.tsx — раздел «Параметризация».
// Ввод наблюдений I(t), выбор оцениваемых параметров (МНК,
// Нелдер–Мид на сервере), кнопка «Пример» — синтетические данные
// встроенного симулятора. Кривая модели и точки — на общем графике.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { FlaskConical, Loader2, Save, SlidersHorizontal } from "lucide-react";
import { api, type FitResponse } from "../lib/api";
import { useModel } from "../lib/model-context";
import { FitChart } from "../components/fit-chart";
import { SliderRow } from "../components/ui/slider-row";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
import { Hint } from "../components/ui/hint";
import { Label } from "../components/ui/label";
import { Select } from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";

const DEFAULT_POPULATION = 10000;
const FREE_DEFAULT = ["β", "γ"];

// Доступные методы оценки параметров. Базовый — МНК (Нелдер–Мид):
// он реализован на сервере. Остальные — план развития раздела,
// меню показывает расширяемость (по одному алгоритму на этап -> больше).
interface FitMethod {
  id: string;
  name: string;
  desc: string;
  base: boolean;
}
const FIT_METHODS: FitMethod[] = [
  {
    id: "least-squares",
    name: "МНК · Нелдер–Мид",
    desc: "Базовый: минимум суммы квадратов отклонений модели от данных.",
    base: true,
  },
  {
    id: "lbfgs",
    name: "Градиентный спуск (L-BFGS)",
    desc: "Та же функция потерь, оптимизация через градиент.",
    base: false,
  },
  {
    id: "mcmc",
    name: "Байесовская оценка (MCMC)",
    desc: "Апостериорное распределение параметров и доверительные интервалы.",
    base: false,
  },
  {
    id: "neural",
    name: "Нейросеть · инверсное моделирование",
    desc: "TensorFlow.js в браузере: обучается на синтетике симулятора.",
    base: false,
  },
];

function fmt(v: number | undefined | null): string {
  if (v === undefined || v === null || !isFinite(v)) return "—";
  return String(Number(v.toFixed(4)));
}

// Плашка параметра в блоке результата: название и значение рядом,
// значение подсвечено, если параметр оценён методом наименьших квадратов.
// hint — пользовательское название параметра (рус.);
// unit — единица измерения (1/день, чел.)
function ParamRow({
  name,
  value,
  accent,
  hint,
  unit,
}: {
  name: string;
  value: number;
  accent?: boolean;
  hint?: string;
  unit?: string;
}) {
  return (
    <span className="inline-flex items-baseline gap-2 rounded-lg border border-slate-700 px-2.5 py-1">
      <span className="text-sm font-semibold text-slate-200">{name}</span>
      {hint && <span className="text-[10px] text-slate-500">{hint}</span>}
      <span className="text-xs text-slate-500">=</span>
      <span className={cn("text-sm tabular-nums", accent ? "text-emerald-300" : "text-slate-300")}>
        {fmt(value)}
      </span>
      {unit && <span className="text-[10px] text-slate-500">{unit}</span>}
    </span>
  );
}

export function ParametrizationPage() {
  const { text, structure, presets, labels, setFitResult, currentId, updateModel, parameters, paramDraft, setParamDraft } = useModel();

  // Параметры модели без популяции — кандидаты на оценку
  const evaluable = useMemo(() => {
    if (!structure) return [];
    return structure.parameters.filter((p) => p !== "N" && p !== "n");
  }, [structure]);

  // Состояние ввода/результата берём из контекста, чтобы не терять при смене вкладок
  const { dataText, method, free, fixed, N, result, trueParams } = paramDraft;
  const setDataText = (v: string) => setParamDraft((p) => ({ ...p, dataText: v }));
  const setMethod = (v: string) => setParamDraft((p) => ({ ...p, method: v }));
  const setFree = (v: string[] | ((prev: string[]) => string[])) =>
    setParamDraft((p) => ({ ...p, free: typeof v === "function" ? v(p.free) : v }));
  const setFixed = (v: Record<string, number> | ((prev: Record<string, number>) => Record<string, number>)) =>
    setParamDraft((p) => ({ ...p, fixed: typeof v === "function" ? v(p.fixed) : v }));
  const setN = (v: number) => setParamDraft((p) => ({ ...p, N: v }));
  // Обновляем и черновик, и fitResult в контексте (для статуса модели в шапке)
  const setResult = (v: FitResponse | null) => {
    setParamDraft((p) => ({ ...p, result: v }));
    setFitResult(v);
  };
  const setTrueParams = (v: Record<string, number> | null) => setParamDraft((p) => ({ ...p, trueParams: v }));

  // Эфемерные состояния UI (ошибка/процесс) можно не сохранять между вкладками
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixNotice, setFixNotice] = useState<string | null>(null);
  const [fixBusy, setFixBusy] = useState(false);

  const currentParamMethod = FIT_METHODS.find((m) => m.id === method) ?? FIT_METHODS[0];

  // Инициализация ползунков/выбора параметров при смене модели:
  // подставляем зафиксированные параметры из БД (если есть), иначе пресеты.
  // Не перезаписываем черновик, если пользователь уже менял значения в этой сессии.
  useEffect(() => {
    if (!structure || !presets) return;
    const draftTouched = Object.keys(paramDraft.fixed).length > 0 || paramDraft.dataText.trim().length > 0 || paramDraft.result !== null;
    if (draftTouched) {
      // Только актуализируем список оцениваемых под текущую модель
      setFree((prev) => {
        const filtered = prev.filter((p) => evaluable.includes(p));
        return filtered.length ? filtered : (evaluable.length > 0 ? [evaluable[0]] : prev);
      });
      return;
    }
    const saved = parameters?.values ?? {};
    const pv: Record<string, number> = {};
    structure.parameters.forEach((p) => {
      if (p === "N" || p === "n") return;
      const sv = saved[p];
      pv[p] = typeof sv === "number" && Number.isFinite(sv) ? sv : (presets[p]?.value ?? 0.1);
    });
    const nSaved = saved["N"] ?? saved["n"];
    const nextN =
      typeof nSaved === "number" && Number.isFinite(nSaved)
        ? nSaved
        : (presets["N"]?.value ?? presets["n"]?.value ?? DEFAULT_POPULATION);
    const nextFree = evaluable.length > 0 ? [evaluable[0]] : [];
    setParamDraft((prev) => ({ ...prev, fixed: pv, N: nextN, free: nextFree }));
  }, [text, structure, presets, evaluable, currentId, parameters]);

  const toggleFree = (name: string) => {
    setFree((prev) => (prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]));
  };

  // Главный запуск МНК на сервере
  const runFit = async () => {
    if (!text.trim() || !structure) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.fit({ text, dataText, free, fixed, N });
      setResult(res.ok ? res : null);
      if (!res.ok) setError(res.error ?? "Оценка не выполнена");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  // Синтетические данные: симулятор сервера со «случайными» наблюдениями
  const handleExample = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.synthetic(text);
      if (res.ok) {
        setDataText(res.text);
        setTrueParams(res.params ?? null);
        // после генерации сразу считаем подгонку
        const fit = await api.fit({
          text,
          dataText: res.text,
          free,
          fixed,
          N: res.params?.N ?? N,
        });
        setResult(fit.ok ? fit : null);
        if (!fit.ok) setError(fit.error ?? "Оценка не выполнена");
      } else {
        setError(res.error ?? "Синтетические данные не созданы");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Фиксация подобранных параметров в БД текущей модели
  const fixParameters = async () => {
    if (!result?.params) return;
    if (currentId == null) {
      setFixNotice("Сначала сохраните модель, чтобы зафиксировать параметры.");
      return;
    }
    setFixBusy(true);
    setFixNotice(null);
    try {
      const err = await updateModel(currentId, {
        parameters: {
          values: result.params,
          meta: {
            rmse: result.rmse,
            r2: result.r2,
            target: result.target ?? "I",
            source: "parametrization",
            saved_at: new Date().toISOString(),
            free: result.free ?? free,
          },
        },
      });
      setFixNotice(err ? err : "Параметры зафиксированы и сохранены в модель.");
    } finally {
      setFixBusy(false);
    }
  };

  const canRun = Boolean(structure) && dataText.trim().length > 0;

  // Параметры результата делятся на оценённые МНК и заданные вручную.
  // Берём free из результата: после подгонки пользователь может менять
  // галочки, а показать нужно то, что реально оценивалось.
  const fittedNames = result?.free ?? free;
  const fittedEntries = result ? Object.entries(result.params).filter(([k]) => fittedNames.includes(k)) : [];
  const fixedEntries = result ? Object.entries(result.params).filter(([k]) => !fittedNames.includes(k)) : [];

  return (
    // Ниже xl блоки идут друг за другом (строки — по высоте контента),
    // выше — две колонки во всю высоту окна
    <div className="grid h-full min-h-0 auto-rows-min content-start grid-cols-1 gap-4 overflow-y-auto p-5 xl:auto-rows-auto xl:content-normal xl:grid-cols-[minmax(340px,420px)_1fr] xl:overflow-hidden">
      {/* Левая колонка — метод, данные, параметры */}
      <div className="min-h-0 space-y-4 xl:overflow-y-auto">
        {/* Метод оценивания: базовый МНК + план других методов */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              Метод оценивания
              <Hint text="Базовый метод — МНК (Нелдер–Мид). Список показывает методы, которые планируется добавить в раздел." />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="fit-method" className="shrink-0 text-xs font-semibold text-slate-300">
                Метод
              </Label>
              <Select
                id="fit-method"
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                aria-label="Метод оценки параметров"
              >
                {FIT_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.base ? "МНК · Нелдер–Мид (базовый)" : `${m.name} (план)`}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-[11px] leading-snug text-slate-500">
              {FIT_METHODS.find((m) => m.id === method)?.desc}
            </p>
            {method !== "least-squares" && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
                «{FIT_METHODS.find((m) => m.id === method)?.name ?? ""}» в плане разработки — оценка
                выполняется базовым методом МНК.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              Наблюдения I(t)
              <Hint text="По строкам «день число» (первые наблюдения задают I(0)). Разделители — пробел или запятая." />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea
              rows={10}
              placeholder={"0 100\n2 150\n4 260\n6 420\n8 610"}
              value={dataText}
              onChange={(e) => setDataText(e.target.value)}
            />
            <div className="flex gap-2">
              <Button className="flex-1 whitespace-nowrap" onClick={runFit} disabled={!canRun || busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <SlidersHorizontal className="size-4" />}
                Оценить параметры
              </Button>
              <Button className="flex-1 whitespace-nowrap" variant="amber" onClick={handleExample} disabled={!text.trim() || busy}>
                <FlaskConical className="size-4" /> Пример
              </Button>
            </div>
            {trueParams && (
              <p className="text-[11px] leading-relaxed text-slate-500">
                Истинные параметры примера: {Object.entries(trueParams).map(([k, v]) => `${k} = ${fmt(v)}`).join(" · ")}
              </p>
            )}
            {error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              Параметры
              <Hint text="Отметьте оцениваемые — МНК подберёт их по данным. Фиксированные задаются ползунками; население N всегда фиксировано." />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {structure && evaluable.length > 0 ? (
              <>
                <div className="space-y-2">
                  <Label>Оценивать</Label>
                  {evaluable.map((p) => (
                    <label
                      key={p}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-800/40 px-3 py-2 text-sm"
                    >
                      <Checkbox
                        checked={free.includes(p)}
                        onCheckedChange={() => toggleFree(p)}
                        aria-label={`Оценивать параметр ${p}`}
                      />
                      <span className="font-semibold text-slate-200">{p}</span>
                      {labels[p]?.ru && (
                        <span className="text-[11px] text-slate-500">{labels[p]!.ru}</span>
                      )}
                      <span className="ml-auto text-[11px] text-slate-500">
                        {free.includes(p) ? "подбирается" : "фиксирован"}
                      </span>
                    </label>
                  ))}
                </div>

                <div className="space-y-4">
                  <Label>Фиксированные значения</Label>
                  {evaluable
                    .filter((p) => !free.includes(p))
                    .map((p) => {
                      const preset = presets![p];
                      return (
                        <SliderRow
                          key={p}
                          label={p}
                          hint={labels[p]?.ru}
                          value={fixed[p] ?? preset.value}
                          min={preset.min}
                          max={preset.max}
                          step={preset.step}
                          format={fmt}
                          unit={preset.unit}
                          onChange={(v) => setFixed((prev) => ({ ...prev, [p]: v }))}
                        />
                      );
                    })}
                  <SliderRow
                    label="N (население)"
                    value={N}
                    min={1000}
                    max={100000}
                    step={500}
                    format={(v) => fmt(v)}
                    unit="чел."
                    onChange={setN}
                  />
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Разберите модель на вкладке «Модель» — здесь появятся параметры.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Правая колонка — результат */}
      <div className="min-h-0 space-y-4 xl:overflow-y-auto">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              Результат подгонки
              <Hint text="Зелёные точки — наблюдения, красная кривая — модель с подобранными параметрами." />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {result ? (
              <>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                  <div className="rounded-lg border border-slate-800 bg-slate-800/40 p-2 text-center">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">RMSE</p>
                    <p className="text-sm text-slate-100">{fmt(result.rmse)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-800/40 p-2 text-center">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">R²</p>
                    <p className="text-sm text-emerald-300">{fmt(result.r2)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-800/40 p-2 text-center">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Итерации</p>
                    <p className="text-sm text-slate-100">{result.iterations}</p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Метод оценивания:{" "}
                  {FIT_METHODS.find((m) => m.id === method)?.name ?? "МНК · Нелдер–Мид"}
                </p>
                <FitChart time={result.time} model={result.model} points={result.points} />

                {/* Подобранные параметры — отдельным блоком под графиком:
                сначала оценённые МНК, затем заданные вручную */}
                <div className="rounded-lg border border-slate-800 bg-slate-800/40 p-3">
                  <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Подобранные параметры
                  </p>
                  <div className="space-y-3">
                    {fittedEntries.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-medium text-emerald-300">
                          Оценено методом наименьших квадратов
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {fittedEntries.map(([k, v]) => (
                            <ParamRow
                              key={k}
                              name={k}
                              value={v}
                              accent
                              hint={labels[k]?.ru}
                              unit={presets?.[k]?.unit}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {fixedEntries.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-medium text-slate-400 [.light_&]:text-slate-600">
                          Задано вручную (фиксированные)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {fixedEntries.map(([k, v]) => (
                            <ParamRow
                              key={k}
                              name={k}
                              value={v}
                              hint={labels[k]?.ru}
                              unit={presets?.[k]?.unit}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3 [.light_&]:border-slate-200">
                    <Button size="sm" variant="secondary" onClick={fixParameters} disabled={fixBusy || !result} title={currentId == null ? "Сначала сохраните модель" : "Сохранить подобранные параметры в модель"}>
                      {fixBusy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                      Зафиксировать параметры
                    </Button>
                    {currentId == null && <span className="text-[11px] text-amber-400 [.light_&]:text-amber-700">Сначала сохраните модель.</span>}
                    {fixNotice && <span className="text-[11px] text-slate-300 [.light_&]:text-slate-700">{fixNotice}</span>}
                  </div>
                </div>
              </>
            ) : (
              <div className="grid h-[340px] place-items-center rounded-lg border border-dashed border-slate-800 text-sm text-slate-500">
                Введите наблюдения и нажмите «Оценить параметры»
              </div>
            )}
          </CardContent>
        </Card>

        {!structure && (
          <div className="grid h-56 place-items-center rounded-xl border border-dashed border-slate-800 griddots">
            <div className="text-center">
              <p className="text-sm font-semibold text-slate-400">Раздел «Параметризация»</p>
              <p className="mt-1 text-xs text-slate-500">
                Сначала задайте модель — методом наименьших квадратов (Нелдер–Мид) восстановим β, γ по
                данным.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
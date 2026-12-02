// ============================================================
// pages/verification-page.tsx — раздел «Верификация».
//
// Проверяет, насколько модель адекватна наблюдениям и устойчивы
// оценки параметров. Все вычисления выполняются на сервере
// (POST /api/verify): структурные инварианты, согласие train/test,
// анализ остатков, кросс-проверка по времени и итоговый вердикт
// с обоснованием для исследователя.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ChartLine,
  ClipboardCheck,
  Database,
  Layers,
  ListChecks,
  Loader2,
  Play,
  Repeat,
  Scale,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { api, type VerifyResponse } from "../lib/api";
import { useModel } from "../lib/model-context";
import { VerifyChart } from "../components/verify-chart";
import { ResidualsChart } from "../components/residuals-chart";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { Hint } from "../components/ui/hint";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Select } from "../components/ui/select";
import { SliderRow } from "../components/ui/slider-row";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";

const DEFAULT_POPULATION = 10000;

function fmt(v: number | null | undefined, digits = 3): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toFixed(1);
  if (abs >= 100) return v.toFixed(2);
  if (abs >= 1) return v.toFixed(digits);
  if (abs === 0) return "0";
  return v.toPrecision(3);
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v.toFixed(1)}%`;
}

function statusTone(status: "pass" | "fail" | "warn" | "good" | "bad"): string {
  if (status === "pass" || status === "good") return "border-emerald-800/60 bg-emerald-950/30 text-emerald-200 [.light_&]:border-emerald-200 [.light_&]:bg-emerald-50 [.light_&]:text-emerald-800";
  if (status === "fail" || status === "bad") return "border-rose-800/60 bg-rose-950/30 text-rose-200 [.light_&]:border-rose-200 [.light_&]:bg-rose-50 [.light_&]:text-rose-800";
  return "border-amber-800/60 bg-amber-950/30 text-amber-200 [.light_&]:border-amber-200 [.light_&]:bg-amber-50 [.light_&]:text-amber-800";
}

function verdictTone(status: "adequate" | "caution" | "poor"): string {
  if (status === "adequate") return "border-emerald-700/60 bg-emerald-950/40 text-emerald-100 [.light_&]:border-emerald-300 [.light_&]:bg-emerald-50 [.light_&]:text-emerald-900";
  if (status === "poor") return "border-rose-700/60 bg-rose-950/40 text-rose-100 [.light_&]:border-rose-300 [.light_&]:bg-rose-50 [.light_&]:text-rose-900";
  return "border-amber-700/60 bg-amber-950/40 text-amber-100 [.light_&]:border-amber-300 [.light_&]:bg-amber-50 [.light_&]:text-amber-900";
}

export function VerificationPage() {
  const { text, structure, presets, fitResult, parameters, verifyDraft, setVerifyDraft } = useModel();

  const compartmentNames = useMemo(
    () => structure?.compartments.map((c) => c.name) ?? [],
    [structure],
  );
  const paramNames = useMemo(() => structure?.parameters ?? [], [structure]);

  // Настройки, данные и результат верификации храним в контексте,
  // чтобы расчёт не пропадал при переключении вкладок.
  const { target, dataText, holdoutPct, cvFolds, horizon, result } = verifyDraft;
  const setTarget = (v: string | ((prev: string) => string)) =>
    setVerifyDraft((p) => ({ ...p, target: typeof v === "function" ? v(p.target) : v }));
  const setDataText = (v: string) => setVerifyDraft((p) => ({ ...p, dataText: v }));
  const setHoldoutPct = (v: number) => setVerifyDraft((p) => ({ ...p, holdoutPct: v }));
  const setCvFolds = (v: number) => setVerifyDraft((p) => ({ ...p, cvFolds: v }));
  const setHorizon = (v: number) => setVerifyDraft((p) => ({ ...p, horizon: v }));
  const setResult = (v: VerifyResponse | null) => setVerifyDraft((p) => ({ ...p, result: v }));

  // Эфемерные состояния процесса/ошибки не обязаны переживать смену вкладок
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [synLoading, setSynLoading] = useState(false);

  // Подставляем данные из последней параметризации, если черновик ещё пустой
  useEffect(() => {
    if (!fitResult?.points?.length) return;
    setVerifyDraft((p) => {
      if (p.dataText.trim() || p.result) return p;
      const maxT = Math.max(...fitResult.points!.map((pt) => pt.t));
      return {
        ...p,
        dataText: fitResult.points!.map((pt) => `${pt.t} ${pt.value}`).join("\n"),
        horizon: Number.isFinite(maxT) ? Math.max(30, Math.ceil(maxT * 1.3)) : p.horizon,
      };
    });
  }, [fitResult, setVerifyDraft]);

  // Цель по умолчанию — I, иначе первый компартмент
  useEffect(() => {
    if (!compartmentNames.length) return;
    setTarget((prev) => (compartmentNames.includes(prev) ? prev : compartmentNames.includes("I") ? "I" : compartmentNames[0]));
  }, [compartmentNames]);

  // Параметры для проверки. Приоритет источников: свежая подгонка (МНК)
  // → зафиксированные в модели значения → пресеты. Так после перезагрузки
  // страницы используются сохранённые параметры, а не «заводские».
  const verifyParams = useMemo(() => {
    const params: Record<string, number> = {};
    const presetMap = presets ?? {};
    const fitMap = fitResult?.params ?? {};
    const savedMap = parameters?.values ?? {};
    for (const p of paramNames) {
      const candidates = [fitMap[p], savedMap[p], presetMap[p]?.value];
      const value = candidates.find((v) => typeof v === "number" && Number.isFinite(v));
      params[p] = typeof value === "number" ? value : /^[Nn]$/.test(p) ? DEFAULT_POPULATION : 0.1;
    }
    return params;
  }, [paramNames, presets, fitResult, parameters]);

  // N: из параметров модели, подгонки или зафиксированных значений
  const N = useMemo(() => {
    const nParam = paramNames.find((p) => /^[Nn]$/.test(p));
    if (nParam && Number.isFinite(verifyParams[nParam])) return verifyParams[nParam];
    const fallback =
      fitResult?.params?.["N"] ??
      fitResult?.params?.["n"] ??
      parameters?.values?.["N"] ??
      parameters?.values?.["n"];
    return typeof fallback === "number" && Number.isFinite(fallback) ? fallback : DEFAULT_POPULATION;
  }, [paramNames, verifyParams, fitResult, parameters]);

  // Откуда взяты параметры — для подписи и предупреждения
  const paramSource = fitResult
    ? "Подобраны (МНК)"
    : parameters?.values
      ? "Зафиксированы в модели"
      : "Пресеты по умолчанию";
  const hasParamSource = Boolean(fitResult || parameters?.values);

  const canRun = Boolean(structure && structure.compartments.length > 0 && dataText.trim().length > 0 && !running);

  async function generateSynthetic() {
    if (!structure) return;
    setSynLoading(true);
    setError(null);
    try {
      const res = await api.synthetic(text);
      if (!res.ok || !res.text) {
        setError(res.error || "Не удалось сгенерировать пример");
        return;
      }
      setDataText(res.text);
      // оценим горизонт по данным
      const lines = res.text.trim().split(/\n+/);
      const last = lines[lines.length - 1]?.trim().split(/[\s,;]+/)[0];
      const maxT = Number(last);
      if (Number.isFinite(maxT)) setHorizon(Math.max(30, Math.ceil(maxT * 1.3)));
      setResult(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSynLoading(false);
    }
  }

  async function runVerification() {
    if (!structure) return;
    setRunning(true);
    setError(null);
    try {
      // Переоцениваем только те параметры, которые действительно
      // подбирались (free из результата МНК). Список переживает
      // перезагрузку: он сохраняется в meta зафиксированных параметров.
      const fitted = fitResult?.free ?? parameters?.meta?.free ?? [];
      const free = fitted.filter((k) => !/^[Nn]$/.test(k) && paramNames.includes(k));
      // Все остальные параметры фиксируем на текущих значениях —
      // иначе при кросс-проверке они окажутся неопределёнными.
      const fixed: Record<string, number> = {};
      for (const p of paramNames) {
        if (!free.includes(p)) fixed[p] = verifyParams[p];
      }

      const res = await api.verify({
        text,
        dataText,
        N,
        target,
        params: verifyParams,
        free,
        fixed,
        holdoutRatio: holdoutPct / 100,
        cvFolds,
        horizon,
      });
      if (!res.ok) {
        setError(res.error || "Ошибка верификации");
        setResult(null);
        return;
      }
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResult(null);
    } finally {
      setRunning(false);
    }
  }

  const dataPointCount = useMemo(() => {
    return dataText.split(/\n+/).map((l) => l.trim()).filter(Boolean).length;
  }, [dataText]);

  const metrics = result?.metrics;
  const verdict = result?.verdict;

  return (
    <div className="grid h-full min-h-0 auto-rows-min content-start grid-cols-1 gap-4 overflow-y-auto p-5 xl:auto-rows-auto xl:content-normal xl:grid-cols-[minmax(340px,420px)_1fr] xl:overflow-hidden">
      {/* Левая колонка — исходные данные и настройки проверки */}
      <div className="min-h-0 space-y-4 xl:overflow-y-auto xl:pr-1">
        {/* 1. Данные для верификации */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Database className="size-4 text-slate-400" />
              Данные верификации
              <Hint text="Наблюдения целевого компартмента по времени: строки «день значение». Разбиение по времени сохраняет причинность (обучение раньше проверки) и корректно для эпидемических рядов: последние точки откладываются в контрольную часть (holdout), чтобы оценить обобщающую способность, а не только подгонку." />
            </CardTitle>
            <CardDescription>
              Наблюдения и стратегия разбиения: обучение на ранних точках, проверка на поздних.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs text-slate-300 [.light_&]:text-slate-400">Целевой компартмент</Label>
              <Select value={target} onChange={(e) => setTarget(e.target.value)} className="h-8 w-28 text-xs">
                {compartmentNames.map((n) => (
                  <option key={n} value={n}>{n}(t)</option>
                ))}
              </Select>
              <Button variant="outline" size="sm" onClick={generateSynthetic} disabled={synLoading || !structure} className="ml-auto h-8 text-xs">
                {synLoading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                Пример
              </Button>
            </div>
            <Textarea
              value={dataText}
              onChange={(e) => setDataText(e.target.value)}
              placeholder={"1 3\n5 12\n10 45\n15 30\n..."}
              className="min-h-[140px] text-xs"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-400 [.light_&]:text-slate-500">
              <span>Точек: {dataPointCount}</span>
              <span>Формат: «день значение» (пробел/запятая/таб)</span>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-800/70 p-3 [.light_&]:border-slate-200">
              <SliderRow
                label="Контрольная часть (holdout)"
                hint="Доля последних по времени наблюдений, не участвующих в подгонке при оценке обобщающей способности"
                value={holdoutPct}
                min={10}
                max={40}
                step={5}
                unit="%"
                onChange={setHoldoutPct}
              />
              <SliderRow
                label="Блоки кросс-проверки"
                hint="Число нарастающих временных окон (expanding window CV): на каждом шаге переоценка на префиксе и проверка на следующем отрезке"
                value={cvFolds}
                min={2}
                max={8}
                step={1}
                unit="шт."
                onChange={setCvFolds}
              />
              <SliderRow
                label="Горизонт прогноза"
                hint="До какого дня строить кривую модели для визуальной сверки и структурных проверок"
                value={horizon}
                min={30}
                max={365}
                step={5}
                unit="дн."
                onChange={setHorizon}
              />
            </div>

            <Button onClick={runVerification} disabled={!canRun} className="w-full">
              {running ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Play className="mr-2 size-4" />}
              {running ? "Проверка…" : "Проверить модель"}
            </Button>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-800/60 bg-rose-950/30 p-2.5 text-xs text-rose-200 [.light_&]:border-rose-200 [.light_&]:bg-rose-50 [.light_&]:text-rose-800">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 2. Проверяемая модель и параметры */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Layers className="size-4 text-slate-400" />
              Проверяемая модель
              <Hint text="Верификация выполняется для текущей структуры ОДУ с набором параметров. Приоритет: подобранные значения МНК → зафиксированные в модели → пресеты по умолчанию. При кросс-проверке переоцениваются только те параметры, которые действительно подбирались; остальные фиксируются на текущих значениях." />
            </CardTitle>
            <CardDescription>
              Текущая структура, используемые параметры и источник оценок.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Компартменты</div>
                <div className="mt-1 font-medium text-slate-200 [.light_&]:text-slate-200">{compartmentNames.join(", ") || "—"}</div>
              </div>
              <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Источник параметров</div>
                <div className="mt-1 font-medium text-slate-200 [.light_&]:text-slate-200">
                  {paramSource}
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
              <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Параметры, используемые в проверке</div>
              <div className="flex flex-wrap gap-1.5">
                {paramNames.map((p) => (
                  <span key={p} className="rounded-md border border-slate-700/70 bg-ink-800/60 px-2 py-0.5 text-[11px] text-slate-200 [.light_&]:border-slate-200 [.light_&]:bg-slate-50 [.light_&]:text-slate-200">
                    {p} = {fmt(verifyParams[p], 4)}
                  </span>
                ))}
                {!paramNames.length && <span className="text-slate-400 [.light_&]:text-slate-500">—</span>}
              </div>
              {!hasParamSource && (
                <p className="mt-2 text-[11px] text-amber-300/90 [.light_&]:text-amber-700">
                  Параметры не подобраны по данным — для содержательной верификации выполните «Параметризацию».
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* 3. Обоснование шагов */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <ListChecks className="size-4 text-slate-400" />
              Что проверяется и зачем
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-slate-300 [.light_&]:text-slate-400">
            <p><b className="text-slate-300 [.light_&]:text-slate-400">Структурные инварианты.</b> Неотрицательность компартментов, баланс численности и корректность параметров — необходимые условия физической/биологической осмысленности траектории.</p>
            <p><b className="text-slate-300 [.light_&]:text-slate-400">Согласие train/test.</b> Сравнение метрик на обучающей и отложенной по времени частях выявляет переобучение и ограниченную обобщающую способность.</p>
            <p><b className="text-slate-300 [.light_&]:text-slate-400">Остатки.</b> Смещение, тренд и автокорреляция остатков указывают на систематическую ошибку спецификации, а не на случайный шум.</p>
            <p><b className="text-slate-300 [.light_&]:text-slate-400">Кросс-проверка по времени.</b> Нарастающие окна с переоценкой параметров оценивают устойчивость (идентифицируемость) оценок без нарушения причинности.</p>
            <p><b className="text-slate-300 [.light_&]:text-slate-400">AIC/BIC.</b> Сравнение с наивным базисом (среднее) показывает, даёт ли модель выигрыш в объяснении данных относительно своей сложности.</p>
          </CardContent>
        </Card>
      </div>

      {/* Правая колонка — результаты верификации */}
      <div className="min-h-0 space-y-4 xl:overflow-y-auto xl:pr-1">
        {!result && (
          <Card className="grid min-h-[320px] place-items-center">
            <CardContent className="py-10 text-center text-sm text-slate-400 [.light_&]:text-slate-500">
              Задайте наблюдения и нажмите «Проверить модель», чтобы получить отчёт верификации.
            </CardContent>
          </Card>
        )}

        {result && verdict && metrics && (
          <>
            {/* Итоговый вердикт */}
            <Card className={cn("border", verdictTone(verdict.status))}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <ClipboardCheck className="size-4" />
                  Итоговый вердикт: {verdict.title}
                </CardTitle>
                <CardDescription className="text-inherit/80 opacity-90 [.light_&]:text-inherit">
                  {verdict.summary}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5">
                  {verdict.items.map((it, i) => (
                    <div key={i} className={cn("flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs", statusTone(it.status))}>
                      <span className="mt-0.5 text-[10px] uppercase">{it.status === "good" ? "OK" : it.status === "bad" ? "Плохо" : "Внимание"}</span>
                      <div>
                        <span className="font-medium">{it.criterion}: </span>
                        <span className="opacity-90">{it.text}</span>
                      </div>
                    </div>
                  ))}
                </div>
                {verdict.recommendations.length > 0 && (
                  <div className="rounded-lg border border-slate-700/60 bg-ink-900/40 p-2.5 text-xs [.light_&]:border-slate-200 [.light_&]:bg-slate-900/50">
                    <div className="mb-1 font-medium text-slate-200 [.light_&]:text-slate-200">Рекомендации</div>
                    <ul className="list-disc space-y-1 pl-4 text-slate-300 [.light_&]:text-slate-400">
                      {verdict.recommendations.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Сверка модели с наблюдениями */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <ChartLine className="size-4 text-slate-400" />
                  Сверка модели с наблюдениями
                  <Hint text="Кривая модели сравнивается с наблюдениями на общем временном масштабе. Вертикальная граница отделяет обучающую часть (ранние точки) от контрольной (поздние, holdout): качество на контрольной части характеризует способность модели предсказывать вне подгонки." />
                </CardTitle>
                <CardDescription>
                  Кривая модели, обучающие и контрольные точки, граница разбиения{result.boundaryT != null ? ` при t = ${result.boundaryT} дн.` : " (разбиение недоступно)"}.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {result.time && result.model && result.points && (
                  <VerifyChart time={result.time} model={result.model} points={result.points} boundaryT={result.boundaryT ?? null} />
                )}
              </CardContent>
            </Card>

            {/* Метрики согласия */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <Scale className="size-4 text-slate-400" />
                  Метрики согласия
                  <Hint text="RMSE/MAE измеряют абсолютную ошибку, R² — долю объяснённой вариации (1 — идеально), MAPE — относительную ошибку в %, r — линейную корреляцию. Сравнение «обучающая/контрольная» показывает обобщающую способность: близкие значения — устойчивое качество, сильный разрыв — риск переобучения или смены режима." />
                </CardTitle>
                <CardDescription>
                  Качество подгонки на всех точках и отдельно на обучающей/контрольной частях.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-left text-slate-400 [.light_&]:border-slate-600 [.light_&]:border-slate-200">
                        <th className="py-1.5 pr-2 font-medium">Метрика</th>
                        <th className="py-1.5 pr-2 font-medium">Все (n={metrics.all.n})</th>
                        <th className="py-1.5 pr-2 font-medium">Обуч. (n={metrics.train.n})</th>
                        <th className="py-1.5 pr-2 font-medium">Контр. (n={metrics.test.n})</th>
                        <th className="py-1.5 font-medium">Смысл</th>
                      </tr>
                    </thead>
                    <tbody className="text-slate-200 [.light_&]:text-slate-200">
                      <tr className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                        <td className="py-1.5 pr-2 ">RMSE</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.all.rmse)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.train.rmse)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.test.rmse)}</td>
                        <td className="py-1.5 text-slate-400 [.light_&]:text-slate-500">ср. квадр. ошибка (в ед. компартмента)</td>
                      </tr>
                      <tr className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                        <td className="py-1.5 pr-2 ">MAE</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.all.mae)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.train.mae)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.test.mae)}</td>
                        <td className="py-1.5 text-slate-400 [.light_&]:text-slate-500">ср. абсолютная ошибка</td>
                      </tr>
                      <tr className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                        <td className="py-1.5 pr-2 ">R²</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.all.r2)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.train.r2)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.test.r2)}</td>
                        <td className="py-1.5 text-slate-400 [.light_&]:text-slate-500">доля объяснённой вариации</td>
                      </tr>
                      <tr className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                        <td className="py-1.5 pr-2 ">MAPE</td>
                        <td className="py-1.5 pr-2">{fmtPct(metrics.all.mape)}</td>
                        <td className="py-1.5 pr-2">{fmtPct(metrics.train.mape)}</td>
                        <td className="py-1.5 pr-2">{fmtPct(metrics.test.mape)}</td>
                        <td className="py-1.5 text-slate-400 [.light_&]:text-slate-500">ср. относительная ошибка</td>
                      </tr>
                      <tr>
                        <td className="py-1.5 pr-2 ">r</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.all.correlation)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.train.correlation)}</td>
                        <td className="py-1.5 pr-2">{fmt(metrics.test.correlation)}</td>
                        <td className="py-1.5 text-slate-400 [.light_&]:text-slate-500">корреляция наблюдений и модели</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {result.baseline && (
                  <div className="rounded-lg border border-slate-800/70 p-2.5 text-xs text-slate-300 [.light_&]:border-slate-200 [.light_&]:text-slate-400">
                    <div className="font-medium text-slate-300 [.light_&]:text-slate-400">Сравнение с наивной базовой моделью (среднее наблюдений)</div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      <span>RMSE базиса: <span className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.baseline.rmse)}</span></span>
                      <span>AIC модели/базиса: <span className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.baseline.aicModel, 1)} / {fmt(result.baseline.aicBaseline, 1)}</span></span>
                      <span>BIC модели/базиса: <span className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.baseline.bicModel, 1)} / {fmt(result.baseline.bicBaseline, 1)}</span></span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400 [.light_&]:text-slate-500">AIC/BIC штрафуют сложность: модель оправдана, если её критерий заметно ниже базового (обычно Δ &gt; 2).</p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Структурные проверки */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <ListChecks className="size-4 text-slate-400" />
                  Структурные проверки
                  <Hint text="Проверяются инварианты рассчитанной траектории: неотрицательность компартментов (физическая осмысленность), сохранение общей численности (замкнутая популяция), корректность параметров и монотонность R(t) там, где это ожидаемо. Нарушения указывают на ошибки спецификации, данных или численной неустойчивости." />
                </CardTitle>
                <CardDescription>
                  Инварианты траектории на всём горизонте моделирования.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {result.structural?.map((c) => (
                  <div key={c.id} className={cn("rounded-lg border px-3 py-2 text-xs", statusTone(c.status))}>
                    <div className="flex items-center gap-2 font-medium">
                      <span className="text-[10px] uppercase">{c.status === "pass" ? "OK" : c.status === "fail" ? "Нарушено" : "Замечание"}</span>
                      <span>{c.title}</span>
                    </div>
                    <p className="mt-0.5 opacity-90">{c.detail}</p>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Остатки модели */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <Activity className="size-4 text-slate-400" />
                  Остатки модели
                  <Hint text="Остаток e_i = наблюдение − модель. При адекватной модели остатки случайно колеблются около нуля без тренда. Систематическое смещение, тренд во времени или высокая автокорреляция (лаг 1) указывают на пропущенную динамику/неверную структуру или смещение оценок." />
                </CardTitle>
                <CardDescription>
                  Отклонения «наблюдение − модель»: проверка на случайность и отсутствие систематической ошибки.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {result.residuals && result.points && (
                  <ResidualsChart points={result.points.map((p) => ({ t: p.t, value: p.residual, split: p.split }))} />
                )}
                {result.residuals?.stats && (
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                    <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Среднее</div>
                      <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.residuals.stats.mean)}</div>
                      <div className="text-[10px] text-slate-400 [.light_&]:text-slate-500">смещение (≈ 0)</div>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Ст. откл.</div>
                      <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.residuals.stats.std)}</div>
                      <div className="text-[10px] text-slate-400 [.light_&]:text-slate-500">разброс</div>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Тренд</div>
                      <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.residuals.stats.trend)}</div>
                      <div className="text-[10px] text-slate-400 [.light_&]:text-slate-500">наклон (≈ 0)</div>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Автокорр. lag1</div>
                      <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.residuals.stats.autocorr1)}</div>
                      <div className="text-[10px] text-slate-400 [.light_&]:text-slate-500">|r| мал</div>
                    </div>
                    <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">N остатков</div>
                      <div className="text-slate-200 [.light_&]:text-slate-200">{result.residuals.stats.n}</div>
                      <div className="text-[10px] text-slate-400 [.light_&]:text-slate-500">точек</div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Кросс-валидация */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <Repeat className="size-4 text-slate-400" />
                  Кросс-проверка по времени
                  <Hint text="Expanding-window (нарастающие окна): на каждом фолде модель обучается на префиксе ряда и проверяется на следующем отрезке. Порядок по времени сохраняет причинность и корректность начального условия. Переоценка параметров на окнах показывает их устойчивость (идентифицируемость); большой разброс оценок — признак слабой обусловленности задачи." />
                </CardTitle>
                <CardDescription>
                  Устойчивость качества и оценок параметров на последовательных временных окнах.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {result.cv ? (
                  <>
                    <p className="text-xs text-slate-300 [.light_&]:text-slate-400">{result.cv.note}</p>
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                      <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Средний RMSE (контроль)</div>
                        <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.cv.meanTestRmse)}</div>
                      </div>
                      <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Разброс RMSE</div>
                        <div className="text-slate-200 [.light_&]:text-slate-200">{fmt(result.cv.stdTestRmse)}</div>
                      </div>
                      <div className="rounded-lg border border-slate-800/70 p-2 [.light_&]:border-slate-200">
                        <div className="text-[10px] uppercase tracking-wider text-slate-400 [.light_&]:text-slate-500">Фолдов</div>
                        <div className="text-slate-200 [.light_&]:text-slate-200">{result.cv.folds.length}</div>
                      </div>
                    </div>

                    {result.cv.folds.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-slate-800 text-left text-slate-400 [.light_&]:border-slate-600 [.light_&]:border-slate-200">
                              <th className="py-1.5 pr-2">#</th>
                              <th className="py-1.5 pr-2">Обучение</th>
                              <th className="py-1.5 pr-2">Контроль</th>
                              <th className="py-1.5 pr-2">RMSE теста</th>
                              <th className="py-1.5">Переоценка</th>
                            </tr>
                          </thead>
                          <tbody className="text-slate-200 [.light_&]:text-slate-200">
                            {result.cv.folds.map((f) => (
                              <tr key={f.fold} className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                                <td className="py-1.5 pr-2">{f.fold}</td>
                                <td className="py-1.5 pr-2">n={f.trainSize}, до t={f.trainTo}</td>
                                <td className="py-1.5 pr-2">n={f.testSize}, до t={f.testTo}</td>
                                <td className="py-1.5 pr-2 ">{f.error ? "ошибка" : fmt(f.testRmse)}</td>
                                <td className="py-1.5">{f.refit ? "да" : "нет"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {Object.keys(result.cv.paramStats).length > 0 && (
                      <div>
                        <div className="mb-1 text-xs font-medium text-slate-200 [.light_&]:text-slate-200">Устойчивость оценок параметров между окнами</div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-slate-800 text-left text-slate-400 [.light_&]:border-slate-600 [.light_&]:border-slate-200">
                                <th className="py-1.5 pr-2">Параметр</th>
                                <th className="py-1.5 pr-2">Среднее</th>
                                <th className="py-1.5 pr-2">Ст. откл.</th>
                                <th className="py-1.5 pr-2">CV (σ/|μ|)</th>
                                <th className="py-1.5">Диапазон</th>
                              </tr>
                            </thead>
                            <tbody className="text-slate-200 [.light_&]:text-slate-200">
                              {Object.entries(result.cv.paramStats).map(([p, s]) => (
                                <tr key={p} className="border-b border-slate-800/50 [.light_&]:border-slate-100">
                                  <td className="py-1.5 pr-2 ">{p}</td>
                                  <td className="py-1.5 pr-2 ">{fmt(s.mean, 4)}</td>
                                  <td className="py-1.5 pr-2 ">{fmt(s.std, 4)}</td>
                                  <td className={cn("py-1.5 pr-2 ", s.cv > 0.3 ? "text-amber-400 [.light_&]:text-amber-700" : "text-emerald-400 [.light_&]:text-emerald-700")}>{fmt(s.cv, 3)}</td>
                                  <td className="py-1.5 ">{fmt(s.min, 4)} … {fmt(s.max, 4)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 [.light_&]:text-slate-500">Коэф. вариации CV &gt; 0.3 обычно указывает на слабую идентифицируемость параметра по имеющимся данным.</p>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-400 [.light_&]:text-slate-500">Кросс-проверка недоступна.</p>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

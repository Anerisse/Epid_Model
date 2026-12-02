// ============================================================
// core/verify.ts — верификация модели: проверка адекватности
// подобранных параметров данным и устойчивости оценок.
//
// Все тяжёлые вычисления выполняются на сервере (POST /api/verify).
// Для исследователя каждый шаг сопровождается явными критериями:
// структурные инварианты, метрики согласия на обучающей/контрольной
// частях, анализ остатков, кросс-проверка по времени и итоговый
// вердикт с обоснованием и рекомендациями.
// ============================================================

import { type ModelStructure, evaluateExpression } from "./parser";
import {
  fitInitialCondition,
  fitParameters,
  simulateAtDays,
  type FitDatum,
} from "./fit";
import { makeDerivative, rk4Integrate, SIM_DT } from "./simulate";

// Малое число для устойчивых сравнений с нулём
const EPS = 1e-9;

// --- Общие типы ------------------------------------------------

export interface VerifyPoint extends FitDatum {
  /** Принадлежность точки: обучающая или контрольная (holdout) часть */
  split: "train" | "test";
  model: number;
  residual: number;
}

export interface MetricSet {
  rmse: number | null;
  mae: number | null;
  r2: number | null;
  mape: number | null;
  correlation: number | null;
  n: number;
}

export interface StructuralCheck {
  id: string;
  title: string;
  status: "pass" | "fail" | "warn";
  detail: string;
}

export interface ResidualStats {
  mean: number | null;
  std: number | null;
  variance: number | null;
  trend: number | null;
  autocorr1: number | null;
  n: number;
}

export interface CvFold {
  fold: number;
  trainSize: number;
  testSize: number;
  trainTo: number;
  testTo: number;
  testRmse: number | null;
  params: Record<string, number> | null;
  refit: boolean;
  error?: string;
}

export interface CvResult {
  folds: CvFold[];
  meanTestRmse: number | null;
  stdTestRmse: number | null;
  paramStats: Record<string, { mean: number; std: number; cv: number; min: number; max: number }>;
  method: string;
  note: string;
}

export interface VerdictItem {
  criterion: string;
  status: "good" | "warn" | "bad";
  text: string;
}

export interface VerifyReport {
  ok: true;
  target: string;
  horizon: number;
  boundaryT: number | null;
  time: number[];
  model: number[];
  points: VerifyPoint[];
  structural: StructuralCheck[];
  metrics: { all: MetricSet; train: MetricSet; test: MetricSet };
  residuals: { points: { t: number; value: number }[]; stats: ResidualStats };
  cv: CvResult | null;
  baseline: {
    rmse: number;
    aicModel: number | null;
    bicModel: number | null;
    aicBaseline: number | null;
    bicBaseline: number | null;
    k: number;
  };
  verdict: { status: "adequate" | "caution" | "poor"; title: string; summary: string; items: VerdictItem[]; recommendations: string[] };
}

export type VerifyResult = VerifyReport | { ok: false; error: string };

// --- Вспомогательные вычисления --------------------------------

// Безопасное среднее значение массива
function mean(arr: number[]): number {
  if (!arr.length) return NaN;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

// Сумма квадратов отклонений
function sseOf(observed: number[], predicted: number[]): number {
  let s = 0;
  for (let i = 0; i < observed.length; i++) {
    const d = observed[i] - predicted[i];
    s += d * d;
  }
  return s;
}

// Метрики согласия наблюдений и модели: RMSE, MAE, R², MAPE, r.
// Считаются по переданному подмножеству точек; при недостатке данных
// часть метрик возвращается как null с понятной семантикой.
export function computeMetrics(observed: number[], predicted: number[]): MetricSet {
  const n = observed.length;
  if (n === 0) {
    return { rmse: null, mae: null, r2: null, mape: null, correlation: null, n: 0 };
  }
  const sse = sseOf(observed, predicted);
  const rmse = Math.sqrt(sse / n);
  let sae = 0;
  let apeSum = 0;
  let apeCount = 0;
  for (let i = 0; i < n; i++) {
    sae += Math.abs(observed[i] - predicted[i]);
    if (Math.abs(observed[i]) > EPS) {
      apeSum += Math.abs((observed[i] - predicted[i]) / observed[i]);
      apeCount++;
    }
  }
  const mae = sae / n;
  const mape = apeCount > 0 ? (apeSum / apeCount) * 100 : null;

  const yMean = mean(observed);
  let tss = 0;
  for (let i = 0; i < n; i++) tss += (observed[i] - yMean) ** 2;
  const r2 = tss > EPS ? 1 - sse / tss : sse < EPS ? 1 : 0;

  let correlation: number | null = null;
  if (n >= 2) {
    const pMean = mean(predicted);
    let num = 0;
    let dy = 0;
    let dp = 0;
    for (let i = 0; i < n; i++) {
      const a = observed[i] - yMean;
      const b = predicted[i] - pMean;
      num += a * b;
      dy += a * a;
      dp += b * b;
    }
    if (dy > EPS && dp > EPS) correlation = num / Math.sqrt(dy * dp);
    else if (dy <= EPS && dp <= EPS) correlation = 1;
  }

  return { rmse, mae, r2, mape, correlation, n };
}

// Статистика остатков e_i = observed_i - predicted_i:
// среднее (смещение), разброс, линейный тренд и автокорреляция лага 1.
// Систематический тренд/смещение или высокая автокорреляция указывают
// на структурную неадекватность модели, а не на случайный шум.
export function residualStats(points: { t: number; residual: number }[]): ResidualStats {
  const n = points.length;
  if (n === 0) return { mean: null, std: null, variance: null, trend: null, autocorr1: null, n: 0 };
  const vals = points.map((p) => p.residual);
  const m = mean(vals);
  let ss = 0;
  for (const v of vals) ss += (v - m) ** 2;
  const variance = n > 1 ? ss / (n - 1) : 0;
  const std = Math.sqrt(variance);

  // Линейный тренд остатка по времени: наклон МНК (e ~ a + b*t)
  let trend: number | null = null;
  if (n >= 2) {
    const ts = points.map((p) => p.t);
    const tMean = mean(ts);
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (ts[i] - tMean) * (vals[i] - m);
      den += (ts[i] - tMean) ** 2;
    }
    trend = den > EPS ? num / den : 0;
  }

  // Автокорреляция остатков лага 1 (по порядку наблюдений)
  let autocorr1: number | null = null;
  if (n >= 3 && ss > EPS) {
    let num = 0;
    for (let i = 1; i < n; i++) num += (vals[i] - m) * (vals[i - 1] - m);
    autocorr1 = num / ss;
  }

  return { mean: m, std, variance, trend, autocorr1, n };
}

// --- Структурные проверки --------------------------------------

// Проверяет инварианты траектории: неотрицательность компартментов,
// сохранение общей численности, неотрицательность параметров и
// (для моделей с R) монотонность выздоровления. Каждый результат
// содержит статус и объяснение для исследователя.
export function runStructuralChecks(
  _structure: ModelStructure,
  params: Record<string, number>,
  names: string[],
  time: number[],
  series: number[][],
): StructuralCheck[] {
  const checks: StructuralCheck[] = [];
  const steps = time.length;
  const s0 = series.reduce((acc, ser) => acc + (ser[0] ?? 0), 0);

  // 1) Неотрицательность компартментов на всём горизонте
  {
    let minVal = Infinity;
    let minName = "";
    let minT = 0;
    for (let c = 0; c < names.length; c++) {
      for (let i = 0; i < steps; i++) {
        const v = series[c][i];
        if (v < minVal) {
          minVal = v;
          minName = names[c];
          minT = time[i];
        }
      }
    }
    const tol = -1e-6;
    if (minVal < tol) {
      checks.push({
        id: "nonneg",
        title: "Компартменты ≥ 0",
        status: "fail",
        detail: `Минимум ${minVal.toFixed(4)} в компартменте ${minName} при t = ${minT.toFixed(2)} дн. Отрицательные численности физически невозможны — проверьте параметры или шаг интегрирования.`,
      });
    } else if (minVal < 0) {
      checks.push({
        id: "nonneg",
        title: "Компартменты ≥ 0",
        status: "warn",
        detail: `Небольшое численное отклонение ниже нуля (${minVal.toExponential(2)} в ${minName}, t = ${minT.toFixed(2)} дн.), в пределах численной погрешности.`,
      });
    } else {
      checks.push({
        id: "nonneg",
        title: "Компартменты ≥ 0",
        status: "pass",
        detail: `Все компартменты неотрицательны на всём горизонте (минимум ${minVal.toFixed(4)} в ${minName}).`,
      });
    }
  }

  // 2) Сохранение общей численности Σ компартментов
  {
    let maxDev = 0;
    let devT = 0;
    let endSum = s0;
    for (let i = 0; i < steps; i++) {
      let sum = 0;
      for (let c = 0; c < series.length; c++) sum += series[c][i];
      if (i === steps - 1) endSum = sum;
      const dev = s0 > EPS ? Math.abs(sum - s0) / s0 : Math.abs(sum - s0);
      if (dev > maxDev) {
        maxDev = dev;
        devT = time[i];
      }
    }
    const pct = (maxDev * 100).toFixed(3);
    if (maxDev < 0.005) {
      checks.push({
        id: "conservation",
        title: "Σ компартментов ≈ const",
        status: "pass",
        detail: `Общая численность сохраняется (макс. отклонение ${pct}% от ${s0.toFixed(2)} при t = ${devT.toFixed(2)} дн.), что соответствует замкнутой популяции.`,
      });
    } else {
      checks.push({
        id: "conservation",
        title: "Σ компартментов ≈ const",
        status: "warn",
        detail: `Общая численность меняется: от ${s0.toFixed(2)} до ${endSum.toFixed(2)} (макс. отклонение ${pct}% при t = ${devT.toFixed(2)} дн.). Это допустимо для моделей с рождаемостью/смертностью или притоком/оттоком, но для замкнутой SIR/SEIR-модели указывает на проблему.`,
      });
    }
  }

  // 3) Неотрицательность и конечность параметров
  {
    const bad: string[] = [];
    for (const [k, v] of Object.entries(params)) {
      if (!Number.isFinite(v) || v < -EPS) bad.push(`${k} = ${v}`);
    }
    if (bad.length) {
      checks.push({
        id: "params",
        title: "Параметры ≥ 0",
        status: "fail",
        detail: `Некорректные значения параметров: ${bad.join(", ")}. Коэффициенты модели должны быть неотрицательными и конечными.`,
      });
    } else {
      checks.push({
        id: "params",
        title: "Параметры ≥ 0",
        status: "pass",
        detail: "Все параметры неотрицательны и конечны.",
      });
    }
  }

  // 4) Монотонность R (выздоровевших) — характерно для SIR/SEIR без
  // потери иммунитета; убывание может быть нормой для SIRS и отмечается
  // как предупреждение, а не как безусловная ошибка.
  if (names.includes("R")) {
    const ri = names.indexOf("R");
    let worstDrop = 0;
    let dropT = 0;
    for (let i = 1; i < steps; i++) {
      const drop = series[ri][i - 1] - series[ri][i];
      if (drop > worstDrop) {
        worstDrop = drop;
        dropT = time[i];
      }
    }
    const tol = Math.max(1e-6, (series[ri][steps - 1] ?? 0) * 1e-6);
    if (worstDrop > tol) {
      checks.push({
        id: "monotonic_r",
        title: "R(t) не убывает",
        status: "warn",
        detail: `Компартмент R убывает (макс. спад ${worstDrop.toFixed(4)} около t = ${dropT.toFixed(2)} дн.). Для SIR/SEIR без потери иммунитета это аномалия; для моделей с повторным заражением (SIRS) — ожидаемое поведение.`,
      });
    } else {
      checks.push({
        id: "monotonic_r",
        title: "R(t) не убывает",
        status: "pass",
        detail: "Численность R(t) монотонно не убывает, что согласуется с отсутствием потери иммунитета.",
      });
    }
  }

  return checks;
}

// --- Разбиение и кросс-проверка --------------------------------

// Разбивает наблюдения на обучающую и контрольную части по времени:
// последние holdoutRatio точек (не менее 1 и не более n-2) уходят в тест.
// Возвращает индекс первой тестовой точки или null, если разбиение
// невозможно (слишком мало данных).
export function splitByTime(
  data: FitDatum[],
  holdoutRatio: number,
): { train: FitDatum[]; test: FitDatum[]; boundaryIndex: number } | null {
  const n = data.length;
  if (n < 4) return null;
  const ratio = Math.min(0.5, Math.max(0.1, holdoutRatio));
  let testCount = Math.round(n * ratio);
  testCount = Math.max(1, Math.min(n - 2, testCount));
  const boundaryIndex = n - testCount;
  return {
    train: data.slice(0, boundaryIndex),
    test: data.slice(boundaryIndex),
    boundaryIndex,
  };
}

// Кросс-проверка по нарастающим временным окнам (expanding window,
// time-series CV): на каждом шаге обучающая часть — префикс данных,
// контрольная — следующий блок. Такой порядок сохраняет причинность
// (обучение всегда раньше проверки) и корректность начального условия
// I(0). При наличии свободных параметров они переоцениваются на каждом
// обучающем окне, что позволяет судить об устойчивости оценок.
export function crossValidate(
  structure: ModelStructure,
  data: FitDatum[],
  baseParams: Record<string, number>,
  fixedForRefit: Record<string, number>,
  freeNames: string[],
  N: number,
  target: string,
  foldsWanted: number,
): CvResult {
  const n = data.length;
  const names = structure.compartments.map((c) => c.name);
  const kWanted = Math.max(2, Math.min(10, Math.round(foldsWanted || 5)));

  // Минимальный размер обучающего окна: достаточно точек для МНК
  const minTrain = Math.max(3, (freeNames?.length || 0) + 2);
  const maxFolds = n - minTrain;
  if (maxFolds < 1) {
    return {
      folds: [],
      meanTestRmse: null,
      stdTestRmse: null,
      paramStats: {},
      method: "expanding-window",
      note: "Недостаточно наблюдений для кросс-проверки (нужно больше точек относительно числа оцениваемых параметров).",
    };
  }

  const k = Math.max(2, Math.min(kWanted, maxFolds));
  const folds: CvFold[] = [];
  const refit = Array.isArray(freeNames) && freeNames.length > 0;

  for (let i = 1; i <= k; i++) {
    const trainEnd = Math.round(minTrain + ((n - 1 - minTrain) * i) / k);
    const train = data.slice(0, trainEnd);
    const test = data.slice(trainEnd, Math.min(n, trainEnd + Math.max(1, Math.ceil((n - minTrain) / k))));
    if (test.length === 0) continue;

    let paramsUsed: Record<string, number> = { ...baseParams };
    let foldError: string | undefined;
    let didRefit = false;

    if (refit) {
      const fixed = { ...fixedForRefit };
      // N в фиксированные, если не оценивается
      structure.parameters.forEach((pname) => {
        if (/^[Nn]$/.test(pname) && fixed[pname] === undefined && !freeNames.includes(pname)) {
          fixed[pname] = N;
        }
      });
      const fit = fitParameters(structure, fixed, freeNames, train, { N, target });
      if (fit.ok) {
        paramsUsed = fit.params;
        didRefit = true;
      } else {
        foldError = fit.error;
      }
    }

    let testRmse: number | null = null;
    if (!foldError) {
      try {
        const initial = fitInitialCondition(names, data, N, target);
        const preds = simulateAtDays(structure, paramsUsed, initial, target, test.map((d) => d.t), SIM_DT);
        const obs = test.map((d) => d.value);
        testRmse = computeMetrics(obs, preds).rmse;
      } catch (e) {
        foldError = e instanceof Error ? e.message : String(e);
      }
    }

    folds.push({
      fold: i,
      trainSize: train.length,
      testSize: test.length,
      trainTo: train[train.length - 1].t,
      testTo: test[test.length - 1].t,
      testRmse,
      params: didRefit ? paramsUsed : null,
      refit: didRefit,
      error: foldError,
    });
  }

  const rmses = folds.map((f) => f.testRmse).filter((v): v is number => v !== null && Number.isFinite(v));
  const meanTestRmse = rmses.length ? mean(rmses) : null;
  let stdTestRmse: number | null = null;
  if (rmses.length > 1 && meanTestRmse !== null) {
    const ss = rmses.reduce((s, v) => s + (v - meanTestRmse) ** 2, 0);
    stdTestRmse = Math.sqrt(ss / (rmses.length - 1));
  }

  // Устойчивость параметров: разброс оценок между фолдами
  const paramStats: CvResult["paramStats"] = {};
  if (refit) {
    const namesFree = freeNames.filter((p) => folds.some((f) => f.params && p in f.params));
    for (const p of namesFree) {
      const vals = folds.map((f) => f.params?.[p]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      if (!vals.length) continue;
      const m = mean(vals);
      const ss = vals.reduce((s, v) => s + (v - m) ** 2, 0);
      const std = vals.length > 1 ? Math.sqrt(ss / (vals.length - 1)) : 0;
      paramStats[p] = {
        mean: m,
        std,
        cv: Math.abs(m) > EPS ? std / Math.abs(m) : 0,
        min: Math.min(...vals),
        max: Math.max(...vals),
      };
    }
  }

  const methodNote = refit
    ? `Нарастающие временные окна (${k} блоков): параметры переоцениваются на каждом обучающем префиксе, проверка — на следующем отрезке. Так оценивается устойчивость оценок во времени без нарушения причинности.`
    : `Нарастающие временные окна (${k} блоков) без переоценки: проверяется прогнозная ошибка фиксированных параметров на будущих отрезках. Для оценки устойчивости параметров отметьте параметры для переоценки.`;

  return { folds, meanTestRmse, stdTestRmse, paramStats, method: "expanding-window", note: methodNote };
}

// --- Информационные критерии и вердикт -------------------------

// AIC/BIC для нелинейной подгонки (предположение о нормальных ошибках):
// AIC = n*ln(SSE/n) + 2*k, BIC = n*ln(SSE/n) + k*ln(n), где k — число
// оцениваемых параметров модели. Меньшие значения означают лучший баланс
// точности и сложности; сравнение с базовой моделью (среднее) показывает,
// даёт ли модель информацию сверх константы.
function infoCriteria(n: number, sse: number, k: number): { aic: number; bic: number } | null {
  if (n <= 0 || !Number.isFinite(sse)) return null;
  const s = Math.max(sse, 1e-12);
  const aic = n * Math.log(s / n) + 2 * k;
  const bic = n * Math.log(s / n) + k * Math.log(Math.max(n, 2));
  return { aic, bic };
}

// Формирует итоговый вердикт с обоснованием по всем этапам проверки:
// структурная корректность, качество подгонки, обобщающая способность,
// свойства остатков и устойчивость параметров.
function buildVerdict(
  structural: StructuralCheck[],
  metrics: { all: MetricSet; train: MetricSet; test: MetricSet },
  residuals: ResidualStats,
  cv: CvResult | null,
  baseline: { rmse: number; aicModel: number | null; bicModel: number | null; aicBaseline: number | null; bicBaseline: number | null },
): VerifyReport["verdict"] {
  const items: VerdictItem[] = [];
  const recommendations: string[] = [];
  let bad = 0;
  let warn = 0;

  // Структурные проверки
  const fails = structural.filter((c) => c.status === "fail");
  const warns = structural.filter((c) => c.status === "warn");
  if (fails.length) {
    bad++;
    items.push({ criterion: "Структурная корректность", status: "bad", text: `Нарушены инварианты: ${fails.map((c) => c.title).join(", ")}.` });
    recommendations.push("Устраните нарушения структурных инвариантов: проверьте знаки и значения параметров, корректность уравнений и начальных условий.");
  } else if (warns.length) {
    warn++;
    items.push({ criterion: "Структурная корректность", status: "warn", text: `Инварианты в целом соблюдены, есть замечания: ${warns.map((c) => c.title).join(", ")}.` });
    recommendations.push("Проанализируйте замечания по инвариантам — они могут отражать особенности модели (например, потерю иммунитета) либо численные эффекты.");
  } else {
    items.push({ criterion: "Структурная корректность", status: "good", text: "Все проверенные инварианты выполняются (неотрицательность, баланс, параметры)." });
  }

  // Качество подгонки (по всем данным)
  const r2 = metrics.all.r2;
  if (r2 !== null) {
    if (r2 >= 0.9) {
      items.push({ criterion: "Согласие с данными", status: "good", text: `Высокое согласие с наблюдениями (R² = ${r2.toFixed(3)} по всем точкам).` });
    } else if (r2 >= 0.7) {
      warn++;
      items.push({ criterion: "Согласие с данными", status: "warn", text: `Умеренное согласие с наблюдениями (R² = ${r2.toFixed(3)}).` });
      recommendations.push("Рассмотрите уточнение оцениваемых параметров, начальных условий или структуры модели для повышения согласия с данными.");
    } else {
      bad++;
      items.push({ criterion: "Согласие с данными", status: "bad", text: `Низкое согласие с наблюдениями (R² = ${r2.toFixed(3)}).` });
      recommendations.push("Модель плохо описывает данные: пересмотрите набор оцениваемых параметров, качество данных или саму структуру уравнений.");
    }
  }

  // Обобщающая способность: разрыв train/test
  if (metrics.train.rmse !== null && metrics.test.rmse !== null && metrics.train.n > 0 && metrics.test.n > 0) {
    const gap = metrics.test.rmse - metrics.train.rmse;
    const rel = metrics.train.rmse > EPS ? gap / metrics.train.rmse : gap;
    if (metrics.test.r2 !== null && metrics.test.r2 < 0.5 && (metrics.train.r2 ?? 0) > 0.7) {
      bad++;
      items.push({ criterion: "Обобщающая способность", status: "bad", text: `Большой разрыв качества: RMSE обуч. ${metrics.train.rmse.toFixed(3)}, контрол. ${metrics.test.rmse.toFixed(3)} (R² контрол. ${metrics.test.r2.toFixed(3)}). Возможна переадаптация или смена режима динамики.` });
      recommendations.push("Проверьте переобучение: увеличьте обучающую выборку, сократите число свободных параметров или используйте более простую модель.");
    } else if (rel > 0.5) {
      warn++;
      items.push({ criterion: "Обобщающая способность", status: "warn", text: `Заметный разрыв между обучающей и контрольной частями (RMSE ${metrics.train.rmse.toFixed(3)} → ${metrics.test.rmse.toFixed(3)}).` });
      recommendations.push("Разрыв train/test указывает на ограниченную обобщающую способность — проверьте устойчивость на более длинном горизонте.");
    } else {
      items.push({ criterion: "Обобщающая способность", status: "good", text: `Качество на контрольной части сопоставимо с обучающей (RMSE ${metrics.train.rmse.toFixed(3)} / ${metrics.test.rmse.toFixed(3)}).` });
    }
  } else {
    items.push({ criterion: "Обобщающая способность", status: "warn", text: "Контрольная часть отсутствует или слишком мала — оценка обобщающей способности ограничена." });
  }

  // Остатки: смещение, тренд, автокорреляция
  if (residuals.n >= 4) {
    const issues: string[] = [];
    const scale = metrics.all.rmse && metrics.all.rmse > EPS ? metrics.all.rmse : 1;
    if (residuals.mean !== null && Math.abs(residuals.mean) > 0.25 * scale) issues.push("систематическое смещение");
    if (residuals.trend !== null && metrics.all.rmse && Math.abs(residuals.trend) * Math.max(1, residuals.n) > 0.5 * metrics.all.rmse) issues.push("тренд во времени");
    if (residuals.autocorr1 !== null && Math.abs(residuals.autocorr1) > 0.5) issues.push("выраженная автокорреляция");
    if (issues.length) {
      warn++;
      items.push({ criterion: "Анализ остатков", status: "warn", text: `В остатках выявлены признаки: ${issues.join(", ")}. Это может указывать на пропущенную динамику или неверную структуру модели.` });
      recommendations.push("Изучите график остатков: систематические паттерны (смещение, тренд, волны) говорят о том, что модель не улавливает часть динамики.");
    } else {
      items.push({ criterion: "Анализ остатков", status: "good", text: "Остатки не демонстрируют выраженного смещения, тренда или автокорреляции — существенных систематических ошибок не видно." });
    }
  }

  // Устойчивость параметров (CV)
  if (cv && cv.folds.length > 0) {
    const unstable = Object.entries(cv.paramStats).filter(([, s]) => s.cv > 0.3);
    if (unstable.length) {
      warn++;
      items.push({ criterion: "Устойчивость параметров", status: "warn", text: `Оценки нестабильны между временными окнами для: ${unstable.map(([p]) => p).join(", ")} (коэф. вариации > 0.3).` });
      recommendations.push("Нестабильность параметров по окнам означает слабую идентифицируемость: зафиксируйте часть параметров по литературе или добавьте данных.");
    } else if (Object.keys(cv.paramStats).length > 0) {
      items.push({ criterion: "Устойчивость параметров", status: "good", text: `Оценки параметров устойчивы между временными окнами (средний RMSE на контроле ${cv.meanTestRmse?.toFixed(3) ?? "—"}).` });
    } else {
      items.push({ criterion: "Устойчивость параметров", status: "warn", text: "Кросс-проверка выполнена без переоценки параметров — устойчивость оценок напрямую не измерялась." });
    }
  }

  // Сравнение с базовой моделью по AIC/BIC
  if (baseline.aicModel !== null && baseline.aicBaseline !== null) {
    if (baseline.aicModel < baseline.aicBaseline - 2) {
      items.push({ criterion: "Сравнение с базовой моделью", status: "good", text: `Модель лучше наивного базиса (среднее): AIC ${baseline.aicModel.toFixed(1)} против ${baseline.aicBaseline.toFixed(1)}.` });
    } else {
      warn++;
      items.push({ criterion: "Сравнение с базовой моделью", status: "warn", text: `Модель не даёт явного выигрыша над наивным базисом по AIC (${baseline.aicModel.toFixed(1)} vs ${baseline.aicBaseline.toFixed(1)}).` });
      recommendations.push("По информационным критериям модель близка к базовой — проверьте, оправдана ли её сложность для имеющихся данных.");
    }
  }

  let status: VerifyReport["verdict"]["status"] = "adequate";
  let title = "Модель адекватна";
  if (bad >= 2 || (bad >= 1 && warn >= 2)) {
    status = "poor";
    title = "Модель требует доработки";
  } else if (bad >= 1 || warn >= 2) {
    status = "caution";
    title = "Модель адекватна с оговорками";
  }

  const summary =
    status === "adequate"
      ? "Проверки не выявили критических расхождений: модель согласуется с данными и структурными ограничениями. Рекомендуется учитывать область применимости оценок."
      : status === "caution"
        ? "Модель в целом работоспособна, но часть критериев указывает на ограничения. Интерпретируйте результаты с учётом замечаний ниже."
        : "Выявлены существенные проблемы согласия или корректности. Перед использованием модели рекомендуется доработка.";

  if (!recommendations.length) {
    recommendations.push("Зафиксируйте отчёт верификации вместе с параметрами и данными для воспроизводимости исследования.");
  }

  return { status, title, summary, items, recommendations };
}

// --- Главная функция верификации -------------------------------

export interface VerifyInput {
  structure: ModelStructure;
  data: FitDatum[];
  params: Record<string, number>;
  N: number;
  target?: string;
  free?: string[];
  fixed?: Record<string, number>;
  holdoutRatio?: number;
  cvFolds?: number;
  horizon?: number;
}

// Выполняет полный цикл верификации модели на сервере: структурные
// проверки, сравнение с наблюдениями, метрики на train/test, анализ
// остатков, кросс-проверка по времени и формирование вердикта.
export function verifyModel(input: VerifyInput): VerifyResult {
  const { structure, data, params, N } = input;
  const target = input.target || "I";
  const holdoutRatio = typeof input.holdoutRatio === "number" ? input.holdoutRatio : 0.2;
  const cvFolds = typeof input.cvFolds === "number" ? input.cvFolds : 5;
  const free = Array.isArray(input.free) ? input.free : [];
  const fixed = input.fixed ?? {};

  if (!structure?.compartments?.length) return { ok: false, error: "Модель не разобрана" };
  if (!data || data.length < 3) return { ok: false, error: "Для верификации нужно минимум 3 наблюдения" };

  const names = structure.compartments.map((c) => c.name);
  if (!names.includes(target)) return { ok: false, error: `Компартмент ${target} не найден в модели` };

  const sorted = [...data].sort((a, b) => a.t - b.t);
  const dataMaxT = sorted[sorted.length - 1].t;
  const horizon = Math.min(365, Math.max(1, Math.ceil(input.horizon || dataMaxT * 1.2 || dataMaxT + 10)));

  const initial = fitInitialCondition(names, sorted, N, target);

  // Полная траектория для структурных проверок и графика
  let traj;
  try {
    const rhsAsts = structure.compartments.map((c) => c.rhsAST);
    const deriv = makeDerivative(names, rhsAsts, params, evaluateExpression);
    traj = rk4Integrate(deriv, initial, horizon, SIM_DT);
  } catch (e) {
    return { ok: false, error: "Не удалось рассчитать траекторию модели: " + (e instanceof Error ? e.message : String(e)) };
  }

  // Кривая модели (ежедневно) и значения в точках наблюдений
  const days: number[] = [];
  for (let d = 0; d <= horizon; d++) days.push(d);
  let modelSeries: number[];
  let atObs: number[];
  try {
    modelSeries = simulateAtDays(structure, params, initial, target, days, SIM_DT);
    atObs = simulateAtDays(structure, params, initial, target, sorted.map((d) => d.t), SIM_DT);
  } catch (e) {
    return { ok: false, error: "Не удалось сопоставить модель с наблюдениями: " + (e instanceof Error ? e.message : String(e)) };
  }

  // Разбиение train/test по времени (последняя доля — контроль)
  const split = splitByTime(sorted, holdoutRatio);
  const boundaryIndex = split ? split.boundaryIndex : null;
  const boundaryT = boundaryIndex !== null ? sorted[boundaryIndex].t : null;
  const points: VerifyPoint[] = sorted.map((d, i) => {
    const m = atObs[i];
    return {
      t: d.t,
      value: d.value,
      split: boundaryIndex !== null && i >= boundaryIndex ? "test" : "train",
      model: m,
      residual: d.value - m,
    };
  });

  const allObs = points.map((p) => p.value);
  const allPred = points.map((p) => p.model);
  const trainPts = points.filter((p) => p.split === "train");
  const testPts = points.filter((p) => p.split === "test");

  const metrics = {
    all: computeMetrics(allObs, allPred),
    train: computeMetrics(trainPts.map((p) => p.value), trainPts.map((p) => p.model)),
    test: computeMetrics(testPts.map((p) => p.value), testPts.map((p) => p.model)),
  };

  const residuals = {
    points: points.map((p) => ({ t: p.t, value: p.residual })),
    stats: residualStats(points.map((p) => ({ t: p.t, residual: p.residual }))),
  };

  const structural = runStructuralChecks(structure, params, names, traj.time, traj.series);

  // Базовая модель (среднее по наблюдениям) для сравнения по AIC/BIC
  const yMean = mean(allObs);
  const sseModel = sseOf(allObs, allPred);
  const sseBase = allObs.reduce((s, v) => s + (v - yMean) ** 2, 0);
  const kParams = Math.max(1, free.length);
  const icModel = infoCriteria(allObs.length, sseModel, kParams);
  const icBase = infoCriteria(allObs.length, sseBase, 1);
  const baseline = {
    rmse: Math.sqrt(sseBase / Math.max(1, allObs.length)),
    aicModel: icModel?.aic ?? null,
    bicModel: icModel?.bic ?? null,
    aicBaseline: icBase?.aic ?? null,
    bicBaseline: icBase?.bic ?? null,
    k: kParams,
  };

  let cv: CvResult | null = null;
  try {
    cv = crossValidate(structure, sorted, params, fixed, free, N, target, cvFolds);
  } catch {
    cv = null;
  }

  const verdict = buildVerdict(structural, metrics, residuals.stats, cv, baseline);

  return {
    ok: true,
    target,
    horizon,
    boundaryT,
    time: days,
    model: modelSeries,
    points,
    structural,
    metrics,
    residuals,
    cv,
    baseline,
    verdict,
  };
}

// core/verify.test.ts — тесты верификации: метрики, разбиение по времени,
// остатки, структурные инварианты, кросс-проверка и полный отчёт.
import { describe, expect, it } from "vitest";
import { parseOdeSystem, evaluateExpression } from "./parser";
import { fitInitialCondition, simulateAtDays } from "./fit";
import { rk4Integrate, makeDerivative, SIM_DT } from "./simulate";
import {
  computeMetrics,
  crossValidate,
  residualStats,
  runStructuralChecks,
  splitByTime,
  verifyModel,
} from "./verify";

// SIR без смертности — базовая модель для синтетических наблюдений
function makeSIR() {
  return parseOdeSystem("dS/dt = -β*S*I/N\ndI/dt = β*S*I/N - γ*I\ndR/dt = γ*I");
}

// Чистые («идеальные») наблюдения целевого компартмента
function syntheticData(target: string, days: number[], first: number) {
  const structure = makeSIR();
  const names = structure.compartments.map((c) => c.name);
  const N = 10000;
  const params = { β: 0.45, γ: 0.18, N };
  const initial = fitInitialCondition(names, [{ t: 0, value: first }], N, target);
  const values = simulateAtDays(structure, params, initial, target, days, SIM_DT);
  return { structure, names, params, N, data: days.map((t, i) => ({ t, value: values[i] })) };
}

describe("метрики согласия", () => {
  it("идеальное совпадение даёт нулевые ошибки и R² = 1", () => {
    const m = computeMetrics([3, 7, 11], [3, 7, 11]);
    expect(m.n).toBe(3);
    expect(m.rmse).toBe(0);
    expect(m.mae).toBe(0);
    expect(m.r2).toBe(1);
    expect(m.mape).toBe(0);
    expect(m.correlation).toBe(1);
  });

  it("считает RMSE/MAE/R²/MAPE по известным числам", () => {
    const m = computeMetrics([1, 2, 3, 4], [1, 2, 3, 5]);
    expect(m.n).toBe(4);
    expect(m.rmse).toBeCloseTo(0.5, 10);
    expect(m.mae).toBeCloseTo(0.25, 10);
    expect(m.r2).toBeCloseTo(0.8, 10);
    expect(m.mape).toBeCloseTo(6.25, 10);
    expect(m.correlation).toBeCloseTo(0.9827, 3);
  });

  it("MAPE игнорирует нулевые наблюдения, пустой ввод даёт null", () => {
    const m = computeMetrics([0, 10], [5, 20]);
    // Нулевое наблюдение пропускается: MAPE = |10−20|/10 = 100%
    expect(m.mape).toBeCloseTo(100, 10);
    expect(computeMetrics([], [])).toEqual({
      rmse: null,
      mae: null,
      r2: null,
      mape: null,
      correlation: null,
      n: 0,
    });
  });
});

describe("разбиение наблюдений по времени", () => {
  const data = Array.from({ length: 10 }, (_, i) => ({ t: i * 2, value: i + 1 }));

  it("последние точки уходят в контроль, причинность сохраняется", () => {
    const split = splitByTime(data, 0.2)!;
    expect(split).not.toBeNull();
    expect(split.boundaryIndex).toBe(8);
    expect(split.train).toHaveLength(8);
    expect(split.test).toHaveLength(2);
    expect(split.test[0]).toEqual(data[8]);
    expect(Math.max(...split.train.map((d) => d.t))).toBeLessThan(Math.min(...split.test.map((d) => d.t)));
  });

  it("доля ограничена снизу/сверху, при малом числе точек разбиение недоступно", () => {
    expect(splitByTime(data, 0.95)!.test).toHaveLength(5);
    expect(splitByTime(data, 0)!.test).toHaveLength(1);
    expect(splitByTime(data.slice(0, 3), 0.2)).toBeNull();
  });
});

describe("статистика остатков", () => {
  it("знакопеременные остатки: нулевое смещение, отрицательная автокорреляция", () => {
    const s = residualStats([
      { t: 0, residual: 2 },
      { t: 1, residual: -2 },
      { t: 2, residual: 2 },
      { t: 3, residual: -2 },
    ]);
    expect(s.n).toBe(4);
    expect(s.mean).toBe(0);
    expect(s.variance).toBeCloseTo(16 / 3, 10);
    expect(s.std).toBeCloseTo(Math.sqrt(16 / 3), 10);
    // Чередование даёт небольшой отрицательный наклон МНК (−0.8)
    expect(s.trend).toBeCloseTo(-0.8, 10);
    expect(s.autocorr1).toBeCloseTo(-0.75, 10);
  });

  it("линейный рост остатков даёт наклон 1", () => {
    const s = residualStats([0, 1, 2, 3, 4].map((t) => ({ t, residual: t })));
    expect(s.mean).toBe(2);
    expect(s.trend).toBeCloseTo(1, 10);
    expect(s.autocorr1).not.toBeNull();
    expect(Math.abs(s.autocorr1!)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("пустой ввод даёт null-статистику", () => {
    expect(residualStats([])).toEqual({
      mean: null,
      std: null,
      variance: null,
      trend: null,
      autocorr1: null,
      n: 0,
    });
  });
});

describe("структурные проверки", () => {
  it("SIR: неотрицательность, баланс, параметры и монотонность R выполняются", () => {
    const structure = makeSIR();
    const names = ["S", "I", "R"];
    const params = { β: 0.5, γ: 0.2, N: 1000 };
    const deriv = makeDerivative(names, structure.compartments.map((c) => c.rhsAST), params, evaluateExpression);
    const traj = rk4Integrate(deriv, [990, 10, 0], 30, SIM_DT);

    const checks = runStructuralChecks(structure, params, names, traj.time, traj.series);
    expect(checks.map((c) => c.id)).toEqual(["nonneg", "conservation", "params", "monotonic_r"]);
    checks.forEach((c) => expect(c.status).toBe("pass"));
  });

  it("отрицательная численность, параметр и убывание R помечаются нарушениями", () => {
    const structure = makeSIR();
    const time = [0, 1, 2];
    const series = [
      [10, 9, 8], // S
      [0, 1, 2], // I
      [5, 4, 3], // R убывает
    ];
    const checks = runStructuralChecks(structure, { β: -1 }, ["S", "I", "R"], time, series);
    const byId = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(byId.nonneg).toBe("pass");
    expect(byId.conservation).toBe("warn"); // сумма 15 → 13
    expect(byId.params).toBe("fail");
    expect(byId.monotonic_r).toBe("warn");
  });
});

describe("кросс-проверка по нарастающим окнам", () => {
  it("переоценивает только свободные параметры", () => {
    const { structure, params, N, data } = syntheticData("I", [0, 2, 4, 6, 8, 10, 12, 14, 16, 18], 100);

    // Без свободных параметров: прогноз фиксированными значениями
    const fixedCv = crossValidate(structure, data, params, { N }, [], N, "I", 3);
    expect(fixedCv.method).toBe("expanding-window");
    expect(fixedCv.folds.length).toBeGreaterThan(0);
    expect(fixedCv.folds.every((f) => !f.refit && f.params === null)).toBe(true);
    expect(Object.keys(fixedCv.paramStats)).toEqual([]);

    // Свободен только β: γ не должен попасть в статистику устойчивости
    const freeCv = crossValidate(structure, data, params, { N, γ: params.γ }, ["β"], N, "I", 3);
    expect(freeCv.folds.every((f) => f.refit)).toBe(true);
    expect(Object.keys(freeCv.paramStats)).toEqual(["β"]);
    expect(freeCv.paramStats["β"].mean).toBeGreaterThan(0);
  });
});

describe("полный отчёт верификации", () => {
  it("на чистых синтетических данных даёт высокое согласие и корректные точки", () => {
    const { structure, params, N, data } = syntheticData("I", [0, 2, 4, 6, 8, 10, 12, 14, 16, 18], 100);
    const report = verifyModel({
      structure,
      data,
      params,
      N,
      target: "I",
      free: ["β", "γ"],
      fixed: { N },
      holdoutRatio: 0.2,
      cvFolds: 3,
      horizon: 30,
    });

    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.target).toBe("I");
    expect(report.points).toHaveLength(data.length);
    expect(report.points.some((p) => p.split === "test")).toBe(true);
    expect(report.boundaryT).not.toBeNull();
    expect(report.metrics.all.r2!).toBeGreaterThan(0.99);
    expect(report.metrics.all.rmse!).toBeLessThan(1);
    expect(report.structural.every((c) => c.status === "pass")).toBe(true);
    expect(report.verdict.items.length).toBeGreaterThan(0);
  });

  it("целевой компартмент R получает первое наблюдение в начальное условие", () => {
    const days = [0, 2, 4, 6, 8, 10];
    const { structure, params, N, data } = syntheticData("R", days, 100);
    expect(data[0].value).toBe(100);

    const report = verifyModel({
      structure,
      data,
      params,
      N,
      target: "R",
      free: [],
      fixed: params,
      cvFolds: 3,
      horizon: 20,
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.points[0].model).toBeCloseTo(100, 3);
    expect(report.points[0].residual).toBeCloseTo(0, 3);
  });

  it("возвращает понятные ошибки на пустой модели и неизвестной цели", () => {
    const { structure, params, N, data } = syntheticData("I", [0, 1, 2, 3, 4], 100);
    expect(verifyModel({ structure: null as never, data, params, N }).ok).toBe(false);
    expect(verifyModel({ structure, data: data.slice(0, 2), params, N }).ok).toBe(false);
    const bad = verifyModel({ structure, data, params, N, target: "X" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("X");
  });
});

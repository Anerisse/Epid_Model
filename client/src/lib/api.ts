// ============================================================
// lib/api.ts — клиент к API сервера (Next.js, порт 3001).
// В dev-режиме Vite проксирует /api на http://localhost:3001.
// Типы ответов соответствуют серверным роутам (app/api/*).
// ============================================================

const API_BASE = "/api";

// --- Общие типы (зеркало server/core/*.ts) ---------------------

export interface ParamPreset {
  value: number;
  min: number;
  max: number;
  step: number;
  /** Единица измерения параметра: коэффициенты — 1/день, население — чел. */
  unit: string;
}

export interface Flow {
  from: string;
  to: string | null;
  label: string;
  drivers: string[];
}

export interface CompartmentInfo {
  name: string;
  derivType: string;
  denominator: string | null;
  rhs_text: string;
}

export interface ModelStructure {
  compartments: CompartmentInfo[];
  parameters: string[];
  time_vars: string[];
  functions: string[];
  flows: Flow[];
}

export interface Box {
  x: number;
  y: number;
  size: number;
}

export interface DiagramLayout {
  order: string[];
  boxes: Record<string, Box>;
  flows: Flow[];
  colors: Record<string, string>;
}

// --- Допущения модели ------------------------------------------

export type AssumptionId =
  | "closedPopulation"
  | "noLatentPeriod"
  | "constantTransmission"
  | "homogeneousMixing";

export interface AssumptionCheck {
  id: AssumptionId;
  title: string;
  description: string;
  /** Что предлагает автоматический разбор уравнений */
  suggested: boolean;
  /** false — автоматика не уверена, решение за пользователем */
  auto: boolean;
  evidence: string;
  warnings: { checked: string; unchecked: string };
}

export interface AssumptionsState {
  items: Partial<Record<AssumptionId, boolean>>;
  notes: string;
}

export interface SimStats {
  peakValue: number | null;
  peakDay: number | null;
  recovered: number | null;
  steps: number;
}

export type AnalysisDetails =
  | { kind: "terms"; rows: { name: string; F: string; V: string }[] }
  | { kind: "matrices"; F: string; V: string };

export interface AnalysisReport {
  r0: number | null;
  verdict: string;
  tone: string;
  head: string;
  formula: string | null;
  infected: string[];
  threshold: number | null;
  finalSize: number | null;
  conservation: string;
  details: AnalysisDetails | null;
}

export interface ParseResponse {
  ok: boolean;
  error?: string;
  structure?: ModelStructure;
  presets?: Record<string, ParamPreset>;
  assumptions?: AssumptionCheck[];
  diagram?: DiagramLayout;
}

export interface SimulateResponse {
  ok: boolean;
  error?: string;
  time: number[];
  series: number[][];
  names: string[];
  colors: string[];
  rhsText: string[];
  stats: SimStats;
  analysis: AnalysisReport;
}

export interface FitPoint {
  t: number;
  value: number;
}

export interface FitResponse {
  ok: boolean;
  error?: string;
  params: Record<string, number>;
  /** Реально оценённые параметры — для кросс-проверки и фиксации */
  free?: string[];
  /** Целевой компартмент подгонки */
  target?: string;
  rmse: number;
  r2: number;
  iterations: number;
  time: number[];
  model: number[];
  points: FitPoint[];
}

export interface SyntheticResponse {
  ok: boolean;
  error?: string;
  text: string;
  params?: Record<string, number>;
}

// --- Верификация -----------------------------------------------

export interface VerifyPoint {
  t: number;
  value: number;
  split: "train" | "test";
  model: number;
  residual: number;
}

export interface VerifyMetricSet {
  rmse: number | null;
  mae: number | null;
  r2: number | null;
  mape: number | null;
  correlation: number | null;
  n: number;
}

export interface VerifyStructuralCheck {
  id: string;
  title: string;
  status: "pass" | "fail" | "warn";
  detail: string;
}

export interface VerifyResidualStats {
  mean: number | null;
  std: number | null;
  variance: number | null;
  trend: number | null;
  autocorr1: number | null;
  n: number;
}

export interface VerifyCvFold {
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

export interface VerifyCvResult {
  folds: VerifyCvFold[];
  meanTestRmse: number | null;
  stdTestRmse: number | null;
  paramStats: Record<string, { mean: number; std: number; cv: number; min: number; max: number }>;
  method: string;
  note: string;
}

export interface VerifyVerdictItem {
  criterion: string;
  status: "good" | "warn" | "bad";
  text: string;
}

export interface VerifyResponse {
  ok: boolean;
  target?: string;
  horizon?: number;
  boundaryT?: number | null;
  time?: number[];
  model?: number[];
  points?: VerifyPoint[];
  structural?: VerifyStructuralCheck[];
  metrics?: { all: VerifyMetricSet; train: VerifyMetricSet; test: VerifyMetricSet };
  residuals?: { points: { t: number; value: number }[]; stats: VerifyResidualStats };
  cv?: VerifyCvResult | null;
  baseline?: {
    rmse: number;
    aicModel: number | null;
    bicModel: number | null;
    aicBaseline: number | null;
    bicBaseline: number | null;
    k: number;
  };
  verdict?: {
    status: "adequate" | "caution" | "poor";
    title: string;
    summary: string;
    items: VerifyVerdictItem[];
    recommendations: string[];
  };
  error?: string;
}

// Пользовательское название термина (компартмента или параметра)
export interface TermLabel {
  ru: string;
  en: string;
}

// Карта названий: символ → название (рус./англ.)
export type LabelsMap = Record<string, TermLabel>;

// Метаданные зафиксированных параметров (оценка, источник, дата)
export interface ParametersMeta {
  rmse?: number;
  r2?: number;
  target?: string;
  source?: string;
  saved_at?: string;
  /** Параметры, которые были реально оценены (для кросс-проверки) */
  free?: string[];
}

// Зафиксированные значения параметров модели (сохраняются в БД)
export interface ModelParameters {
  values: Record<string, number>;
  meta?: ParametersMeta;
}

export interface ModelRecord {
  id: number;
  name: string;
  raw_text: string;
  structure: unknown | null;
  labels: LabelsMap | null;
  assumptions: AssumptionsState | null;
  parameters: ModelParameters | null;
  created_at: string;
  updated_at: string;
}

// --- HTTP-хелперы ------------------------------------------------

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error || `Ошибка HTTP ${res.status}`);
  }
  return data as T;
}

export function getJson<T>(url: string): Promise<T> {
  return request<T>(url);
}

export function postJson<T>(url: string, body: unknown): Promise<T> {
  return request<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function patchJson<T>(url: string, body: unknown): Promise<T> {
  return request<T>(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function del<T>(url: string): Promise<T> {
  return request<T>(url, { method: "DELETE" });
}

// --- Типизированные вызовы конечных точек ------------------------

export const api = {
  parse: (text: string) => postJson<ParseResponse>("/parse", { text }),
  simulate: (payload: {
    text: string;
    params: Record<string, number>;
    initial: Record<string, number>;
    horizon: number;
    manualFormula?: string;
  }) => postJson<SimulateResponse>("/simulate", payload),
  fit: (payload: {
    text: string;
    dataText: string;
    free: string[];
    fixed: Record<string, number>;
    N: number;
    /** Целевой компартмент; по умолчанию I (или первый в модели) */
    target?: string;
  }) => postJson<FitResponse>("/fit", payload),
  synthetic: (text: string) => postJson<SyntheticResponse>("/fit/synthetic", { text }),
  verify: (body: {
    text: string;
    dataText: string;
    N: number;
    target?: string;
    params?: Record<string, number>;
    free?: string[];
    fixed?: Record<string, number>;
    holdoutRatio?: number;
    cvFolds?: number;
    horizon?: number;
  }) => postJson<VerifyResponse>("/verify", body),
  models: {
    list: () => getJson<ModelRecord[]>("/models"),
    create: (
      name: string,
      raw_text: string,
      labels?: LabelsMap,
      assumptions?: AssumptionsState,
      parameters?: ModelParameters,
    ) => postJson<ModelRecord>("/models", { name, raw_text, labels, assumptions, parameters }),
    update: (
      id: number,
      patch: {
        name?: string;
        raw_text?: string;
        labels?: LabelsMap;
        assumptions?: AssumptionsState;
        parameters?: ModelParameters | null;
      },
    ) => patchJson<ModelRecord>(`/models/${id}`, patch),
    remove: (id: number) => del<{ ok: boolean }>(`/models/${id}`),
  },
};
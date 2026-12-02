// ============================================================
// core/parameters.ts — зафиксированные значения параметров модели.
// Хранятся вместе с моделью в БД (колонка parameters, JSON): набор
// численных значений (подобранных в параметризации или заданных вручную)
// и, при наличии, метаданные оценки (RMSE, R², целевой компартмент,
// источник, дата фиксации). Позволяют переиспользовать параметры в
// других разделах (симуляция, верификация) и видеть их в редакторе.
// ============================================================

// Метаданные фиксации параметров (необязательны)
export interface ParametersMeta {
  rmse?: number;
  r2?: number;
  target?: string;
  source?: string;
  saved_at?: string;
  /** Параметры, которые были реально оценены (для кросс-проверки) */
  free?: string[];
}

// Зафиксированные параметры модели
export interface ModelParameters {
  values: Record<string, number>;
  meta?: ParametersMeta;
}

// Приводит произвольное значение к безопасному набору параметров:
// оставляет только конечные числа, отбрасывает мусор
export function sanitizeParameters(raw: unknown): ModelParameters | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  // Допускаем как { values, meta }, так и плоскую карту значений
  const valuesSource =
    obj.values && typeof obj.values === "object" && !Array.isArray(obj.values)
      ? (obj.values as Record<string, unknown>)
      : !("meta" in obj)
        ? obj
        : null;

  if (!valuesSource) return null;

  const values: Record<string, number> = {};
  for (const [key, val] of Object.entries(valuesSource)) {
    const name = key.trim();
    if (!name) continue;
    const num = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
    if (Number.isFinite(num)) values[name] = num;
  }
  if (Object.keys(values).length === 0) return null;

  const result: ModelParameters = { values };
  const meta = sanitizeMeta(obj.meta);
  if (meta) result.meta = meta;
  return result;
}

// Очищает метаданные фиксации (только известные поля, безопасные типы)
function sanitizeMeta(raw: unknown): ParametersMeta | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const meta: ParametersMeta = {};
  if (typeof obj.rmse === "number" && Number.isFinite(obj.rmse)) meta.rmse = obj.rmse;
  if (typeof obj.r2 === "number" && Number.isFinite(obj.r2)) meta.r2 = obj.r2;
  if (typeof obj.target === "string" && obj.target.trim()) meta.target = obj.target.trim().slice(0, 40);
  if (typeof obj.source === "string" && obj.source.trim()) meta.source = obj.source.trim().slice(0, 80);
  if (typeof obj.saved_at === "string" && obj.saved_at.trim()) meta.saved_at = obj.saved_at.trim().slice(0, 40);
  // Список оценённых параметров: только непустые строки, без дублей
  if (Array.isArray(obj.free)) {
    const free = Array.from(
      new Set(
        obj.free
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ).slice(0, 40);
    if (free.length) meta.free = free;
  }
  return Object.keys(meta).length > 0 ? meta : undefined;
}
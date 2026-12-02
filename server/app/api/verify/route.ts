// ============================================================
// app/api/verify/route.ts — верификация модели на сервере:
// структурные проверки, согласие с наблюдениями (train/test),
// анализ остатков, кросс-проверка по времени и итоговый вердикт.
// ============================================================
import { NextResponse } from "next/server";
import { parseOdeSystemSafe } from "@/core/parser";
import { parseFitData } from "@/core/fit";
import { DEFAULT_POPULATION, isPopulationParam, paramPreset } from "@/core/presets";
import { verifyModel } from "@/core/verify";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const text = String(body?.text ?? "");

  const parsed = parseOdeSystemSafe(text);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error });
  }

  const dataParsed = parseFitData(body?.dataText ?? "");
  if (!dataParsed.ok) {
    return NextResponse.json({ ok: false, error: dataParsed.error });
  }

  const structure = parsed.structure;
  const N = Number(body?.N) || DEFAULT_POPULATION;
  const target = String(body?.target ?? "I");

  // Параметры: из запроса, иначе пресеты; N/n — численность популяции
  const rawParams: Record<string, unknown> = body?.params ?? {};
  const params: Record<string, number> = {};
  structure.parameters.forEach((p) => {
    if (isPopulationParam(p)) {
      params[p] = N;
      return;
    }
    const v = Number(rawParams[p]);
    params[p] = Number.isFinite(v) ? v : paramPreset(p).value;
  });

  const free = Array.isArray(body?.free) ? body.free.map(String) : [];
  const fixedRaw: Record<string, unknown> = body?.fixed ?? {};
  const fixed: Record<string, number> = {};
  for (const [k, v] of Object.entries(fixedRaw)) {
    const n = Number(v);
    if (Number.isFinite(n)) fixed[k] = n;
  }

  const holdoutRatio = Number(body?.holdoutRatio);
  const cvFolds = Number(body?.cvFolds);
  const horizon = Number(body?.horizon);

  const result = verifyModel({
    structure,
    data: dataParsed.data,
    params,
    N,
    target,
    free,
    fixed,
    holdoutRatio: Number.isFinite(holdoutRatio) ? holdoutRatio : 0.2,
    cvFolds: Number.isFinite(cvFolds) ? cvFolds : 5,
    horizon: Number.isFinite(horizon) ? horizon : undefined,
  });

  return NextResponse.json(result);
}

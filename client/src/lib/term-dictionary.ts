// ============================================================
// lib/term-dictionary.ts — словарь названий терминов модели.
//
// При сохранении модели автоматически добирает русские и английские
// названия для известных компартментов (S, E, I, …) и параметров
// (β, γ, σ, …), если пользователь их ещё не задал. Вынесено из
// model-context, чтобы не дублировать ~60 строк в save и updateModel.
// ============================================================
import type { LabelsMap, TermLabel } from "./api";

// Названия известных компартментов
const COMPARTMENT_DICT: Record<string, TermLabel> = {
  S: { ru: "Восприимчивые", en: "Susceptible" },
  E: { ru: "Латентно инфицированные", en: "Exposed" },
  I: { ru: "Инфицированные", en: "Infectious" },
  R: { ru: "Выздоровевшие", en: "Recovered" },
  D: { ru: "Умершие", en: "Deceased" },
  A: { ru: "Асимптоматические", en: "Asymptomatic" },
  H: { ru: "Госпитализированные", en: "Hospitalized" },
  Q: { ru: "Карантин", en: "Quarantined" },
  V: { ru: "Вакцинированные", en: "Vaccinated" },
  C: { ru: "Карциномные/контакты", en: "Carriers" },
  M: { ru: "Материнский иммунитет", en: "Maternal immunity" },
  J: { ru: "Изолированные", en: "Isolated" },
};

// Названия известных параметров (латинские алиасы и греческие буквы)
const PARAMETER_DICT: Record<string, TermLabel> = {
  beta: { ru: "Коэффициент заражения", en: "Transmission rate" },
  "\u03B2": { ru: "Коэффициент заражения", en: "Transmission rate" },
  gamma: { ru: "Коэффициент выздоровления", en: "Recovery rate" },
  "\u03B3": { ru: "Коэффициент выздоровления", en: "Recovery rate" },
  sigma: { ru: "Коэффициент инкубации", en: "Incubation rate" },
  "\u03C3": { ru: "Коэффициент инкубации", en: "Incubation rate" },
  mu: { ru: "Естественная смертность/рождаемость", en: "Natural mortality/birth" },
  "\u03BC": { ru: "Естественная смертность/рождаемость", en: "Natural mortality/birth" },
  nu: { ru: "Коэффициент потери иммунитета", en: "Loss of immunity" },
  "\u03BD": { ru: "Коэффициент потери иммунитета", en: "Loss of immunity" },
  alpha: { ru: "Коэффициент смертности", en: "Disease-induced mortality" },
  "\u03B1": { ru: "Коэффициент смертности", en: "Disease-induced mortality" },
  delta: { ru: "Коэффициент карантина/изоляции", en: "Quarantine/isolation" },
  "\u03B4": { ru: "Коэффициент карантина/изоляции", en: "Quarantine/isolation" },
  epsilon: { ru: "Коэффициент госпитализации", en: "Hospitalization" },
  "\u03B5": { ru: "Коэффициент госпитализации", en: "Hospitalization" },
  lambda: { ru: "Коэффициент вакцинации", en: "Vaccination rate" },
  "\u03BB": { ru: "Коэффициент вакцинации", en: "Vaccination rate" },
  rho: { ru: "Коэффициент контактов", en: "Contact rate" },
  "\u03C1": { ru: "Коэффициент контактов", en: "Contact rate" },
};

// Добирает названия из словаря для символов, встречающихся в тексте ОДУ.
// Пользовательские названия (base) не перезаписываются.
export function mergeTermLabels(rawText: string, base: LabelsMap): LabelsMap {
  const merged: LabelsMap = { ...base };

  // Компартменты: dX/dt, X' =, ∂X/∂t
  const compRe = /d([A-Za-z])\/dt|([A-Za-z])\s*'=|∂([A-Za-z])\/∂t/gi;
  for (const m of rawText.matchAll(compRe)) {
    const name = m[1] || m[2] || m[3];
    if (!name || name === "N" || name === "n") continue;
    if (COMPARTMENT_DICT[name] && !merged[name]?.ru && !merged[name]?.en) {
      merged[name] = { ...COMPARTMENT_DICT[name] };
    }
  }

  // Параметры: все латинские/греческие токены, которых ещё нет в карте
  const tokens = rawText.match(/[A-Za-zΑ-Ωα-ω]+/g) || [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    if (token === "N" || token === "n") continue;
    if (PARAMETER_DICT[token] && !merged[token]?.ru && !merged[token]?.en) {
      merged[token] = { ...PARAMETER_DICT[token] };
    }
  }

  return merged;
}

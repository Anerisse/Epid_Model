// ============================================================
// components/model-editor-dialog.tsx — окно редактирования модели:
// название, текст системы ОДУ, пользовательские названия
// компартментов и параметров (русский и английский варианты),
// допущения модели и зафиксированные значения параметров.
//
// Открывается по клику на модель в списке сохранённых и по
// карандашику в карточке статуса модели. Компартменты, параметры
// и подсказки по допущениям подбираются разбором текущего текста
// ОДУ (сервер, /api/parse); правки попадают в БД только по
// кнопке «Сохранить в базу» или в рабочую модель — «В редактор модели».
// Секции сворачиваются и по умолчанию свёрнуты.
// ============================================================
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Loader2, Pencil, Save, Upload, X } from "lucide-react";
import {
  api,
  type AssumptionCheck,
  type AssumptionsState,
  type LabelsMap,
  type ModelParameters,
  type ModelStructure,
} from "../lib/api";
import { useModel } from "../lib/model-context";
import { cn } from "../lib/utils";
import { ModelAssumptions } from "./model-assumptions";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

// Что редактируем: запись БД (id) либо черновик текущей модели (id = null)
export interface EditTarget {
  id: number | null;
  name: string;
  raw_text: string;
  labels: LabelsMap;
  /** Допущения сохранённой модели — переносятся обратно в рабочую модель */
  assumptions: AssumptionsState | null;
  /** Зафиксированные параметры модели (значения + метаданные подбора) */
  parameters: ModelParameters | null;
}

interface ModelEditorDialogProps {
  target: EditTarget | null;
  onClose: () => void;
}

// Раскрывающаяся секция редактора: единый стиль, по умолчанию свёрнута
function Section({
  title,
  children,
  defaultOpen = false,
  hint,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  hint?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg border border-slate-800 bg-ink-900/30 [.light_&]:border-slate-200 [.light_&]:bg-slate-50/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800/40 [.light_&]:text-slate-300 [.light_&]:hover:bg-slate-900/70 [.light_&]:hover:text-slate-300"
        aria-expanded={open}
      >
        <ChevronDown
          className={cn("size-4 shrink-0 text-slate-400 transition-transform [.light_&]:text-slate-400", !open && "-rotate-90")}
        />
        <span className="flex-1">{title}</span>
        {hint && (
          <span className="text-[11px] font-normal text-slate-500 [.light_&]:text-slate-400">{hint}</span>
        )}
      </button>
      {open && (
        <div className="border-t border-slate-800 px-3 py-3 [.light_&]:border-slate-200">{children}</div>
      )}
    </div>
  );
}

export function ModelEditorDialog({ target, onClose }: ModelEditorDialogProps) {
  const {
    save,
    updateModel,
    load,
    setName: applyName,
    setText: applyText,
    setLabels: applyLabels,
    setAssumptions: applyAssumptions,
    setParameters: applyParameters,
  } = useModel();
  const [name, setNameLocal] = useState("");
  const [rawText, setRawText] = useState("");
  const [labels, setLabelsLocal] = useState<LabelsMap>({});
  const [structure, setStructure] = useState<ModelStructure | null>(null);
  // Допущения и параметры редактируются/хранятся локально: в БД (или в
  // рабочую модель) они попадают по кнопкам снизу
  const [assumptions, setAssumptionsLocal] = useState<AssumptionsState>({ items: {}, notes: "" });
  const [assumptionChecks, setAssumptionChecks] = useState<AssumptionCheck[]>([]);
  const [parameters, setParametersLocal] = useState<ModelParameters | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // При открытии окна подставляем данные редактируемой модели
  useEffect(() => {
    if (!target) return;
    setNameLocal(target.name);
    setRawText(target.raw_text);
    setLabelsLocal(target.labels ?? {});
    setAssumptionsLocal(target.assumptions ?? { items: {}, notes: "" });
    setParametersLocal(target.parameters ?? null);
    setError(null);
    setParseError(null);
  }, [target]);

  // Разбор текста ОДУ с дебаунсом — чтобы показать компартменты,
  // параметры и подсказки по допущениям
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!rawText.trim()) {
      setStructure(null);
      setAssumptionChecks([]);
      setParseError(null);
      return;
    }
    timer.current = setTimeout(() => {
      api
        .parse(rawText)
        .then((res) => {
          if (res.ok && res.structure) {
            setStructure(res.structure);
            setAssumptionChecks(res.assumptions ?? []);
            setParseError(null);
          } else {
            setStructure(null);
            setAssumptionChecks([]);
            setParseError(res.error ?? "Не удалось разобрать систему ОДУ");
          }
        })
        .catch((err) => {
          setStructure(null);
          setAssumptionChecks([]);
          setParseError(err instanceof Error ? err.message : String(err));
        });
    }, 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [rawText]);

  // Закрытие по Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Списки терминов по группам: сначала компартменты, затем коэффициенты
  const compartments = useMemo(() => {
    if (!structure) return [] as string[];
    return structure.compartments.map((c) => c.name);
  }, [structure]);

  const coeffs = useMemo(() => {
    if (!structure) return [] as string[];
    const compSet = new Set(compartments);
    // N — численность популяции, обычно название не требуется
    return structure.parameters.filter((p) => !compSet.has(p) && p !== "N" && p !== "n");
  }, [structure, compartments]);

  const hasTerms = compartments.length > 0 || coeffs.length > 0;
  const paramEntries = useMemo(
    () => (parameters?.values ? Object.entries(parameters.values) : []),
    [parameters],
  );

  if (!target) return null;

  // Изменение названия одного термина (пустая строка — названия нет)
  const setLabel = (symbol: string, key: "ru" | "en", value: string) => {
    setLabelsLocal((prev) => {
      const next: LabelsMap = { ...prev };
      const current = next[symbol] ?? { ru: "", en: "" };
      const updated = { ...current, [key]: value };
      if (!updated.ru && !updated.en) delete next[symbol];
      else next[symbol] = updated;
      return next;
    });
  };

  // Сохранение: новая модель — создаётся, существующая — обновляется
  const handleSave = async () => {
    setBusy(true);
    setError(null);
    try {
      const message = target.id
        ? await updateModel(target.id, {
            name,
            raw_text: rawText,
            labels,
            assumptions,
            parameters: parameters ?? null,
          })
        : await save({ name, raw_text: rawText, labels, assumptions, parameters: parameters ?? null });
      if (message) {
        setError(message);
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  // Перенос содержимого окна в рабочую модель (без записи в БД)
  const handleLoad = () => {
    if (target.id) {
      load({
        id: target.id,
        name,
        raw_text: rawText,
        structure: null,
        labels,
        assumptions,
        parameters,
        created_at: "",
        updated_at: "",
      });
    } else {
      // Черновик: модель ещё не в БД — обновляем только рабочее состояние
      applyName(name);
      applyText(rawText);
      applyLabels(labels);
      applyAssumptions(assumptions);
      applyParameters(parameters);
    }
    onClose();
  };

  return createPortal(
    // Затемнение на весь экран и окно ниже шапки. Портал в document.body
    // нужен, чтобы окно не обрезалось шапкой: у неё backdrop-blur создаёт
    // собственный контекст наложения для position: fixed.
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/70 px-4 pb-4 pt-20 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className="surface-float flex max-h-[calc(100dvh-6rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-ink-900"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Шапка окна */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Pencil className="size-4 text-emerald-300" />
              Редактор модели
            </h2>
            <p className="truncate text-[11px] text-slate-400 [.light_&]:text-slate-300">
              {target.id ? `Модель #${target.id} в базе` : "Новая модель — будет сохранена в базу"} · названия
              терминов видны в схеме и в отчётах
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть редактор">
            <X className="size-4" />
          </Button>
        </div>

        {/* Содержимое: основные поля всегда видны, детали — в сворачиваемых секциях */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-name">Название модели</Label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setNameLocal(e.target.value)}
              placeholder="Например: SEIR с естественной смертностью"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-ode">Текст системы ОДУ</Label>
            <Textarea
              id="edit-ode"
              rows={7}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              className="text-xs"
              placeholder={"dS/dt = -β*S*I/N\ndE/dt = β*S*I/N - σ*E\ndI/dt = σ*E - γ*I\ndR/dt = γ*I"}
            />
            {parseError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
                {parseError}
              </p>
            )}
          </div>

          {/* Названия терминов (свёрнуто по умолчанию) */}
          <Section title="Названия терминов" hint={hasTerms ? `${compartments.length + coeffs.length} шт.` : undefined}>
            {!hasTerms ? (
              <p className="rounded-lg border border-dashed border-slate-700 px-3 py-3 text-xs text-slate-400 [.light_&]:border-slate-300 [.light_&]:text-slate-300">
                {parseError
                  ? "Исправьте систему ОДУ — список терминов появится автоматически."
                  : "Введите систему ОДУ — компартменты и параметры будут распознаны."}
              </p>
            ) : (
              <div className="space-y-4">
                {compartments.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 [.light_&]:text-slate-400">
                      Компартменты
                    </p>
                    <div className="overflow-hidden rounded-lg border border-slate-800 [.light_&]:border-slate-200">
                      <div className="grid grid-cols-[56px_1fr_1fr] gap-2 bg-slate-800/40 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 [.light_&]:bg-slate-900 [.light_&]:text-slate-400">
                        <span>Символ</span>
                        <span>Русский</span>
                        <span>Английский</span>
                      </div>
                      {compartments.map((symbol) => (
                        <div
                          key={symbol}
                          className="grid grid-cols-[56px_1fr_1fr] items-center gap-2 border-t border-slate-800 px-2 py-1.5 [.light_&]:border-slate-200"
                        >
                          <span className="inline-flex w-fit items-center rounded-md border border-slate-700 bg-ink-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-100 [.light_&]:border-slate-300 [.light_&]:bg-white [.light_&]:text-slate-200">
                            {symbol}
                          </span>
                          <Input
                            value={labels[symbol]?.ru ?? ""}
                            onChange={(e) => setLabel(symbol, "ru", e.target.value)}
                            placeholder="Название"
                            className="h-8 text-xs"
                          />
                          <Input
                            value={labels[symbol]?.en ?? ""}
                            onChange={(e) => setLabel(symbol, "en", e.target.value)}
                            placeholder="Name"
                            className="h-8 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {coeffs.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 [.light_&]:text-slate-400">
                      Коэффициенты
                    </p>
                    <div className="overflow-hidden rounded-lg border border-slate-800 [.light_&]:border-slate-200">
                      <div className="grid grid-cols-[56px_1fr_1fr] gap-2 bg-slate-800/40 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 [.light_&]:bg-slate-900 [.light_&]:text-slate-400">
                        <span>Символ</span>
                        <span>Русский</span>
                        <span>Английский</span>
                      </div>
                      {coeffs.map((symbol) => (
                        <div
                          key={symbol}
                          className="grid grid-cols-[56px_1fr_1fr] items-center gap-2 border-t border-slate-800 px-2 py-1.5 [.light_&]:border-slate-200"
                        >
                          <span className="inline-flex w-fit items-center rounded-md border border-slate-700 bg-ink-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-100 [.light_&]:border-slate-300 [.light_&]:bg-white [.light_&]:text-slate-200">
                            {symbol}
                          </span>
                          <Input
                            value={labels[symbol]?.ru ?? ""}
                            onChange={(e) => setLabel(symbol, "ru", e.target.value)}
                            placeholder="Название"
                            className="h-8 text-xs"
                          />
                          <Input
                            value={labels[symbol]?.en ?? ""}
                            onChange={(e) => setLabel(symbol, "en", e.target.value)}
                            placeholder="Name"
                            className="h-8 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-400 [.light_&]:text-slate-400">
                      Численность популяции N — общая величина, её название обычно не задают.
                    </p>
                  </div>
                )}
              </div>
            )}
          </Section>

          {/* Допущения модели (свёрнуто по умолчанию) */}
          <Section title="Допущения модели">
            <ModelAssumptions
              checks={assumptionChecks}
              value={assumptions}
              onChange={setAssumptionsLocal}
              idPrefix="edit-assumption"
              embedded
              className="h-auto"
            />
          </Section>

          {/* Значения параметров (свёрнуто по умолчанию) */}
          <Section title="Значения параметров" hint={paramEntries.length ? `${paramEntries.length} шт.` : "нет"}>
            {paramEntries.length === 0 ? (
              <p className="text-xs text-slate-400 [.light_&]:text-slate-300">
                Зафиксированных параметров нет. Выполните подбор в разделе «Параметризация» и нажмите
                «Зафиксировать параметры», чтобы сохранить значения в модель.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="overflow-hidden rounded-lg border border-slate-800 [.light_&]:border-slate-200">
                  <div className="grid grid-cols-[80px_1fr] gap-2 bg-slate-800/40 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 [.light_&]:bg-slate-900 [.light_&]:text-slate-400">
                    <span>Параметр</span>
                    <span>Значение</span>
                  </div>
                  {paramEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="grid grid-cols-[80px_1fr] items-center gap-2 border-t border-slate-800 px-2 py-1.5 text-xs [.light_&]:border-slate-200"
                    >
                      <span className="font-semibold text-slate-200 [.light_&]:text-slate-200">{k}</span>
                      <span className="text-slate-300 [.light_&]:text-slate-400">
                        {Number(v).toPrecision(6).replace(/\.?0+$/, (m) => (m.startsWith(".") ? "" : m))}
                      </span>
                    </div>
                  ))}
                </div>
                {parameters?.meta && (
                  <p className="text-[11px] text-slate-400 [.light_&]:text-slate-400">
                    Источник: {parameters.meta.source ?? "—"}
                    {parameters.meta.rmse != null ? ` · RMSE ${parameters.meta.rmse.toFixed(4)}` : ""}
                    {parameters.meta.r2 != null ? ` · R² ${parameters.meta.r2.toFixed(4)}` : ""}
                    {parameters.meta.target ? ` · цель ${parameters.meta.target}(t)` : ""}
                    {parameters.meta.saved_at ? ` · ${parameters.meta.saved_at.slice(0, 19).replace("T", " ")}` : ""}
                  </p>
                )}
              </div>
            )}
          </Section>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>

        {/* Подвал с действиями */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-800 px-4 py-3">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Отмена
          </Button>
          <Button variant="secondary" size="sm" onClick={handleLoad}>
            <Upload className="size-3.5" /> В редактор модели
          </Button>
          <Button size="sm" onClick={handleSave} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            Сохранить в базу
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ============================================================
// lib/model-context.tsx — общее состояние модели на клиенте.
// Текст ОДУ, название и результат разбора (структура, пресеты
// ползунков, раскладка блок-схемы) живут здесь: разделы
// «Модель», «Симуляция» и «Параметризация» работают с одной
// моделью, как было в legacy-интерфейсе.
// Разбор (POST /api/parse) выполняется на сервере с дебаунсом.
// ============================================================
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, type AssumptionCheck, type AssumptionsState, type DiagramLayout, type FitResponse, type LabelsMap, type ModelParameters, type ModelRecord, type ModelStructure, type ParamPreset, type VerifyResponse } from "./api";
import { mergeTermLabels } from "./term-dictionary";

// Текст SIR по умолчанию, если в базе ещё нет ни одной модели
const DEFAULT_MODEL_TEXT = [
  "dS/dt = -β*S*I/N",
  "dE/dt = β*S*I/N - σ*E",
  "dI/dt = σ*E - γ*I",
  "dR/dt = γ*I",
].join("\n");

// Пустые допущения — для новой модели или записи без них
function emptyAssumptions(): AssumptionsState {
  return { items: {}, notes: "" };
}

// Черновик параметризации: введённые данные и настройки подбора.
// Хранится в контексте, чтобы не теряться при переключении вкладок.
export interface ParamDraft {
  dataText: string;
  method: string;
  free: string[];
  fixed: Record<string, number>;
  N: number;
  result: FitResponse | null;
  trueParams: Record<string, number> | null;
}

// Черновик параметризации по умолчанию (пустые данные, базовый метод)
export function defaultParamDraft(): ParamDraft {
  return {
    dataText: "",
    method: "least-squares",
    free: ["β", "γ"],
    fixed: {},
    N: 10000,
    result: null,
    trueParams: null,
  };
}

// Черновик верификации: настройки, введённые данные и результат расчёта.
// Хранится в контексте, чтобы не теряться при переключении вкладок.
export interface VerifyDraft {
  target: string;
  dataText: string;
  holdoutPct: number;
  cvFolds: number;
  horizon: number;
  result: VerifyResponse | null;
}

// Черновик верификации по умолчанию
export function defaultVerifyDraft(): VerifyDraft {
  return {
    target: "I",
    dataText: "",
    holdoutPct: 20,
    cvFolds: 5,
    horizon: 120,
    result: null,
  };
}

interface ModelContextValue {
  text: string;
  name: string;
  structure: ModelStructure | null;
  presets: Record<string, ParamPreset> | null;
  diagram: DiagramLayout | null;
  parseError: string | null;
  models: ModelRecord[];
  /** Результат последней оценки параметров — для статуса модели в шапке */
  fitResult: FitResponse | null;
  /** Пользовательские названия терминов: символ → { ru, en } */
  labels: LabelsMap;
  /** Автоматические подсказки-допущения из разбора уравнений */
  assumptionChecks: AssumptionCheck[];
  /** Подтверждённые галочки и свободные заметки исследователя */
  assumptions: AssumptionsState;
  /** Зафиксированные значения параметров сохранённой модели */
  parameters: ModelParameters | null;
  /** Черновик параметризации (данные, настройки, результат) — не теряется при смене вкладок */
  paramDraft: ParamDraft;
  /** Черновик верификации (данные, настройки, результат) — не теряется при смене вкладок */
  verifyDraft: VerifyDraft;
  /** id модели в БД, если текущая модель уже сохранена (иначе null) */
  currentId: number | null;
  setText: (t: string) => void;
  setName: (n: string) => void;
  setLabels: (l: LabelsMap) => void;
  setFitResult: (r: FitResponse | null) => void;
  setAssumptions: (a: AssumptionsState) => void;
  setParameters: (p: ModelParameters | null) => void;
  setParamDraft: (d: ParamDraft | ((prev: ParamDraft) => ParamDraft)) => void;
  setVerifyDraft: (d: VerifyDraft | ((prev: VerifyDraft) => VerifyDraft)) => void;
  refresh: () => void;
  /**
   * Сохраняет модель: без аргументов обновляет текущую (если она уже
   * сохранена) либо создаёт новую; с аргументами — всегда создаёт запись.
   */
  save: (opts?: {
    name?: string;
    raw_text?: string;
    labels?: LabelsMap;
    assumptions?: AssumptionsState;
    parameters?: ModelParameters | null;
  }) => Promise<string | null>;
  /** Обновляет сохранённую модель (название, уравнение, названия терминов, допущения, параметры) */
  updateModel: (
    id: number,
    patch: {
      name?: string;
      raw_text?: string;
      labels?: LabelsMap;
      assumptions?: AssumptionsState;
      parameters?: ModelParameters | null;
    },
  ) => Promise<string | null>;
  remove: (id: number) => Promise<void>;
  load: (m: ModelRecord) => void;
  loading: boolean;
}

const ModelContext = createContext<ModelContextValue | null>(null);

export function useModel(): ModelContextValue {
  const ctx = useContext(ModelContext);
  if (!ctx) throw new Error("useModel должен использоваться внутри ModelProvider");
  return ctx;
}

export function ModelProvider({ children }: { children: ReactNode }) {
  const [text, _setText] = useState("");
  const [name, setName] = useState("");
  const [structure, setStructure] = useState<ModelStructure | null>(null);
  const [presets, setPresets] = useState<Record<string, ParamPreset> | null>(null);
  const [diagram, setDiagram] = useState<DiagramLayout | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelRecord[]>([]);
  // Черновики этапов — переживают смену вкладок в рамках одной модели
  const [paramDraft, setParamDraft] = useState<ParamDraft>(defaultParamDraft());
  const [verifyDraft, setVerifyDraft] = useState<VerifyDraft>(defaultVerifyDraft());
  const [labels, setLabels] = useState<LabelsMap>({});
  const [assumptionChecks, setAssumptionChecks] = useState<AssumptionCheck[]>([]);
  const [assumptions, setAssumptionsState] = useState<AssumptionsState>(emptyAssumptions);
  const [parameters, setParameters] = useState<ModelParameters | null>(null);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const assumptionsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Совместимость: результат подбора и его сеттер, привязанные к черновику.
  // Новая подгонка делает прежний отчёт верификации неактуальным.
  const fitResult = paramDraft.result;
  const setFitResult = useCallback((r: FitResponse | null) => {
    setParamDraft((prev) => ({ ...prev, result: r }));
    setVerifyDraft((prev) => ({ ...prev, result: null }));
  }, []);

  // При смене текста модели сбрасываем черновики/результаты этапов
  const setText = useCallback((t: string) => {
    setParamDraft(defaultParamDraft());
    setVerifyDraft(defaultVerifyDraft());
    _setText(t);
  }, []);

  // Загрузка списка моделей при старте; если модели есть — открываем
  // последнюю сохранённую, как в legacy-интерфейсе
  useEffect(() => {
    let alive = true;
    api.models
      .list()
      .then((list) => {
        if (!alive) return;
        setModels(list);
        const last = list[0];
        if (!last) {
          _setText((prev) => prev || DEFAULT_MODEL_TEXT);
          return;
        }
        _setText((prev) => prev || last.raw_text);
        setName((prev) => prev || last.name);
        // Подтягиваем названия терминов, допущения и параметры последней модели
        setLabels(last.labels ?? {});
        setCurrentId(last.id);
        setAssumptionsState(last.assumptions ?? emptyAssumptions());
        setParameters(last.parameters ?? null);
      })
      .catch(() => setModels([]))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  // Разбор текста на сервере с дебаунсом (300 мс). Номер запроса не даёт
  // старому ответу перезаписать структуру свежего текста.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parseSeq = useRef(0);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const requestId = ++parseSeq.current;
    if (!text.trim()) {
      setStructure(null);
      setDiagram(null);
      setParseError(null);
      setAssumptionChecks([]);
      return;
    }
    timer.current = setTimeout(() => {
      api
        .parse(text)
        .then((res) => {
          if (requestId !== parseSeq.current) return;
          if (res.ok && res.structure && res.diagram && res.presets) {
            setStructure(res.structure);
            setDiagram(res.diagram);
            setPresets(res.presets);
            setAssumptionChecks(res.assumptions ?? []);
            setParseError(null);
          } else {
            setStructure(null);
            setDiagram(null);
            setAssumptionChecks([]);
            setParseError(res.error || "Не удалось разобрать модель");
          }
        })
        .catch((err) => {
          if (requestId !== parseSeq.current) return;
          setStructure(null);
          setDiagram(null);
          setAssumptionChecks([]);
          setParseError(err instanceof Error ? err.message : String(err));
        });
    }, 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      parseSeq.current++;
    };
  }, [text]);

  const refresh = useCallback(() => {
    api.models
      .list()
      .then(setModels)
      .catch(() => setModels([]));
  }, []);

  // Изменение допущений: держим в контексте сразу, а для сохранённой
  // модели тихо записываем в БД (с дебаунсом, чтобы не писать на каждый
  // символ в свободном поле).
  const setAssumptions = useCallback(
    (next: AssumptionsState) => {
      setAssumptionsState(next);
      if (currentId === null) return;
      // Пишем в БД только если в редакторе тот же текст, что сохранён:
      // иначе подсказки относятся к новой (ещё не сохранённой) модели и
      // запись испортила бы старую.
      const saved = models.find((m) => m.id === currentId);
      if (!saved || saved.raw_text !== text.trim()) return;
      if (assumptionsTimer.current) clearTimeout(assumptionsTimer.current);
      assumptionsTimer.current = setTimeout(() => {
        api.models
          .update(currentId, { assumptions: next })
          .then((updated) => {
            setModels((prev) => prev.map((m) => (m.id === currentId ? updated : m)));
          })
          .catch(() => {
            // Не мешаем работе: при следующем сохранении данные уйдут снова
          });
      }, 600);
    },
    [currentId, models, text],
  );

  // Обновление сохранённой модели: название, уравнение, названия терминов, допущения, параметры
  const updateModel = useCallback(
    async (
      id: number,
      patch: {
        name?: string;
        raw_text?: string;
        labels?: LabelsMap;
        assumptions?: AssumptionsState;
        parameters?: ModelParameters | null;
      },
    ): Promise<string | null> => {
      try {
        let patchToSend = patch;
        if (patch.labels || patch.raw_text !== undefined) {
          const srcText = patch.raw_text !== undefined ? patch.raw_text : text;
          const base = patch.labels ?? labels;
          patchToSend = { ...patch, labels: mergeTermLabels(srcText, base) };
        }
        const updated = await api.models.update(id, patchToSend);
        setModels((prev) => prev.map((m) => (m.id === id ? updated : m)));
        if (id === currentId) {
          if (patch.name !== undefined) setName(updated.name);
          // Текст меняем только при реальном изменении: setText сбрасывает
          // черновики этапов (результаты подгонки и верификации).
          if (patch.raw_text !== undefined && patch.raw_text !== text) setText(updated.raw_text);
          if (patchToSend.labels !== undefined) setLabels(updated.labels ?? patchToSend.labels);
          if (patch.assumptions !== undefined) {
            if (assumptionsTimer.current) clearTimeout(assumptionsTimer.current);
            setAssumptionsState(updated.assumptions ?? patch.assumptions);
          }
          if (patch.parameters !== undefined) setParameters(updated.parameters ?? null);
        }
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    [currentId, text, labels],
  );

  const save = useCallback(
    async (opts?: {
      name?: string;
      raw_text?: string;
      labels?: LabelsMap;
      assumptions?: AssumptionsState;
      parameters?: ModelParameters | null;
    }): Promise<string | null> => {
      const finalName = (opts?.name ?? name).trim();
      const finalText = opts?.raw_text ?? text;
      const finalAssumptions = opts?.assumptions ?? assumptions;
      const finalParameters = opts?.parameters ?? null;
      // Добираем названия из словаря для известных символов
      const finalLabels = mergeTermLabels(finalText, opts?.labels ?? labels);
      if (!finalName || !finalText.trim()) return "Введите название и текст системы ОДУ";

      // Без opts — это кнопка «Сохранить»: обновляем уже сохранённую
      // модель, чтобы не плодить дубликаты. С opts — явное создание новой
      // записи (окно редактора для ещё не сохранённой модели).
      if (!opts && currentId !== null) {
        return updateModel(currentId, {
          name: finalName,
          raw_text: finalText,
          labels: finalLabels,
          assumptions: finalAssumptions,
        });
      }

      try {
        const created = await api.models.create(finalName, finalText, finalLabels, finalAssumptions, finalParameters ?? undefined);
        setModels((prev) => [created, ...prev]);
        setCurrentId(created.id);
        setName(created.name);
        setText(created.raw_text);
        setLabels(created.labels ?? {});
        setAssumptionsState(created.assumptions ?? finalAssumptions);
        setParameters(created.parameters ?? finalParameters ?? null);
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    [name, text, labels, assumptions, parameters, currentId, updateModel],
  );

  const remove = useCallback(
    async (id: number) => {
      try {
        await api.models.remove(id);
        setModels((prev) => prev.filter((m) => m.id !== id));
      } catch {
        // ошибка удаления — просто обновляем список
        refresh();
      }
    },
    [refresh],
  );

  const load = useCallback((m: ModelRecord) => {
    // Сбрасываем отложенную запись допущений прежней модели, иначе она
    // перезапишет только что загруженные данные.
    if (assumptionsTimer.current) clearTimeout(assumptionsTimer.current);
    setName(m.name);
    _setText(m.raw_text);
    setParamDraft(defaultParamDraft());
    setVerifyDraft(defaultVerifyDraft());
    setLabels(m.labels ?? {});
    setAssumptionsState(m.assumptions ?? emptyAssumptions());
    setParameters(m.parameters ?? null);
    setCurrentId(m.id);
  }, []);

  return (
    <ModelContext.Provider
      value={{
        text,
        name,
        structure,
        presets,
        diagram,
        parseError,
        models,
        fitResult,
        labels,
        assumptionChecks,
        assumptions,
        parameters,
        paramDraft,
        verifyDraft,
        currentId,
        setText,
        setName,
        setLabels,
        setFitResult,
        setAssumptions,
        setParameters,
        setParamDraft,
        setVerifyDraft,
        refresh,
        save,
        updateModel,
        remove,
        load,
        loading,
      }}
    >
      {children}
    </ModelContext.Provider>
  );
}
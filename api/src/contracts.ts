/**
 * Контракт REST API: типы ответов, общие для NestJS (api/) и экрана мастера (frontend/).
 * Только типы, без зависимостей от Nest и Prisma — фронт импортирует этот файл через `import type`.
 */
import type { ShiftReport, Stop } from "./domain/oee";

export type { HourRow, ShiftReport, SlowSeries, Stop, StopMessage, StopNote } from "./domain/oee";

// ------------------------------------------------------------ вход
/** Роли: admin — всё, manager — начальник цеха, master — мастер смены, viewer — просмотр. */
export type Role = "admin" | "manager" | "master" | "viewer";

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
  title: string;
}

/** Пользователь в разделе администратора. */
export interface UserItem extends AuthUser {
  created_at: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  user: AuthUser;
}

export interface AuthMe {
  authenticated: boolean;
  auth_required: boolean;
  /** можно ли зарегистрироваться самому (получите роль viewer) */
  registration_open: boolean;
  /** роли, в которые можно переключиться без пароля (DEMO_ROLE_SWITCH); пусто — переключатель выключен */
  demo_roles: Role[];
  user: AuthUser | null;
}

/** Вклад слова в решение CatBoost (значение Шепли). */
export interface ExplainToken {
  token: string;
  weight: number;
}

export type Category = "поломка" | "переналадка" | "ожидание сырья" | "иное";

/** Основание вывода ИИ по одной записи: её номер и дословные фразы из текста. */
export interface Evidence {
  source: "message" | "note";
  record_id: string | null;
  label: string | null; // вывод модели по этой записи
  quotes: string[];
}

/** Ответ ML-сервиса по остановке. */
export interface Prediction {
  category: string;
  confidence: number;
  explanation: string;
  question?: string;
  conflict: boolean;
  needs_review: boolean;
  by_source?: Record<string, { label: string; p: number }>;
  evidence: Evidence[];
  /** SHAP-слова по каждой записи: { message: [...], note: [...] } */
  explain_tokens?: Partial<Record<"message" | "note", ExplainToken[]>>;
  engine: string;
  engine_key?: string;
}

export interface Decision {
  shift_key: string;
  stop_id: string;
  category: string;
  model_category: string | null;
  master: string | null;
  comment: string | null;
  decided_at: string;
}

export interface ReportStop extends Stop {
  model: Prediction;
  decision: Decision | null;
  final_category: string;
  status: "подтверждено мастером" | "требует проверки" | "модель";
}

export interface Report extends Omit<ShiftReport, "stops"> {
  stops: ReportStop[];
  minutes_by_reason: Record<string, number>;
}

export interface ShiftListItem {
  key: string;
  machine_id: string;
  shift_id: string;
  product: string;
  date: string;
  source: string;
  oee: number;
  /** false — данные неполные (потеря связи, ОТК не по всей смене): OEE смены не определён */
  oee_defined: boolean;
  availability: number;
  performance: number;
  quality: number;
  good: number;
  target_good: number;
  shortfall: number;
  stop_min: number;
  coverage: number;
  warnings: number;
}

export interface Config {
  categories: Category[];
  ml_available: boolean;
  data_dir: string;
  feedback: number;
}

export interface Summary {
  headline: string;
  bullets: string[];
  actions: string[];
  questions: string[];
  engine: string;
  losses?: Record<string, number>;
}

export interface ImportResult {
  saved: string[];
  new_shifts: string[];
  total: number;
}

/** Событие эмулятора / станка (POST /api/live/events). */
export interface LiveEvent {
  id?: number;
  type: "shift_start" | "shift_end" | "state_start" | "state_end" | "cycle" | "message" | "note" | "quality" | string;
  time: string;
  machine_id?: string;
  shift_id?: string;
  [field: string]: any;
}

export interface LiveStop extends Stop {
  model: Pick<Prediction, "category" | "confidence" | "explanation" | "needs_review" | "evidence"> & {
    conflict?: boolean;
  };
  final_category: string;
}

export interface LiveReport extends Omit<ShiftReport, "stops"> {
  stops: LiveStop[];
  minutes_by_reason: Record<string, number>;
}

/** Цикл живого станка с параметрами процесса. */
export interface ProcessCycle {
  cycle_no: number;
  time: string;
  duration_s: number;
  produced: number;
  /** брак по автоотбраковке; null — контроллер его не сообщает */
  rejected: number | null;
  params: Record<string, number>;
}

/** Параметры процесса живого станка: нормы от контроллера и последние циклы. */
export interface LiveProcess {
  norms: Record<string, number>;
  recent: ProcessCycle[];
}

export type LiveState =
  | { run_id: string; ready: false; events: []; last_id: 0 }
  | {
      run_id: string;
      ready: true;
      finished: boolean;
      now: string;
      event_count: number;
      events: LiveEvent[];
      last_id: number;
      report: LiveReport;
      /** есть, только если станок шлёт параметры процесса (плата ESP32, реальный контроллер) */
      process?: LiveProcess;
    };

/** Ошибка NestJS: { statusCode, message, error }. */
export interface ApiError {
  statusCode: number;
  message: string | string[];
  error?: string;
}

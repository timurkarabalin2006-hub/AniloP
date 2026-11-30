/** Роли и пользователи — типы из контракта API. */
export type { AuthUser, Role, UserItem } from "../../api/src/contracts";
import type { AuthUser, Role } from "../../api/src/contracts";

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Администратор",
  manager: "Начальник цеха",
  master: "Мастер смены",
  viewer: "Просмотр",
};

/** Кто может подтверждать и исправлять причины остановок, запускать эмулятор. */
export const canEditRole = (role: Role | undefined) => role === "admin" || role === "manager" || role === "master";

export interface AuthMeResponse {
  authenticated: boolean;
  auth_required: boolean;
  registration_open: boolean;
  demo_roles?: Role[];
  user: AuthUser | null;
}

export interface ConfigResponse {
  categories: string[];
  data_dir: string;
  feedback: number;
}

export interface ShiftSummaryItem {
  key: string;
  machine_id: string;
  shift_id: string;
  product: string;
  date: string;
  source: string;
  oee: number;
  /** false — данные неполные (потеря связи, ОТК не по всей смене): OEE смены не определён */
  oee_defined?: boolean;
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

export interface StopMessage {
  record_id?: string;
  time?: string;
  text: string;
  code?: string;
  severity?: string;
}

/** Заметка мастера: интервал наблюдения [start, end) и текст. */
/** Серия замедленных циклов — тип из контракта API. */
export type { SlowSeries } from "../../api/src/contracts";
import type { SlowSeries } from "../../api/src/contracts";

export interface StopNote {
  record_id: string;
  start: string;
  end: string;
  comment: string;
  /** сколько минут заметка перекрывает остановку */
  overlap_min?: number;
}

export interface ExplainToken {
  token: string;
  weight: number;
}

/** Основание вывода по записи (номер записи и дословные фразы) — тип из контракта API. */
export type { Evidence } from "../../api/src/contracts";
import type { Evidence } from "../../api/src/contracts";

export interface StopModelPrediction {
  category: string;
  confidence: number;
  conflict: boolean;
  needs_review: boolean;
  explanation: string;
  question?: string | null;
  engine?: string;
  /** SHAP: вклад слов сообщения станка и заметки мастера в решение локальной модели */
  explain_tokens?: { message?: ExplainToken[]; note?: ExplainToken[] };
  /** На что опирается вывод: по каждой записи её номер (S01-A0) и фразы, которые подсвечиваются в тексте */
  evidence?: Evidence[];
}

export interface StopDecision {
  category: string;
  master?: string | null;
  comment?: string | null;
  decided_at?: string;
  model_category?: string;
}

export interface StopItem {
  record_id: string;
  start: string;
  end: string;
  minutes: number;
  message: StopMessage | null;
  note: StopNote | null;
  model: StopModelPrediction;
  decision: StopDecision | null;
  final_category: string;
  status: string;
}

export interface TimelineSegment {
  record_id: string;
  state: "RUN" | "STOP" | "BREAK" | "NO_SIGNAL" | string;
  start: string;
  end: string;
  left: number;
  width: number;
}

export interface HourRow {
  hour: string;
  start: string;
  end: string;
  run_min: number;
  stop_min: number;
  break_min: number;
  no_signal_min: number;
  produced: number;
  slow_cycles: number;
  target: number;
}

export interface ShiftReport {
  key: string;
  machine_id: string;
  shift_id: string;
  product: string;
  start: string;
  end: string;
  source: string;
  planned_min: number;
  run_min: number;
  stop_min: number;
  no_signal_min: number;
  break_min: number;
  data_coverage: number;
  /** почему OEE не определён; null — данные полные */
  oee_note?: string | null;
  produced: number;
  rejected: number;
  good: number;
  quality_scope: string;
  target_good: number;
  shortfall: number;
  theoretical_max: number;
  ideal_min: number;
  availability: number;
  performance: number;
  quality: number;
  oee: number;
  /** false — данные неполные (потеря связи, ОТК не по всей смене): OEE смены не определён */
  oee_defined?: boolean;
  cycles_count: number;
  cycles_produced: number;
  slow_cycles: number;
  slow_loss_min: number;
  warnings: string[];
  stops: StopItem[];
  timeline: TimelineSegment[];
  hourly?: HourRow[];
  /** серии замедленных циклов: станок работает, но медленнее нормы */
  slow_series?: SlowSeries[];
  minutes_by_reason: Record<string, number>;
}

export interface ShiftAiSummary {
  headline?: string;
  bullets?: string[];
  actions?: string[];
  questions?: string[];
  engine: string;
  /** потери выпуска в штуках: остановки, скорость, брак, нет данных */
  losses?: Record<string, number>;
}

export interface LiveEvent {
  id: number;
  type: string;
  time: string;
  state?: string;
  text?: string;
  comment?: string;
  machine_id?: string;
  product?: string;
  target_good?: number;
  start?: string;
  end?: string;
  produced?: number;
  rejected?: number;
}

/** Станок, подключённый по MQTT (плата ESP32 или контроллер), и его онлайн-сеанс. */
export interface LiveDevice {
  run_id: string;
  machine_id: string;
  online: boolean;
}

/** Параметры процесса живого станка — тип из контракта API. */
export type { LiveProcess, ProcessCycle } from "../../api/src/contracts";
import type { LiveProcess } from "../../api/src/contracts";

export interface LiveStateResponse {
  run_id: string;
  ready: boolean;
  finished?: boolean;
  now?: string;
  event_count?: number;
  events: LiveEvent[];
  last_id: number;
  report?: ShiftReport;
  /** есть, если станок шлёт параметры процесса (плата ESP32, реальный контроллер) */
  process?: LiveProcess;
}

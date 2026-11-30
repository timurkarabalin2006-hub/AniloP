// Доменная модель смены. Время — миллисекунды epoch; tz — смещение исходных данных в минутах
// (ответы API форматируются в том же местном времени, что и CSV кейса).

export type StateName = "RUN" | "STOP" | "BREAK" | "NO_SIGNAL";

export interface State {
  recordId: string;
  start: number;
  end: number;
  state: StateName | string;
}

export interface Message {
  recordId: string;
  time: number;
  text: string;
}

export interface Note {
  recordId: string;
  start: number;
  end: number;
  comment: string;
}

export interface Cycle {
  cycleNo: number;
  end: number;
  durationS: number;
  produced: number;
  /** брак цикла по автоотбраковке контроллера; в CSV кейса его нет */
  rejected?: number;
  /** параметры процесса на цикле: температуры, давление, подушка */
  params?: Record<string, number>;
}

export interface Shift {
  machineId: string;
  shiftId: string;
  product: string;
  start: number;
  end: number;
  tz: number;
  plannedSeconds: number;
  idealCycleS: number;
  activeCavities: number;
  targetGood: number;
  breaks: [number, number][];
  states: State[];
  messages: Message[];
  notes: Note[];
  cycles: Cycle[];
  qualityScope: string | null;
  produced: number | null;
  rejected: number | null;
  source: string;
  /** нормы параметров процесса от контроллера (hello платы); только у живого станка */
  processNorms?: Record<string, number>;
}

export const shiftKey = (s: { machineId: string; shiftId: string }) => `${s.machineId}/${s.shiftId}`;

export const CATEGORIES = ["поломка", "переналадка", "ожидание сырья", "иное"] as const;

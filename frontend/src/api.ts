import type {
  AskResponse,
  AuthMeResponse,
  AuthUser,
  ConfigResponse,
  LiveDevice,
  LiveStateResponse,
  Role,
  UserItem,
  ShiftAiSummary,
  ShiftReport,
  ShiftSummaryItem,
  StopDecision,
} from "./types";

const TOKEN_KEY = "anilop_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const err = await res.json();
      message = err.detail || message;
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

/** Скачивание файла с токеном (обычная ссылка не передаёт заголовок Authorization). */
export async function downloadFile(url: string, filename: string): Promise<void> {
  const token = getToken();
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).detail || message;
    } catch {
      // не JSON
    }
    throw new Error(message);
  }
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

export const api = {
  getConfig: () => request<ConfigResponse>("/api/config"),
  getMe: () => request<AuthMeResponse>("/api/auth/me"),
  login: (username: string, password: string) =>
    request<{ access_token: string; token_type: string; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  register: (username: string, password: string, title: string) =>
    request<{ access_token: string; token_type: string; user: AuthUser }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password, title }),
    }),
  /** Пользователи и роли — только администратор */
  listUsers: () => request<UserItem[]>("/api/users"),
  updateUser: (id: number, patch: { role?: Role; title?: string }) =>
    request<UserItem>(`/api/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteUser: (id: number) => request<{ ok: boolean }>(`/api/users/${id}`, { method: "DELETE" }),
  getShifts: () => request<ShiftSummaryItem[]>("/api/shifts"),
  getShift: (machineId: string, shiftId: string) =>
    request<ShiftReport>(`/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}`),
  getSummary: (machineId: string, shiftId: string) =>
    request<ShiftAiSummary>(`/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/summary`),
  askAi: (machineId: string, shiftId: string, question: string) =>
    request<AskResponse>(`/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/ask`, {
      method: "POST",
      body: JSON.stringify({ question }),
    }),
  saveDecision: (
    machineId: string,
    shiftId: string,
    stopId: string,
    payload: { category: string; master?: string; comment?: string },
  ) =>
    request<ShiftReport>(
      `/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/stops/${encodeURIComponent(stopId)}/decision`,
      { method: "POST", body: JSON.stringify(payload) },
    ),
  undoDecision: (machineId: string, shiftId: string, stopId: string) =>
    request<ShiftReport>(
      `/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/stops/${encodeURIComponent(stopId)}/decision`,
      { method: "DELETE" },
    ),
  getHistory: (machineId: string, shiftId: string, stopId: string) =>
    request<StopDecision[]>(
      `/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/stops/${encodeURIComponent(stopId)}/history`,
    ),
  reclassifyStop: (machineId: string, shiftId: string, stopId: string) =>
    request<ShiftReport>(
      `/api/shifts/${encodeURIComponent(machineId)}/${encodeURIComponent(shiftId)}/stops/${encodeURIComponent(stopId)}/reclassify`,
      { method: "POST" },
    ),
  importFiles: (files: FileList) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    return request<{ saved: string[]; new_shifts: string[]; total: number }>("/api/import", {
      method: "POST",
      body: fd,
    });
  },
  startLive: (shift: string, speed: number) =>
    request<{ run_id: string }>("/api/live/start", {
      method: "POST",
      body: JSON.stringify({ shift, speed }),
    }),
  pollLive: (runId: string, after: number) =>
    request<LiveStateResponse>(`/api/live/${encodeURIComponent(runId)}?after=${after}`),
  /** Станки, подключённые по MQTT */
  getDevices: () => request<LiveDevice[]>("/api/live/devices"),
  getDevice: (machineId: string) => request<LiveDevice>(`/api/live/device/${encodeURIComponent(machineId)}`),
};

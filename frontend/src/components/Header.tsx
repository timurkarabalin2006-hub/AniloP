import { useRef } from "react";
import { LogIn, LogOut, Moon, Radio, Sun, Upload } from "lucide-react";
import type { AuthUser, ConfigResponse, ShiftSummaryItem } from "../types";
import { dayText } from "../utils/format";

interface HeaderProps {
  route: "dashboard" | "live";
  onNavigate: (route: "dashboard" | "live") => void;
  shifts: ShiftSummaryItem[];
  selectedShiftKey: string;
  onSelectShift: (key: string) => void;
  onImport: (files: FileList) => void;
  config: ConfigResponse | null;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  route,
  onNavigate,
  shifts,
  selectedShiftKey,
  onSelectShift,
  onImport,
  config,
  theme,
  onToggleTheme,
  user,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const providerName = config?.provider === "anthropic" ? "Claude" : config?.provider === "openai" ? "OpenAI" : null;
  const canEdit = !user || user.role === "master";

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => onNavigate("dashboard")}
            className="text-lg font-semibold tracking-tight text-[var(--text)] transition-opacity hover:opacity-80"
          >
            Anilop
          </button>

          <nav className="flex items-center gap-1 rounded-full bg-[var(--surface)] p-1">
            <button
              type="button"
              onClick={() => onNavigate("dashboard")}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                route === "dashboard"
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              Разбор смены
            </button>
            <button
              type="button"
              onClick={() => onNavigate("live")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                route === "live"
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Онлайн со станка
            </button>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {route === "dashboard" && shifts.length > 0 && (
            <select
              aria-label="Выбор смены"
              value={selectedShiftKey}
              onChange={(e) => onSelectShift(e.target.value)}
              className="rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text)] border border-[var(--border)] cursor-pointer"
            >
              {shifts.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.shift_id} · {s.machine_id} · {dayText(s.date)}
                </option>
              ))}
            </select>
          )}

          {route === "dashboard" && canEdit && (
            <>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                Загрузить данные
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".csv,.zip"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onImport(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
            </>
          )}

          {config && (
            <span
              className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1.5 text-[11px] text-[var(--muted)]"
              title={config.llm_enabled ? `LLM: ${providerName} ${config.model}` : "Локальная ML-модель"}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  config.llm_enabled ? "bg-[var(--good)]" : "bg-[var(--accent)]"
                }`}
              />
              {config.llm_enabled ? `${providerName} · ${config.model}` : "Локальный ИИ"}
            </span>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--surface)] pl-3 pr-1.5 py-1 text-xs">
              <span className="text-[var(--text)] font-medium">{user.title}</span>
              <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
                {user.role === "master" ? "мастер" : "просмотр"}
              </span>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Выйти"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] transition-colors"
            >
              <LogIn className="h-3.5 w-3.5" />
              Войти
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

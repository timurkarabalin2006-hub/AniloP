import { useRef } from "react";
import { Moon, Sun } from "lucide-react";
import type { AuthUser, ConfigResponse } from "../types";
import { ROLE_LABELS } from "../types";

export type Route = "dashboard" | "live" | "users";

interface Props {
  route: Route;
  onNavigate: (r: Route) => void;
  onImport: (files: FileList) => void;
  config: ConfigResponse | null;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  authRequired: boolean;
}

export function TopBar(p: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const provider = p.config?.provider === "anthropic" ? "Claude" : p.config?.provider === "openai" ? "OpenAI" : null;
  // загрузка данных — только администратор (в демо-режиме без входа — всем, как раньше)
  const canImport = p.user ? p.user.role === "admin" : !p.authRequired;
  const tab = (r: Route, label: string) => (
    <button
      type="button"
      onClick={() => p.onNavigate(r)}
      aria-current={p.route === r ? "page" : undefined}
      className={`-mb-px border-b-2 px-1 py-3 text-sm transition-colors ${p.route === r ? "border-[var(--text)] font-medium text-[var(--text)]" : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"}`}
    >
      {label}
    </button>
  );

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]">
      <div className="flex items-center gap-5 overflow-x-auto whitespace-nowrap px-4 md:gap-8 md:px-5">
        <button type="button" onClick={() => p.onNavigate("dashboard")} className="text-base font-bold tracking-tight">
          AniloP
        </button>
        <nav className="flex gap-4 md:gap-6">
          {tab("dashboard", "Разбор смены")}
          {tab("live", "Онлайн со станка")}
          {p.user?.role === "admin" && tab("users", "Пользователи")}
        </nav>

        <div className="ml-auto flex items-center gap-4 text-sm">
          {p.config && (
            <span className="hidden text-xs text-[var(--muted)] lg:inline" title="Кто определяет причины остановок">
              {p.config.llm_enabled ? `ИИ: ${provider} ${p.config.model ?? ""}` : "ИИ: локальная модель, без интернета"}
            </span>
          )}
          {canImport && (
            <>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".csv,.zip,.xlsx"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) p.onImport(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="hidden text-[var(--muted)] hover:text-[var(--text)] md:inline"
              >
                Загрузить данные
              </button>
            </>
          )}
          <button
            type="button"
            onClick={p.onToggleTheme}
            aria-label={p.theme === "dark" ? "Светлая тема" : "Тёмная тема"}
            className="text-[var(--muted)] hover:text-[var(--text)]"
          >
            {p.theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {p.user ? (
            <span className="flex items-center gap-3">
              <span>
                {p.user.title}
                <span className="text-[var(--muted)]">, {ROLE_LABELS[p.user.role].toLowerCase()}</span>
              </span>
              <button type="button" onClick={p.onLogout} className="text-[var(--muted)] hover:text-[var(--text)]">
                Выйти
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={p.onOpenAuth}
              className="font-medium text-[var(--accent)] hover:text-[var(--accent-hover)]"
            >
              Войти
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

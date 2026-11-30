import { useRef } from "react";
import { Moon, Sun } from "lucide-react";
import type { AuthUser, ConfigResponse, Role } from "../types";
import { ROLE_LABELS } from "../types";

export type Route = "dashboard" | "live" | "users";

interface Props {
  route: Route;
  onNavigate: (r: Route) => void;
  onImport: (files: FileList) => void;
  /** «Загрузить данные» без входа: попросить войти администратором */
  onImportNeedsLogin: () => void;
  config: ConfigResponse | null;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  authRequired: boolean;
  /** роли для быстрого переключения без пароля (демо для жюри); пусто — переключателя нет */
  demoRoles: Role[];
  onDemoRole: (role: Role) => void;
}

export function TopBar(p: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  // загрузка данных — только администратор; без входа кнопка видна и просит войти
  const canImport = p.user?.role === "admin";
  const showImport = canImport || !p.user;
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
              ИИ: локальная модель, без интернета
            </span>
          )}
          {showImport && (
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
                onClick={() => (canImport ? fileRef.current?.click() : p.onImportNeedsLogin())}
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
          {p.demoRoles.length > 0 && (
            <span
              className="flex items-center gap-1 rounded-md border border-[var(--border)] p-0.5"
              role="group"
              aria-label="Переключатель ролей (демо)"
            >
              {p.demoRoles.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => p.onDemoRole(r)}
                  aria-pressed={p.user?.role === r}
                  className={`rounded px-2 py-1 text-xs ${p.user?.role === r ? "bg-[var(--text)] text-[var(--sheet)]" : "text-[var(--muted)] hover:text-[var(--text)]"}`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </span>
          )}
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

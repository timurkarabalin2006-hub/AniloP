import { useState } from "react";
import { X } from "lucide-react";
import type { Role } from "../types";
import { ROLE_LABELS } from "../types";

interface AuthModalProps {
  open: boolean;
  /** вход обязателен (AUTH_REQUIRED): окно нельзя закрыть, пока не войдёте */
  required: boolean;
  registrationOpen: boolean;
  onClose: () => void;
  onLogin: (username: string, password: string) => Promise<void>;
  onRegister: (username: string, password: string, title: string) => Promise<void>;
  /** зачем просим войти (например, загрузка данных доступна только администратору) */
  notice?: string | null;
  /** демо для жюри: войти в роль без пароля */
  demoRoles?: Role[];
  onDemoRole?: (role: Role) => void;
}

const input = "w-full rounded-md bg-[var(--bg)] px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)]";

/** Вход и регистрация. Новый пользователь получает роль «Просмотр», роль повышает администратор. */
export function AuthModal({
  open,
  required,
  registrationOpen,
  onClose,
  onLogin,
  onRegister,
  notice,
  demoRoles = [],
  onDemoRole,
}: AuthModalProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;
  const register = mode === "register";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (register) await onRegister(username, password, title);
      else await onLogin(username, password);
      setUsername("");
      setPassword("");
      setTitle("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка входа");
    } finally {
      setLoading(false);
    }
  };

  const switchTo = (m: "login" | "register") => {
    setMode(m);
    setError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={register ? "Регистрация" : "Вход в систему"}
    >
      <div className="relative w-full max-w-sm rounded-lg border border-[var(--border)] bg-[var(--sheet)] p-7 shadow-xl">
        {!required && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <h2 className="text-xl font-semibold tracking-tight">{register ? "Регистрация" : "Вход"}</h2>
        {notice && !register && (
          <p className="mt-2 rounded-md bg-[var(--surface-2)] px-3 py-2 text-sm" role="status">
            {notice}
          </p>
        )}
        <p className="mt-1 text-xs text-[var(--muted)]">
          {register
            ? "После регистрации — просмотр смен и отчётов. Права мастера или начальника цеха выдаёт администратор."
            : "Мастер подтверждает причины остановок, начальник цеха смотрит все смены, администратор управляет пользователями."}
        </p>

        {demoRoles.length > 0 && onDemoRole && (
          <div className="mt-4 rounded-md bg-[var(--surface-2)] p-3">
            <p className="text-xs font-medium text-[var(--muted)]">Демо для жюри: войти без пароля как</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {demoRoles.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onDemoRole(r)}
                  className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--sheet)]"
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={submit} className="mt-5 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]" htmlFor="auth-user">
              Логин
            </label>
            <input
              id="auth-user"
              type="text"
              required
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={register ? "латиница, от 3 символов" : undefined}
              className={input}
            />
          </div>
          {register && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted)]" htmlFor="auth-title">
                Имя или должность
              </label>
              <input
                id="auth-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Иванов И. И., мастер 2-й смены"
                className={input}
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]" htmlFor="auth-pass">
              Пароль
            </label>
            <input
              id="auth-pass"
              type="password"
              required
              minLength={register ? 8 : undefined}
              autoComplete={register ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={register ? "не короче 8 символов" : undefined}
              className={input}
            />
          </div>
          {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-[var(--text)] py-2.5 text-sm font-medium text-[var(--sheet)] transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {loading ? "Подождите…" : register ? "Зарегистрироваться" : "Войти"}
          </button>
        </form>

        {registrationOpen && (
          <p className="mt-4 text-center text-xs text-[var(--muted)]">
            {register ? "Уже есть учётная запись? " : "Нет учётной записи? "}
            <button
              type="button"
              onClick={() => switchTo(register ? "login" : "register")}
              className="font-medium text-[var(--accent)] hover:text-[var(--accent-hover)]"
            >
              {register ? "Войти" : "Зарегистрироваться"}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

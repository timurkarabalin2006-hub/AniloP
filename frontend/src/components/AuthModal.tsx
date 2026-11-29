import { useState } from "react";
import { X } from "lucide-react";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onLogin: (username: string, password: string) => Promise<void>;
}

export function AuthModal({ open, onClose, onLogin }: AuthModalProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onLogin(username, password);
      setUsername("");
      setPassword("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка входа");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Вход в систему"
    >
      <div className="relative w-full max-w-sm rounded-lg border border-[var(--border)] bg-[var(--sheet)] p-7 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:text-[var(--text)]"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-xl font-semibold tracking-tight">Вход</h2>
        <p className="mt-1 text-xs text-[var(--muted)]">
          Мастер может подтверждать причины остановок, руководитель — просматривать отчёты.
        </p>

        <form onSubmit={submit} className="mt-5 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--muted)] mb-1">Логин</label>
            <input
              type="text"
              required
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="master или viewer"
              className="w-full rounded-md bg-[var(--bg)] px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--muted)] mb-1">Пароль</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md bg-[var(--bg)] px-3.5 py-2.5 text-sm text-[var(--text)] border border-[var(--border)]"
            />
          </div>
          {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-[var(--text)] py-2.5 text-sm font-medium text-[var(--sheet)] hover:opacity-90 disabled:opacity-50 transition-colors"
          >
            {loading ? "Входим…" : "Войти"}
          </button>
        </form>
      </div>
    </div>
  );
}

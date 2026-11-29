import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AuthUser, Role, UserItem } from "../types";
import { ROLE_LABELS } from "../types";

interface Props {
  me: AuthUser;
  onToast: (msg: string) => void;
}

const ROLE_HINTS: Record<Role, string> = {
  admin: "всё, включая пользователей и загрузку данных",
  manager: "все смены, отчёты, исправление причин",
  master: "подтверждает и исправляет причины остановок",
  viewer: "только просмотр",
};

/** Раздел администратора: пользователи и их роли. Новые пользователи приходят с ролью «Просмотр». */
export function UsersPage({ me, onToast }: Props) {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers(await api.listUsers());
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось загрузить пользователей");
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (id: number, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try {
      await fn();
      onToast(ok);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto max-w-[960px] px-4 py-7 md:px-10">
      <h1 className="text-2xl font-semibold tracking-tight">Пользователи</h1>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Новые пользователи регистрируются с ролью «Просмотр». Роль назначает администратор.
      </p>

      <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        {(Object.keys(ROLE_HINTS) as Role[]).map((r) => (
          <li key={r} className="text-[var(--muted)]">
            <b className="text-[var(--text)]">{ROLE_LABELS[r]}</b> — {ROLE_HINTS[r]}
          </li>
        ))}
      </ul>

      <div className="panel mt-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
              <th className="px-4 py-2.5 font-medium">Логин</th>
              <th className="px-4 py-2.5 font-medium">Имя</th>
              <th className="px-4 py-2.5 font-medium">Роль</th>
              <th className="px-4 py-2.5 font-medium">Создан</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const self = u.id === me.id;
              return (
                <tr key={u.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="px-4 py-2.5 font-medium">
                    {u.username}
                    {self && <span className="ml-1.5 text-xs text-[var(--muted)]">(вы)</span>}
                  </td>
                  <td className="px-4 py-2.5">{u.title}</td>
                  <td className="px-4 py-2.5">
                    <select
                      value={u.role}
                      disabled={self || busy === u.id}
                      title={self ? "Свою роль изменить нельзя" : undefined}
                      onChange={(e) =>
                        run(
                          u.id,
                          () => api.updateUser(u.id, { role: e.target.value as Role }),
                          `${u.username}: роль «${ROLE_LABELS[e.target.value as Role]}»`,
                        )
                      }
                      className="rounded-md border border-[var(--border)] bg-[var(--sheet)] px-2 py-1.5"
                    >
                      {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2.5 text-[var(--muted)] num">{u.created_at.slice(0, 10)}</td>
                  <td className="px-4 py-2.5 text-right">
                    {!self && (
                      <button
                        type="button"
                        disabled={busy === u.id}
                        onClick={() => {
                          if (window.confirm(`Удалить пользователя ${u.username}?`))
                            void run(u.id, () => api.deleteUser(u.id), `${u.username} удалён`);
                        }}
                        className="text-[var(--muted)] hover:text-[var(--danger)]"
                      >
                        Удалить
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}

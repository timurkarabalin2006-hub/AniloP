import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { Evidence, ExplainToken, StopDecision, StopItem } from "../types";
import { hm, nf, reasonColor } from "../utils/format";

interface StopDrawerProps {
  stop: StopItem | null;
  categories: string[];
  canEdit: boolean;
  history: StopDecision[];
  onClose: () => void;
  onSave: (stopId: string, category: string, master: string, comment: string) => Promise<void>;
  onUndo: (stopId: string) => Promise<void>;
  onReclassify: (stopId: string) => Promise<void>;
}

/**
 * Текст записи с подсвеченными фразами, на которые опирается ИИ.
 * Поиск без учёта регистра; пересекающиеся фразы пропускаются.
 */
function Highlighted({ text, quotes }: { text: string; quotes: string[] }) {
  const low = text.toLowerCase();
  const spans = quotes
    .map((q) => [low.indexOf(q.toLowerCase()), q.length] as const)
    .filter(([i]) => i >= 0)
    .map(([i, n]) => [i, i + n] as const)
    .sort((a, b) => a[0] - b[0]);
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const [a, b] of spans) {
    if (a < pos) continue;
    parts.push(text.slice(pos, a));
    parts.push(
      <mark
        key={a}
        className="rounded-sm bg-[var(--surface-2)] px-0.5 font-medium text-[var(--text)] underline decoration-2 underline-offset-2"
      >
        {text.slice(a, b)}
      </mark>,
    );
    pos = b;
  }
  parts.push(text.slice(pos));
  return <>{parts}</>;
}

function Record({
  who,
  time,
  text,
  tokens,
  evidence,
}: {
  who: string;
  time?: string;
  text?: string;
  tokens?: ExplainToken[];
  evidence?: Evidence;
}) {
  const max = Math.max(1e-6, ...(tokens ?? []).map((t) => Math.abs(t.weight)));
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--sheet)] p-3.5">
      <div className="flex justify-between text-xs text-[var(--muted)]">
        <span>
          {who}
          {evidence?.record_id && <span className="ml-1.5 num">· запись {evidence.record_id}</span>}
        </span>
        {time && <span className="num">{hm(time)}</span>}
      </div>
      <p className="mt-1 text-sm">
        {text ? (
          <Highlighted text={text} quotes={evidence?.quotes ?? []} />
        ) : (
          <span className="text-[var(--faint)]">записи нет</span>
        )}
      </p>
      {tokens && tokens.length > 0 && (
        <ul className="mt-3 space-y-1">
          {tokens.map((t) => (
            <li key={t.token} className="grid grid-cols-[96px_1fr_44px] items-center gap-2 text-xs">
              <span className="truncate">{t.token}</span>
              <span className="h-1.5 rounded-sm bg-[var(--surface-2)]">
                <span
                  className="block h-1.5 rounded-sm"
                  style={{
                    width: `${Math.max(6, (Math.abs(t.weight) / max) * 100)}%`,
                    background: t.weight >= 0 ? "var(--text)" : "var(--faint)",
                  }}
                />
              </span>
              <span className="text-right text-[var(--muted)] num">
                {t.weight >= 0 ? "+" : "−"}
                {Math.abs(t.weight).toFixed(2).replace(".", ",")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function StopDrawer({
  stop,
  categories,
  canEdit,
  history,
  onClose,
  onSave,
  onUndo,
  onReclassify,
}: StopDrawerProps) {
  const [picked, setPicked] = useState("");
  const [master, setMaster] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!stop) return;
    setPicked(stop.decision?.category || stop.model.category || categories[0] || "");
    setMaster(stop.decision?.master || "");
    setComment(stop.decision?.comment || "");
  }, [stop, categories]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!stop) return null;
  const m = stop.model;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const hasTokens = !!(
    m.explain_tokens?.message?.length ||
    m.explain_tokens?.note?.length ||
    m.evidence?.some((e) => e.quotes.length)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30"
      role="dialog"
      aria-modal="true"
      aria-label="Разбор остановки"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-[520px] overflow-y-auto border-l border-[var(--border)] bg-[var(--bg)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-start justify-between gap-4 border-b border-[var(--border)] bg-[var(--bg)] px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight num">
              Остановка {hm(stop.start)}–{hm(stop.end)}
            </h2>
            <p className="text-sm text-[var(--muted)] num">{nf(stop.minutes, 0)} мин простоя</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-6 px-6 py-5">
          <div className="space-y-2.5">
            <Record
              who="Сообщение станка"
              time={stop.message?.time}
              text={stop.message?.text}
              tokens={m.explain_tokens?.message}
              evidence={m.evidence?.find((e) => e.source === "message")}
            />
            <Record
              who="Заметка мастера"
              time={stop.note?.start}
              text={stop.note?.comment}
              tokens={m.explain_tokens?.note}
              evidence={m.evidence?.find((e) => e.source === "note")}
            />
            {hasTokens && (
              <p className="text-xs text-[var(--faint)]">
                Подчёркнуты фразы, на которые опирается вывод ИИ. Полоски показывают вклад слов в решение локальной
                модели (SHAP): длиннее полоска, сильнее влияние.
              </p>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold">Вывод ИИ</h3>
            <div className="mt-2 flex items-center gap-3">
              <span className="inline-flex items-center gap-2 text-base font-medium">
                <span className="h-3 w-3 rounded-sm" style={{ background: reasonColor(m.category) }} />
                {m.category}
              </span>
              <span className="text-sm text-[var(--muted)] num">уверенность {Math.round(m.confidence * 100)} %</span>
            </div>
            {(m.conflict || m.needs_review) && (
              <p className={`mt-2 text-sm font-medium ${m.conflict ? "text-[var(--danger)]" : "text-[var(--warn)]"}`}>
                {m.conflict
                  ? "Записи станка и мастера противоречат друг другу."
                  : "Записи не называют причину однозначно."}
              </p>
            )}
            {m.explanation && <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{m.explanation}</p>}
            {m.question && (
              <p className="mt-2 rounded-md bg-[var(--surface-2)] px-3 py-2 text-sm">
                Уточнить у мастера: {m.question}
              </p>
            )}
            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => onReclassify(stop.record_id))}
                className="mt-3 text-sm text-[var(--accent)] hover:text-[var(--accent-hover)] disabled:opacity-50"
              >
                Пересчитать вывод
              </button>
            )}
          </div>

          <div className="border-t border-[var(--border)] pt-5">
            <div className="flex items-baseline justify-between">
              <h3 className="text-sm font-semibold">Причина по решению мастера</h3>
              {stop.decision && <span className="text-xs text-[var(--good)]">подтверждено</span>}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Причина">
              {categories.map((cat) => {
                const active = picked === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!canEdit}
                    onClick={() => setPicked(cat)}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:opacity-60 ${active ? "border-[var(--text)] bg-[var(--sheet)] font-medium" : "border-[var(--border)] hover:bg-[var(--surface)]"}`}
                  >
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: reasonColor(cat) }} />
                    {cat}
                  </button>
                );
              })}
            </div>

            {canEdit ? (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-[var(--muted)]">
                    Мастер
                    <input
                      value={master}
                      onChange={(e) => setMaster(e.target.value)}
                      placeholder="Фамилия"
                      className="mt-1 block w-full rounded-md border border-[var(--border)] bg-[var(--sheet)] px-3 py-2 text-sm text-[var(--text)]"
                    />
                  </label>
                  <label className="text-xs text-[var(--muted)]">
                    Комментарий
                    <input
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="необязательно"
                      className="mt-1 block w-full rounded-md border border-[var(--border)] bg-[var(--sheet)] px-3 py-2 text-sm text-[var(--text)]"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    disabled={busy || !picked}
                    onClick={() => run(() => onSave(stop.record_id, picked, master, comment))}
                    className="rounded-md bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--sheet)] hover:opacity-90 disabled:opacity-40"
                  >
                    {busy ? "Сохраняю…" : "Сохранить причину"}
                  </button>
                  {stop.decision && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => onUndo(stop.record_id))}
                      className="text-sm text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      Вернуть вывод ИИ
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--faint)]">
                  Минуты перейдут в выбранную причину, модель дообучится на этом решении.
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-[var(--muted)]">Режим просмотра. Причину подтверждает мастер смены, начальник цеха или администратор.</p>
            )}
          </div>

          {history.length > 0 && (
            <div className="border-t border-[var(--border)] pt-5">
              <h3 className="text-sm font-semibold">История решений</h3>
              <ul className="mt-2 divide-y divide-[var(--border)] text-sm">
                {history.map((h, i) => (
                  <li key={i} className="py-2">
                    <span className="font-medium">{h.category}</span>
                    <span className="text-[var(--muted)]">
                      {h.master ? `, ${h.master}` : ""}
                      {h.decided_at ? `, ${h.decided_at.slice(0, 16).replace("T", " ")}` : ""}
                      {h.comment ? `: ${h.comment}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

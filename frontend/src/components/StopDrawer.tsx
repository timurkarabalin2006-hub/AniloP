import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, Sparkles, X } from "lucide-react";
import type { StopDecision, StopItem } from "../types";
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

  if (!stop) return null;

  const handleSave = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      await onSave(stop.record_id, picked, master, comment);
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    setBusy(true);
    try {
      await onUndo(stop.record_id);
    } finally {
      setBusy(false);
    }
  };

  const handleReclassify = async () => {
    setBusy(true);
    try {
      await onReclassify(stop.record_id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true">
      <div className="h-full w-full max-w-lg overflow-y-auto bg-[var(--bg)] p-6 shadow-2xl border-l border-[var(--border)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Разбор остановки</h2>
            <p className="mt-0.5 text-sm text-[var(--muted)]">
              {hm(stop.start)}–{hm(stop.end)} · {nf(stop.minutes, 1)} мин
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl bg-[var(--surface)] p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Станок записал
            </span>
            <p className="mt-1.5 text-sm text-[var(--text)]">
              {stop.message?.text || <span className="text-[var(--muted)]">Сообщений нет</span>}
            </p>
            {stop.message?.code && (
              <span className="mt-2 inline-block text-[11px] text-[var(--muted)]">
                Код: {stop.message.code}
              </span>
            )}
          </div>

          <div className="rounded-2xl bg-[var(--surface)] p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Мастер записал
            </span>
            <p className="mt-1.5 text-sm text-[var(--text)]">
              {stop.note?.comment || <span className="text-[var(--muted)]">Заметки нет</span>}
            </p>
            {stop.note?.author && (
              <span className="mt-2 inline-block text-[11px] text-[var(--muted)]">
                Автор: {stop.note.author}
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-2xl bg-[var(--surface)] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold">
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Вердикт ИИ:</span>
              <span
                className="rounded-full px-2.5 py-0.5 text-xs text-white"
                style={{ backgroundColor: reasonColor(stop.model.category) }}
              >
                {stop.model.category}
              </span>
              <span className="text-[var(--muted)] font-normal">
                {Math.round(stop.model.confidence * 100)}%
              </span>
            </div>

            {stop.model.conflict && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warn)]/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--warn)]">
                <AlertTriangle className="h-3 w-3" />
                Противоречие
              </span>
            )}
          </div>

          <p className="text-xs leading-relaxed text-[var(--text)]">{stop.model.explanation}</p>

          {stop.model.question && (
            <p className="text-xs text-[var(--accent)]">Уточнение: {stop.model.question}</p>
          )}

          {(stop.model.explain_tokens?.message?.length || stop.model.explain_tokens?.note?.length) ? (
            <div className="pt-1 space-y-2">
              <span className="block text-[11px] text-[var(--muted)]">
                Какие слова повлияли на решение (SHAP)
              </span>
              {(["message", "note"] as const).map((src) => {
                const toks = stop.model.explain_tokens?.[src];
                if (!toks?.length) return null;
                const max = Math.max(...toks.map((t) => Math.abs(t.weight)), 1e-6);
                return (
                  <div key={src}>
                    <span className="text-[11px] text-[var(--muted)]">
                      {src === "message" ? "Станок" : "Мастер"}
                    </span>
                    <ul className="mt-1 space-y-1">
                      {toks.map((t) => (
                        <li key={t.token} className="flex items-center gap-2 text-xs">
                          <span className="w-28 shrink-0 truncate">{t.token}</span>
                          <span className="h-1.5 flex-1 rounded-full bg-[var(--bg)]">
                            <span
                              className="block h-1.5 rounded-full"
                              style={{
                                width: `${Math.max(6, (Math.abs(t.weight) / max) * 100)}%`,
                                backgroundColor: t.weight >= 0 ? "var(--accent)" : "var(--muted)",
                              }}
                            />
                          </span>
                          <span className="w-12 shrink-0 text-right tabular-nums text-[var(--muted)]">
                            {t.weight >= 0 ? "+" : "−"}
                            {Math.abs(t.weight).toFixed(2)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : null}

          {canEdit && (
            <button
              type="button"
              onClick={handleReclassify}
              disabled={busy}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] hover:underline disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              Пересчитать модель
            </button>
          )}
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Решение мастера</h3>
            {stop.decision && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--good)]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Подтверждено
              </span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2">
            {categories.map((cat) => {
              const active = picked === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setPicked(cat)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? "bg-[var(--accent)] text-white shadow-sm"
                      : "bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)]"
                  } disabled:opacity-60`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {canEdit ? (
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs text-[var(--muted)] mb-1">Мастер</label>
                <input
                  type="text"
                  value={master}
                  onChange={(e) => setMaster(e.target.value)}
                  placeholder="Фамилия"
                  className="w-full rounded-xl bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--text)] border border-[var(--border)]"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--muted)] mb-1">Комментарий</label>
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Необязательно"
                  className="w-full rounded-xl bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--text)] border border-[var(--border)]"
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy || !picked}
                  onClick={handleSave}
                  className="rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
                >
                  {busy ? "Сохраняем…" : "Сохранить причину"}
                </button>
                {stop.decision && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleUndo}
                    className="rounded-full bg-[var(--surface)] px-4 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-50 transition-colors"
                  >
                    Вернуть вариант ИИ
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-[var(--muted)]">
              Вы вошли в режиме просмотра. Изменять причины может только мастер.
            </p>
          )}
        </div>

        {history.length > 0 && (
          <div className="mt-6 border-t border-[var(--border)] pt-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
              История решений
            </h4>
            <ul className="mt-2 space-y-2 text-xs text-[var(--muted)]">
              {history.map((h, i) => (
                <li key={i} className="rounded-xl bg-[var(--surface)] px-3 py-2">
                  <span className="font-medium text-[var(--text)]">{h.category}</span>
                  {h.master ? ` · ${h.master}` : ""}
                  {h.comment ? ` — ${h.comment}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

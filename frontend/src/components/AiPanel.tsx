import { useState } from "react";
import { Send, Sparkles } from "lucide-react";
import type { AskResponse, ShiftAiSummary } from "../types";

interface AiPanelProps {
  summary: ShiftAiSummary | null;
  loadingSummary: boolean;
  onAsk: (question: string) => Promise<AskResponse>;
}

export function AiPanel({ summary, loadingSummary, onAsk }: AiPanelProps) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setAsking(true);
    setAskError(null);
    try {
      const res = await onAsk(q);
      setAnswer(res);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : "Не удалось получить ответ");
    } finally {
      setAsking(false);
    }
  };

  return (
    <aside className="apple-card p-6 flex flex-col justify-between gap-5" aria-label="ИИ-разбор смены">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Sparkles className="h-4 w-4 text-[var(--accent)]" />
            Что говорит ИИ
          </h2>
          {summary?.engine && (
            <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-[11px] text-[var(--muted)]">
              {summary.engine}
            </span>
          )}
        </div>

        {loadingSummary ? (
          <p className="mt-4 text-sm text-[var(--muted)]">Разбираю смену…</p>
        ) : summary ? (
          <div className="mt-4 space-y-4 text-sm leading-relaxed">
            {(summary.headline || summary.summary) && (
              <p className="text-[var(--text)]">{summary.headline || summary.summary}</p>
            )}

            {summary.drivers && summary.drivers.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Что съело выпуск
                </h4>
                <ul className="mt-1.5 space-y-1 text-[13px] text-[var(--text)]">
                  {summary.drivers.map((d, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-[var(--accent)]">•</span>
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {summary.actions && summary.actions.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                  Что сделать
                </h4>
                <ul className="mt-1.5 space-y-1 text-[13px] text-[var(--text)]">
                  {summary.actions.map((a, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-[var(--good)]">→</span>
                      <span>{a}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {summary.clarify && summary.clarify.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--warn)]">
                  Что уточнить
                </h4>
                <ul className="mt-1.5 space-y-1 text-[13px] text-[var(--muted)]">
                  {summary.clarify.map((c, i) => (
                    <li key={i}>• {c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-4 text-sm text-[var(--muted)]">Сводка пока недоступна.</p>
        )}
      </div>

      <div className="border-t border-[var(--border)] pt-4">
        <form onSubmit={handleSubmit} className="space-y-2.5">
          <label htmlFor="ask-input" className="block text-xs font-medium text-[var(--muted)]">
            Спросить про эту смену
          </label>
          <div className="flex gap-2">
            <input
              id="ask-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Почему не выполнили план?"
              className="min-w-0 flex-1 rounded-full bg-[var(--bg)] px-4 py-2 text-sm text-[var(--text)] border border-[var(--border)]"
            />
            <button
              type="submit"
              disabled={asking}
              aria-label="Спросить"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{asking ? "…" : "Спросить"}</span>
            </button>
          </div>
        </form>

        {askError && <p className="mt-2.5 text-xs text-[var(--danger)]">{askError}</p>}
        {answer && (
          <div className="mt-3 rounded-2xl bg-[var(--bg)] p-3.5 text-xs leading-relaxed text-[var(--text)] border border-[var(--border)]">
            <p>{answer.answer}</p>
            <span className="mt-1.5 block text-[10px] text-[var(--muted)]">{answer.engine}</span>
          </div>
        )}
      </div>
    </aside>
  );
}

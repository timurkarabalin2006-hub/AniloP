import { useState } from "react";
import type { AskResponse, ShiftAiSummary } from "../types";

interface Props {
  summary: ShiftAiSummary | null;
  loading: boolean;
  llmEnabled: boolean;
  onAsk: (q: string) => Promise<AskResponse>;
}

function List({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-sm font-semibold">{title}</h4>
      <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--muted)] marker:text-[var(--faint)]">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

const SUGGESTIONS = ["Почему недовыпуск?", "Что сделать на следующей смене?"];

export function AiNotes({ summary, loading, llmEnabled, onAsk }: Props) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ask = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    setQ(t);
    setBusy(true);
    setError(null);
    try {
      setAnswer((await onAsk(t)).answer);
    } catch (e) {
      setAnswer(null);
      setError(e instanceof Error ? e.message : "Не удалось получить ответ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-4">
        {loading ? (
          <p className="text-sm text-[var(--muted)]">Разбираю смену…</p>
        ) : summary ? (
          <>
            {summary.headline && <p className="text-base leading-relaxed">{summary.headline}</p>}
            <List title="Что съело выпуск" items={summary.bullets} />
            <List title="Что сделать на следующей смене" items={summary.actions} />
            <List title="Что уточнить у мастера" items={summary.questions} />
            <p className="text-xs text-[var(--faint)]">
              {summary.engine === "правила"
                ? "Сводку собрали правила по цифрам смены. С ключом языковой модели её пишет ИИ."
                : `Сводку написала модель ${summary.engine}, цифры переданы ей готовыми.`}
            </p>
          </>
        ) : (
          <p className="text-sm text-[var(--muted)]">Сводки пока нет.</p>
        )}
      </div>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <label htmlFor="ask" className="block text-sm font-semibold">
          Спросить про смену
        </label>
        <div className="flex gap-2">
          <input
            id="ask"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={llmEnabled ? "Например: почему недовыпуск?" : "Нужен ключ языковой модели в .env"}
            disabled={!llmEnabled || busy}
            className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--sheet)] px-3 py-2 text-sm placeholder:text-[var(--faint)] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!llmEnabled || busy || !q.trim()}
            className="rounded-md bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--sheet)] disabled:opacity-40"
          >
            {busy ? "Думаю…" : "Спросить"}
          </button>
        </div>
        {llmEnabled && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void ask(s)}
                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface)]"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {answer && <p className="whitespace-pre-line text-sm leading-relaxed">{answer}</p>}
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      </form>
    </div>
  );
}

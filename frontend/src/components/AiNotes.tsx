import type { ShiftAiSummary } from "../types";

interface Props {
  summary: ShiftAiSummary | null;
  loading: boolean;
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

/** Сводка смены: итог, что съело выпуск, что сделать, что уточнить. Собирается правилами по цифрам смены. */
export function AiNotes({ summary, loading }: Props) {
  return (
    <div className="max-w-3xl space-y-4">
      {loading ? (
        <p className="text-sm text-[var(--muted)]">Разбираю смену…</p>
      ) : summary ? (
        <>
          {summary.headline && <p className="text-base leading-relaxed">{summary.headline}</p>}
          <List title="Что съело выпуск" items={summary.bullets} />
          <List title="Что сделать на следующей смене" items={summary.actions} />
          <List title="Что уточнить у мастера" items={summary.questions} />
          <p className="text-xs text-[var(--faint)]">
            Сводку собирают правила по цифрам смены, причины остановок определяет CatBoost.
          </p>
        </>
      ) : (
        <p className="text-sm text-[var(--muted)]">Сводки пока нет.</p>
      )}
    </div>
  );
}

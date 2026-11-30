# Схема базы данных

PostgreSQL, описание модели: [`api/prisma/schema.prisma`](../api/prisma/schema.prisma) (Prisma ORM). Таблицы создаются командой `prisma db push` при старте API.

**Ключ смены** — строка `"machine_id/shift_id"`, например `TPA-01/S01`. Все таблицы данных кейса связаны с таблицей `Shift` по этому ключу (`shiftKey`) и удаляются вместе со сменой (`onDelete: Cascade`).

## Связи

```mermaid
erDiagram
    Shift ||--o{ PlannedBreak : "плановые перерывы"
    Shift ||--o{ StateRecord  : "состояния станка"
    Shift ||--o{ Message      : "сообщения контроллера"
    Shift ||--o{ Note         : "заметки мастера"
    Shift ||--o{ Cycle        : "циклы литья"
    Shift ||..o{ Decision     : "решение мастера (по ключу, без FK)"
    Shift ||..o{ DecisionLog  : "история решений (по ключу, без FK)"
    Shift ||..o{ Prediction   : "кэш вывода ИИ (по ключу, без FK)"
```

`Decision`, `DecisionLog`, `Prediction` намеренно **не связаны внешним ключом**: решения мастера и кэш модели должны пережить повторный импорт данных смены (импорт перезаписывает таблицы кейса, а решения накладываются поверх).

## Данные кейса (из CSV, перезаписываются при импорте)

| Таблица | Источник | Поля | Назначение |
|---|---|---|---|
| `Shift` | `shifts.csv` + `quality.csv` | `key` (PK), `machineId`, `shiftId`, `product`, `start`, `end`, `tzOffsetMin`, `plannedSeconds`, `idealCycleS`, `activeCavities`, `targetGood`, `qualityScope`, `produced`, `rejected`, `source`, `importedAt` | Смена: план, идеальный цикл, число гнёзд, итоги ОТК. Уникальна пара `(machineId, shiftId)` |
| `PlannedBreak` | `shifts.csv` | `id`, `shiftKey` → Shift, `start`, `end` | Плановые перерывы, вычитаются из планового времени |
| `StateRecord` | `states.csv` | `(shiftKey, recordId)` PK, `start`, `end`, `state` | Интервалы `RUN` / `STOP` / `BREAK` / `NO_SIGNAL` |
| `Message` | `messages.csv` | `(shiftKey, recordId)` PK, `time`, `text` | Сообщения контроллера («падение давления в контуре») |
| `Note` | `notes.csv` | `(shiftKey, recordId)` PK, `start`, `end`, `comment` | Заметки мастера («устранили течь») |
| `Cycle` | `cycles.csv` | `(shiftKey, cycleNo)` PK, `end`, `durationS`, `produced` | Циклы литья: длительность и число деталей |

## Данные приложения (хранятся отдельно)

| Таблица | Поля | Назначение |
|---|---|---|
| `Decision` | `(shiftKey, stopId)` PK, `category`, `modelCategory`, `master`, `comment`, `decidedAt` | Текущее решение мастера по остановке и то, что предлагала модель |
| `DecisionLog` | `id` PK, `shiftKey`, `stopId`, `category`, `modelCategory`, `master`, `comment`, `decidedAt` | История: кто, когда и что менял |
| `Prediction` | `(shiftKey, stopId, engine)` PK, `payload` (JSON), `createdAt` | Кэш ответа ML-сервиса (причина, уверенность, SHAP) по движку модели |
| `LiveEvent` | `id` PK, `runId`, `machineId`, `shiftId`, `type`, `time`, `payload` (JSON), `receivedAt` | События эмулятора и станка в реальном времени (MQTT / Kafka) |
| `User` | `id` PK, `username` (уникален), `passwordHash` (scrypt), `role`, `title`, `createdAt` | Пользователи. Роли: `admin`, `manager`, `master`, `viewer` |

## Откуда берутся показатели

Все показатели считаются в [`api/src/domain/oee.ts`](../api/src/domain/oee.ts) из таблиц выше, в базе они не хранятся:

| Показатель | Формула | Таблицы |
|---|---|---|
| Время работы / простоя / без связи | сумма длин интервалов `StateRecord` по состоянию, обрезанных по границам смены | `StateRecord`, `Shift` |
| Плановое время | `end − start` смены минус `PlannedBreak` (`plannedSeconds`) | `Shift`, `PlannedBreak` |
| Доступность | время работы / (плановое время − время без связи) | `StateRecord` |
| Производительность | выпуск × (идеальный цикл / число гнёзд) / время работы | `Shift`, `Cycle` |
| Качество | годные / выпуск | `Shift` (ОТК) или `Cycle` |
| OEE | Доступность × Производительность × Качество | — |
| Факт годных | выпуск − брак | `Shift`, `Cycle` |
| Недовыпуск | план годных − факт годных (не меньше нуля) | `Shift` |

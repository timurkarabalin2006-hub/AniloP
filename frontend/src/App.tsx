import { useCallback, useEffect, useRef, useState } from "react";
import { api, setToken } from "./api";
import { AuthModal } from "./components/AuthModal";
import type { Route } from "./components/TopBar";
import { UsersPage } from "./components/UsersPage";
import { LiveMonitor } from "./components/LiveMonitor";
import { ShiftRail } from "./components/ShiftRail";
import { ShiftView } from "./components/ShiftView";
import { TopBar } from "./components/TopBar";
import { StopDrawer } from "./components/StopDrawer";
import { canEditRole, ROLE_LABELS } from "./types";
import type {
  AuthUser,
  ConfigResponse,
  Role,
  ShiftAiSummary,
  ShiftReport,
  ShiftSummaryItem,
  StopDecision,
} from "./types";

/** Раздел по адресу страницы: / — разбор смены, /live — онлайн, /users — пользователи. */
const routeFromPath = (path: string): Route => (path === "/live" ? "live" : path === "/users" ? "users" : "dashboard");

export function App() {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("anilop_theme");
    } catch {
      /* хранилище недоступно */
    }
    return saved === "light" ? "light" : "dark";
  });

  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  /** почему открыт вход (загрузка данных — право администратора); null — обычный вход */
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  /** AUTH_REQUIRED на сервере: без входа данные не показываются */
  const [authRequired, setAuthRequired] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [demoRoles, setDemoRoles] = useState<Role[]>([]);

  const [shifts, setShifts] = useState<ShiftSummaryItem[]>([]);
  const [selectedShiftKey, setSelectedShiftKey] = useState("");
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [summary, setSummary] = useState<ShiftAiSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [shiftsLoaded, setShiftsLoaded] = useState(false);
  const loadSeq = useRef(0);

  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [stopHistory, setStopHistory] = useState<StopDecision[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("anilop_theme", theme);
    } catch {
      /* хранилище недоступно */
    }
  }, [theme]);

  useEffect(() => {
    const onPop = () => {
      setRoute(routeFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (next: Route) => {
    setRoute(next);
    const targetPath = next === "live" ? "/live" : next === "users" ? "/users" : "/";
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, "", targetPath);
    }
  };

  const loadShift = useCallback(async (key: string) => {
    const [m, s] = key.split("/");
    if (!m || !s) return;
    const seq = ++loadSeq.current; // отбрасываем устаревшие ответы при быстром переключении
    setSelectedShiftKey(key);
    setLoadError(null);
    setSummary(null);
    window.history.replaceState(null, "", `${window.location.pathname}#${key}`);
    try {
      const rep = await api.getShift(m, s);
      if (seq !== loadSeq.current) return;
      setReport(rep);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setLoadError(err instanceof Error ? err.message : "Не удалось загрузить смену");
      return;
    }
    setLoadingSummary(true);
    try {
      const sum = await api.getSummary(m, s);
      if (seq === loadSeq.current) setSummary(sum);
    } catch {
      // сводка необязательна: отчёт по смене уже показан
    } finally {
      if (seq === loadSeq.current) setLoadingSummary(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const [cfg, me] = await Promise.all([api.getConfig(), api.getMe()]);
    setConfig(cfg);
    setUser(me.user);
    setAuthRequired(me.auth_required);
    setRegistrationOpen(me.registration_open);
    setDemoRoles(me.demo_roles ?? []);
    if (me.auth_required && !me.user) {
      // вход обязателен: сначала войти, данные — после
      setAuthOpen(true);
      return;
    }
    const list = await api.getShifts();
    setShifts(list);
    setShiftsLoaded(true);

    const hashKey = decodeURIComponent(window.location.hash.slice(1));
    const initial = list.find((s) => s.key === hashKey) || list.find((s) => s.shift_id === "S01") || list[0];
    if (initial) {
      await loadShift(initial.key);
    }
  }, [loadShift]);

  useEffect(() => {
    refreshAll().catch(async (err) => {
      const status = (err as { status?: number }).status;
      if (status === 401) {
        // токен устарел (его уже убрали из хранилища): повторяем без него, откроется окно входа
        try {
          await refreshAll();
          return;
        } catch {
          // упадёт ниже
        }
      }
      showToast(err instanceof Error ? err.message : "Ошибка загрузки");
    });
  }, [refreshAll, showToast]);

  const handleOpenStop = async (stopId: string) => {
    setSelectedStopId(stopId);
    if (!report) return;
    try {
      const hist = await api.getHistory(report.machine_id, report.shift_id, stopId);
      setStopHistory(hist);
    } catch {
      setStopHistory([]);
    }
  };

  const handleSaveDecision = async (stopId: string, category: string, master: string, comment: string) => {
    if (!report) return;
    try {
      const updated = await api.saveDecision(report.machine_id, report.shift_id, stopId, {
        category,
        master: master || undefined,
        comment: comment || undefined,
      });
      setReport(updated);
      setSelectedStopId(null);
      showToast("Причина сохранена, модель дообучена");
      const [cfg, sum] = await Promise.all([api.getConfig(), api.getSummary(report.machine_id, report.shift_id)]);
      setConfig(cfg);
      setSummary(sum);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Ошибка сохранения");
    }
  };

  const handleUndoDecision = async (stopId: string) => {
    if (!report) return;
    try {
      const updated = await api.undoDecision(report.machine_id, report.shift_id, stopId);
      setReport(updated);
      setSelectedStopId(null);
      showToast("Возвращён вариант ИИ");
      const [cfg, sum] = await Promise.all([api.getConfig(), api.getSummary(report.machine_id, report.shift_id)]);
      setConfig(cfg);
      setSummary(sum);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Ошибка отмены");
    }
  };

  const handleReclassify = async (stopId: string) => {
    if (!report) return;
    try {
      const updated = await api.reclassifyStop(report.machine_id, report.shift_id, stopId);
      setReport(updated);
      showToast("Модель пересчитала причину");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Ошибка пересчёта");
    }
  };

  const handleImport = async (files: FileList) => {
    try {
      const res = await api.importFiles(files);
      showToast(`Загружено файлов: ${res.saved.length}`);
      const list = await api.getShifts();
      setShifts(list);
      if (res.new_shifts.length > 0) {
        await loadShift(res.new_shifts[0]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Ошибка импорта");
    }
  };

  const handleLogin = async (username: string, password: string) => {
    const res = await api.login(username, password);
    setToken(res.access_token);
    setUser(res.user);
    showToast(`Вы вошли: ${res.user.title}, ${ROLE_LABELS[res.user.role].toLowerCase()}`);
    await refreshAll();
  };

  /** Переключатель ролей для жюри: вход в роль без пароля, если он включён на сервере. */
  const handleDemoRole = async (role: Role) => {
    try {
      const res = await api.demoLogin(role);
      setToken(res.access_token);
      setUser(res.user);
      setAuthOpen(false);
      showToast(`Роль: ${ROLE_LABELS[res.user.role].toLowerCase()}`);
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Не удалось переключить роль");
    }
  };

  const handleRegister = async (username: string, password: string, title: string) => {
    const res = await api.register(username, password, title);
    setToken(res.access_token);
    setUser(res.user);
    showToast("Вы зарегистрированы: доступен просмотр. Права мастера выдаёт администратор.");
    await refreshAll();
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    showToast("Вы вышли из системы");
    if (route === "users") navigate("dashboard");
    if (authRequired) {
      setShifts([]);
      setReport(null);
      setAuthOpen(true);
    }
  };

  // править причины: мастер, начальник цеха, администратор; без входа — только в демо-режиме
  const canEdit = user ? canEditRole(user.role) : !authRequired;
  const selectedStop = report?.stops.find((s) => s.record_id === selectedStopId) ?? null;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <TopBar
        route={route}
        onNavigate={navigate}
        onImport={handleImport}
        onImportNeedsLogin={() => {
          setAuthNotice("Загрузка данных — право администратора: войдите под учётной записью администратора.");
          setAuthOpen(true);
        }}
        config={config}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        authRequired={authRequired}
        demoRoles={demoRoles}
        onDemoRole={handleDemoRole}
      />

      {route === "users" && user?.role === "admin" ? (
        <UsersPage me={user} onToast={showToast} />
      ) : route === "dashboard" || route === "users" ? (
        <div className="grid min-h-[calc(100vh-49px)] grid-cols-[minmax(0,1fr)] lg:grid-cols-[248px_minmax(0,1fr)]">
          <aside className="min-w-0 border-b border-[var(--border)] p-3 lg:sticky lg:top-[49px] lg:h-[calc(100vh-49px)] lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <ShiftRail shifts={shifts} selectedKey={selectedShiftKey} onSelect={loadShift} />
          </aside>
          <main className="min-w-0 px-4 py-7 md:px-10">
            <div className="mx-auto max-w-[1180px]">
              {!report && loadError ? (
                <div className="p-10 text-sm">
                  <p className="text-[var(--danger)]">Не удалось загрузить смену: {loadError}</p>
                  <button
                    className="mt-3 rounded-md border border-[var(--border)] px-3 py-1.5 text-[var(--muted)] hover:text-[var(--text)]"
                    onClick={() => (selectedShiftKey ? void loadShift(selectedShiftKey) : window.location.reload())}
                  >
                    Повторить
                  </button>
                </div>
              ) : !report && authRequired && !user ? (
                <div className="p-10 text-sm">
                  <p className="text-[var(--muted)]">Чтобы увидеть смены, войдите в систему.</p>
                  <button
                    className="mt-3 rounded-md border border-[var(--border)] px-3 py-1.5 text-[var(--muted)] hover:text-[var(--text)]"
                    onClick={() => setAuthOpen(true)}
                  >
                    Войти
                  </button>
                </div>
              ) : !report && shiftsLoaded && shifts.length === 0 ? (
                <p className="p-10 text-sm text-[var(--muted)]">Смен пока нет. Обратитесь к администратору.</p>
              ) : (
                <ShiftView
                  report={report}
                  summary={summary}
                  loadingSummary={loadingSummary}
                  categories={config?.categories ?? []}
                  theme={theme}
                  selectedStopId={selectedStopId}
                  onSelectStop={handleOpenStop}
                />
              )}
            </div>
          </main>
        </div>
      ) : (
        <LiveMonitor
          shifts={shifts}
          categories={config?.categories ?? []}
          theme={theme}
          onToast={showToast}
          canStart={canEdit}
        />
      )}

      <StopDrawer
        stop={selectedStop}
        categories={config?.categories ?? []}
        canEdit={canEdit}
        history={stopHistory}
        onClose={() => setSelectedStopId(null)}
        onSave={handleSaveDecision}
        onUndo={handleUndoDecision}
        onReclassify={handleReclassify}
      />

      <AuthModal
        open={authOpen}
        required={authRequired && !user}
        registrationOpen={registrationOpen}
        onClose={() => {
          setAuthOpen(false);
          setAuthNotice(null);
        }}
        onLogin={handleLogin}
        onRegister={handleRegister}
        notice={authNotice}
        demoRoles={demoRoles}
        onDemoRole={handleDemoRole}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md bg-[var(--text)] px-4 py-2.5 text-sm text-[var(--sheet)] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
export default App;

import { useCallback, useEffect, useState } from "react";
import { api, setToken } from "./api";
import { AuthModal } from "./components/AuthModal";
import { Header } from "./components/Header";
import { LiveMonitor } from "./components/LiveMonitor";
import { ShiftDashboard } from "./components/ShiftDashboard";
import { StopDrawer } from "./components/StopDrawer";
import type {
  AuthUser,
  ConfigResponse,
  ShiftAiSummary,
  ShiftReport,
  ShiftSummaryItem,
  StopDecision,
} from "./types";

export function App() {
  const [route, setRoute] = useState<"dashboard" | "live">(() =>
    window.location.pathname === "/live" ? "live" : "dashboard"
  );
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("anilop_theme");
    return saved === "light" ? "light" : "dark";
  });

  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [shifts, setShifts] = useState<ShiftSummaryItem[]>([]);
  const [selectedShiftKey, setSelectedShiftKey] = useState("");
  const [report, setReport] = useState<ShiftReport | null>(null);
  const [summary, setSummary] = useState<ShiftAiSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [stopHistory, setStopHistory] = useState<StopDecision[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("anilop_theme", theme);
  }, [theme]);

  useEffect(() => {
    const onPop = () => {
      setRoute(window.location.pathname === "/live" ? "live" : "dashboard");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (next: "dashboard" | "live") => {
    setRoute(next);
    const targetPath = next === "live" ? "/live" : "/";
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, "", targetPath);
    }
  };

  const loadShift = useCallback(async (key: string) => {
    const [m, s] = key.split("/");
    if (!m || !s) return;
    setSelectedShiftKey(key);
    window.history.replaceState(null, "", `${window.location.pathname}#${key}`);
    const rep = await api.getShift(m, s);
    setReport(rep);
    setLoadingSummary(true);
    try {
      const sum = await api.getSummary(m, s);
      setSummary(sum);
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const [cfg, me, list] = await Promise.all([api.getConfig(), api.getMe(), api.getShifts()]);
    setConfig(cfg);
    setUser(me.user);
    setShifts(list);

    const hashKey = decodeURIComponent(window.location.hash.slice(1));
    const initial =
      list.find((s) => s.key === hashKey) || list.find((s) => s.shift_id === "S01") || list[0];
    if (initial) {
      await loadShift(initial.key);
    }
  }, [loadShift]);

  useEffect(() => {
    refreshAll().catch((err) => showToast(err instanceof Error ? err.message : "Ошибка загрузки"));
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

  const handleSaveDecision = async (
    stopId: string,
    category: string,
    master: string,
    comment: string
  ) => {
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
      const [cfg, sum] = await Promise.all([
        api.getConfig(),
        api.getSummary(report.machine_id, report.shift_id),
      ]);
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
      const [cfg, sum] = await Promise.all([
        api.getConfig(),
        api.getSummary(report.machine_id, report.shift_id),
      ]);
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
    showToast(`Вы вошли как ${res.user.title}`);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    showToast("Вы вышли из системы");
  };

  const canEdit = !user || user.role === "master";
  const selectedStop = report?.stops.find((s) => s.record_id === selectedStopId) ?? null;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <Header
        route={route}
        onNavigate={navigate}
        shifts={shifts}
        selectedShiftKey={selectedShiftKey}
        onSelectShift={loadShift}
        onImport={handleImport}
        config={config}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
      />

      {route === "dashboard" ? (
        <ShiftDashboard
          report={report}
          shifts={shifts}
          summary={summary}
          loadingSummary={loadingSummary}
          theme={theme}
          selectedStopId={selectedStopId}
          onSelectShift={loadShift}
          onSelectStop={handleOpenStop}
          onAsk={(q) =>
            report
              ? api.askAi(report.machine_id, report.shift_id, q)
              : Promise.reject(new Error("Смена не выбрана"))
          }
        />
      ) : (
        <LiveMonitor shifts={shifts} canEdit={canEdit} onToast={showToast} />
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

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} onLogin={handleLogin} />

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[var(--text)] px-5 py-2.5 text-xs font-medium text-[var(--bg)] shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
export default App;

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, SVGRenderer]);
import type { ShiftReport } from "../types";
import { nf, reasonColor } from "../utils/format";

interface ChartsSectionProps {
  report: ShiftReport;
  theme: "dark" | "light";
}

export function ChartsSection({ report, theme }: ChartsSectionProps) {
  const tapeRef = useRef<HTMLDivElement | null>(null);
  const paretoRef = useRef<HTMLDivElement | null>(null);

  const perItem = report.produced ? report.ideal_min / report.produced : 0;
  const stopLoss = perItem
    ? Math.max(0, Math.round((report.planned_min - report.no_signal_min - report.run_min) / perItem))
    : 0;
  const speedLoss = perItem ? Math.max(0, Math.round((report.run_min - report.ideal_min) / perItem)) : 0;
  const noDataLoss = perItem ? Math.round(report.no_signal_min / perItem) : 0;

  useEffect(() => {
    if (!tapeRef.current) return;
    const chart = echarts.init(tapeRef.current, undefined, { renderer: "svg" });
    const textColor = theme === "dark" ? "#F5F5F7" : "#1D1D1F";
    const mutedColor = theme === "dark" ? "#86868B" : "#6E6E73";

    const seriesData = [
      { name: "Годные", value: report.good, color: "#30D158" },
      { name: "Брак", value: report.rejected, color: "#BF5AF2" },
      { name: "Медленные циклы", value: speedLoss, color: "#FF9F0A" },
      { name: "Остановки", value: stopLoss, color: "#FF375F" },
      { name: "Нет связи", value: noDataLoss, color: "#636366" },
    ].filter((s) => s.value > 0);

    chart.setOption({
      tooltip: {
        trigger: "item",
        backgroundColor: theme === "dark" ? "#1D1D1F" : "#FFFFFF",
        borderColor: theme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)",
        textStyle: { color: textColor, fontSize: 12 },
        formatter: (p: { seriesName: string; value: number }) =>
          `${p.seriesName}: <b>${nf(p.value, 0)} шт</b>`,
      },
      legend: {
        bottom: 0,
        textStyle: { color: mutedColor, fontSize: 11 },
        itemWidth: 10,
        itemHeight: 10,
      },
      grid: { left: 8, right: 16, top: 28, bottom: 38, containLabel: false },
      xAxis: {
        type: "value",
        max: Math.max(report.theoretical_max, report.target_good),
        axisLabel: { color: mutedColor, fontSize: 11 },
        splitLine: { lineStyle: { color: theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)" } },
      },
      yAxis: {
        type: "category",
        data: ["Выпуск"],
        show: false,
      },
      series: seriesData.map((s, idx) => ({
        name: s.name,
        type: "bar",
        stack: "total",
        barWidth: 28,
        itemStyle: {
          color: s.color,
          borderRadius: idx === 0 ? [8, 0, 0, 8] : idx === seriesData.length - 1 ? [0, 8, 8, 0] : 0,
        },
        data: [s.value],
        markLine:
          idx === 0
            ? {
                symbol: ["none", "none"],
                label: {
                  formatter: `План ${nf(report.target_good, 0)}`,
                  color: "#0071E3",
                  fontSize: 11,
                  fontWeight: 600,
                },
                lineStyle: { color: "#0071E3", width: 2, type: "dashed" },
                data: [{ xAxis: report.target_good }],
              }
            : undefined,
      })),
    });

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [report, theme, speedLoss, stopLoss, noDataLoss]);

  useEffect(() => {
    if (!paretoRef.current) return;
    const chart = echarts.init(paretoRef.current, undefined, { renderer: "svg" });
    const textColor = theme === "dark" ? "#F5F5F7" : "#1D1D1F";
    const mutedColor = theme === "dark" ? "#86868B" : "#6E6E73";

    const entries = Object.entries(report.minutes_by_reason)
      .filter(([, mins]) => mins > 0)
      .sort((a, b) => b[1] - a[1]);

    const totalMins = entries.reduce((acc, [, m]) => acc + m, 0);
    let running = 0;
    const cumulative = entries.map(([, m]) => {
      running += m;
      return totalMins ? Math.round((running / totalMins) * 100) : 0;
    });

    chart.setOption({
      tooltip: {
        trigger: "axis",
        backgroundColor: theme === "dark" ? "#1D1D1F" : "#FFFFFF",
        borderColor: theme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)",
        textStyle: { color: textColor, fontSize: 12 },
      },
      grid: { left: 40, right: 42, top: 24, bottom: 28 },
      xAxis: {
        type: "category",
        data: entries.length ? entries.map(([k]) => k) : ["Нет простоев"],
        axisLabel: { color: mutedColor, fontSize: 11 },
        axisLine: { lineStyle: { color: theme === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)" } },
      },
      yAxis: [
        {
          type: "value",
          name: "мин",
          nameTextStyle: { color: mutedColor, fontSize: 10 },
          axisLabel: { color: mutedColor, fontSize: 11 },
          splitLine: { lineStyle: { color: theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)" } },
        },
        {
          type: "value",
          min: 0,
          max: 100,
          axisLabel: { color: mutedColor, fontSize: 10, formatter: "{value}%" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Простой, мин",
          type: "bar",
          barMaxWidth: 38,
          data: entries.length
            ? entries.map(([k, v]) => ({
                value: v,
                itemStyle: { color: reasonColor(k), borderRadius: [8, 8, 0, 0] },
              }))
            : [0],
        },
        {
          name: "Накопленно, %",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbol: "circle",
          symbolSize: 6,
          itemStyle: { color: "#0071E3" },
          lineStyle: { color: "#0071E3", width: 2 },
          data: entries.length ? cumulative : [0],
        },
      ],
    });

    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [report.minutes_by_reason, theme]);

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="apple-card p-6">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-base font-semibold tracking-tight">Лента выпуска и потерь</h3>
          <span className="text-xs text-[var(--muted)]">
            максимум {nf(report.theoretical_max, 0)} шт
          </span>
        </div>
        <div ref={tapeRef} className="mt-3 h-40 w-full" />
      </div>

      <div className="apple-card p-6">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-base font-semibold tracking-tight">Парето простоев по причинам</h3>
          <span className="text-xs text-[var(--muted)]">
            всего {nf(report.stop_min, 0)} мин
          </span>
        </div>
        <div ref={paretoRef} className="mt-3 h-40 w-full" />
      </div>
    </div>
  );
}

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { ShiftReport } from "../types";
import { cssVar, nf } from "../utils/format";

echarts.use([BarChart, GridComponent, MarkLineComponent, TooltipComponent, SVGRenderer]);

export interface LossBreakdown {
  max: number;
  stops: number;
  nodata: number;
  speed: number;
  scrap: number;
  good: number;
}

/** Куда ушёл выпуск, в штуках: от теоретического максимума до годных. */
export function lossBreakdown(r: ShiftReport): LossBreakdown {
  const pp = r.produced > 0 ? r.ideal_min / r.produced : 0; // идеальных минут на деталь
  const toPcs = (min: number) => (pp > 0 ? Math.round(min / pp) : 0);
  const stops = toPcs(r.stop_min);
  const nodata = toPcs(r.no_signal_min);
  const speed = toPcs(Math.max(0, r.run_min - r.ideal_min));
  const scrap = r.rejected;
  const good = r.good;
  return { max: good + scrap + speed + stops + nodata, stops, nodata, speed, scrap, good };
}

export function LossChart({ report, theme }: { report: ShiftReport; theme: string }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!el.current) return;
    chart.current = echarts.init(el.current, undefined, { renderer: "svg" });
    const ro = new ResizeObserver(() => chart.current?.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      chart.current?.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    // тема переключается эффектом родителя, который срабатывает после нашего: ждём кадр, чтобы прочитать новые цвета
    const raf = requestAnimationFrame(() => draw());
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, theme]);

  function draw() {
    if (!chart.current) return;
    const b = lossBreakdown(report);
    const steps: [string, number, string][] = [
      // нормальное серое, потери одним тёмным тоном, годные зелёным: цвет не спорит с причинами простоя
      ["Максимум", b.max, cssVar("--run")],
      ["Простои", -b.stops, cssVar("--muted")],
      ...(b.nodata ? [["Нет данных", -b.nodata, cssVar("--faint")] as [string, number, string]] : []),
      ["Скорость", -b.speed, cssVar("--muted")],
      ["Брак", -b.scrap, cssVar("--muted")],
      ["Годные", b.good, cssVar("--good")],
    ];
    let level = 0;
    const base: number[] = [];
    const vals: { value: number; itemStyle: { color: string } }[] = [];
    steps.forEach(([, v, color], i) => {
      if (i === 0 || i === steps.length - 1) {
        base.push(0);
        vals.push({ value: Math.abs(v), itemStyle: { color } });
        level = Math.abs(v);
      } else {
        level += v;
        base.push(level);
        vals.push({ value: -v, itemStyle: { color } });
      }
    });
    const text = cssVar("--text");
    const muted = cssVar("--muted");
    const border = cssVar("--border");
    chart.current.setOption(
      {
        animationDuration: 600,
        grid: { left: 4, right: 8, top: 22, bottom: 4, containLabel: true },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "none" },
          formatter: (p: { dataIndex: number; seriesIndex: number }[]) => {
            const s = steps[p[0].dataIndex];
            const v = s[1];
            const hint: Record<string, string> = {
              Простои: "детали, не сделанные из-за остановок",
              Скорость: "детали, недоделанные из-за медленных циклов",
              Брак: "забраковал ОТК",
            };
            return `${s[0]}: ${v < 0 ? "−" : ""}${nf(Math.abs(v), 0)} шт${hint[s[0]] ? `<br/>${hint[s[0]]}` : ""}`;
          },
        },
        xAxis: {
          type: "category",
          data: steps.map((s) => s[0]),
          axisLine: { lineStyle: { color: border } },
          axisTick: { show: false },
          axisLabel: { color: muted, fontFamily: "Golos Text", fontSize: 12, interval: 0 },
        },
        yAxis: {
          type: "value",
          splitLine: { lineStyle: { color: border, type: "dashed" } },
          axisLabel: { color: muted, fontFamily: "Golos Text", fontSize: 11 },
        },
        series: [
          { type: "bar", stack: "w", data: base, itemStyle: { color: "transparent" }, silent: true },
          {
            type: "bar",
            stack: "w",
            data: vals,
            barWidth: "56%",
            itemStyle: { borderRadius: 3 },
            label: {
              show: true,
              position: "top",
              color: text,
              fontFamily: "Golos Text",
              fontWeight: 600,
              fontSize: 12,
              formatter: (p: { dataIndex: number }) => {
                const v = steps[p.dataIndex][1];
                return `${v < 0 ? "−" : ""}${nf(Math.abs(v), 0)}`;
              },
            },
            markLine: {
              symbol: "none",
              silent: true,
              lineStyle: { color: text, type: "dashed", width: 1 },
              label: {
                formatter: `план ${nf(report.target_good, 0)}`,
                color: text,
                fontFamily: "Golos Text",
                fontSize: 11,
                position: "insideEndTop",
              },
              data: [{ yAxis: report.target_good }],
            },
          },
        ],
      },
      true,
    );
  }

  return <div ref={el} className="h-64 w-full" role="img" aria-label="Куда ушёл выпуск: от максимума до годных" />;
}

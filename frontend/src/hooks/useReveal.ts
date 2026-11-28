import { useCallback, useRef, useState } from "react";

/**
 * Плавное появление блока при прокрутке.
 * Callback-ref: наблюдение начинается, когда элемент реально появился в DOM
 * (блоки дашборда рендерятся только после загрузки смены).
 */
export function useReveal<T extends HTMLElement>() {
  const [visible, setVisible] = useState(false);
  const observer = useRef<IntersectionObserver | null>(null);

  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    observer.current = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.current?.disconnect();
        }
      },
      { threshold: 0.05 }
    );
    observer.current.observe(el);
  }, []);

  return { ref, visible };
}

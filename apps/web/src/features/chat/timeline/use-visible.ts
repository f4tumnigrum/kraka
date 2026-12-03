import { type RefObject, useEffect, useState } from "react";

export function useVisible(target: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (element === null || typeof IntersectionObserver !== "function") {
      setVisible(true);
      return;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        setVisible(entries.some((entry) => entry.isIntersecting));
      },
      { rootMargin: "120px" },
    );
    watcher.observe(element);
    return () => {
      watcher.disconnect();
    };
  }, [target]);
  return visible;
}

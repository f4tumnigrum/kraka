import { useEffect, useId, useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";
import bevel from "./liquid-glass-map.svg";
const frost = "blur(var(--glass-surface-blur)) saturate(var(--glass-surface-saturation))";

export interface LiquidGlassProps extends ComponentProps<"div"> {
  readonly intensity?: number;
  readonly interactive?: boolean;
}

export function LiquidGlass({
  className,
  style,
  intensity = 1,
  interactive = true,
  children,
  ...props
}: LiquidGlassProps) {
  const filterId = `lg-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [loaded, setLoaded] = useState(false);
  const refract = intensity > 0 && Number.isFinite(intensity);
  const ready = refract && loaded;
  const filter = ready ? `${frost} url(#${filterId})` : frost;

  useEffect(() => {
    if (!refract || loaded) {
      return;
    }
    const image = new Image();
    image.onload = () => {
      setLoaded(true);
    };
    image.src = bevel;
    return () => {
      image.onload = null;
    };
  }, [refract, loaded]);

  return (
    <div
      data-slot="liquid-glass"
      data-lg-ready={ready ? "" : undefined}
      data-lg-interactive={interactive ? "" : undefined}
      className={cn("liquid-glass relative isolate rounded-xl shadow-(--glass-shadow)", className)}
      style={{ backdropFilter: filter, WebkitBackdropFilter: filter, ...style }}
      {...props}
    >
      {refract ? (
        <svg
          width="100%"
          height="100%"
          aria-hidden
          className="pointer-events-none absolute inset-0"
        >
          <defs>
            <filter
              id={filterId}
              x="0"
              y="0"
              width="100%"
              height="100%"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                href={bevel}
                width="100%"
                height="100%"
                preserveAspectRatio="none"
                result="bevel"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="bevel"
                scale={40 * intensity}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>
        </svg>
      ) : null}
      <div
        data-slot="liquid-glass-backdrop"
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit]"
      />
      {children}
      <span
        data-slot="liquid-glass-rim"
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-[inherit]"
      />
    </div>
  );
}

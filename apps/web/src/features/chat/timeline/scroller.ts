import {
  type Anchor,
  type Follow,
  easeToward,
  follow,
  indexAt,
  pinned,
  spacerOf,
} from "@kraka/interface-core";

export interface Surface {
  readonly viewport: HTMLElement;
  readonly content: HTMLElement;
  readonly spacer: HTMLElement;
  readonly sentinel: HTMLElement;
  readonly dock: HTMLElement;
}

export interface ScrollerOptions {
  readonly heights: Map<string, number>;
  readonly restore: Anchor | null;
  readonly inset: number;
  readonly screens: number;
  readonly onNear: (changes: ReadonlyMap<string, boolean>) => void;
  readonly onAway: (away: boolean) => void;
  readonly onTop: () => void;
  readonly onWidth: (width: number) => void;
}

const keys: readonly string[] = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
const awayGap = 160;
const userWindow = 250;
const settleWindow = 500;

function still(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export class Scroller {
  readonly #options: ScrollerOptions;
  readonly #elements = new Map<string, HTMLElement>();
  readonly #keys = new WeakMap<Element, string>();
  readonly #native: boolean;
  #surface: Surface | null = null;
  #range: IntersectionObserver | null = null;
  #sizes: ResizeObserver | null = null;

  #order: readonly string[] = [];
  #follow: Follow;
  #held: string | null = null;
  #placed = false;
  #first: { readonly key: string; readonly top: number } | null = null;
  #seek: Anchor | null = null;
  #last = 0;
  #user = -Infinity;
  #dragging = false;
  #chase: number | null = null;
  #chased = 0;
  #away = false;
  #pending: Map<string, boolean> | null = null;
  #width = 0;
  #snapUntil = 0;

  constructor(options: ScrollerOptions) {
    this.#options = options;
    this.#follow = follow(pinned, { kind: "opened", restore: options.restore });
    this.#native = typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");
  }

  attach(surface: Surface): () => void {
    const { viewport, sentinel, content } = surface;
    const abort = new AbortController();
    const range = new IntersectionObserver(this.#ranged, {
      root: viewport,
      rootMargin: `${String(this.#options.screens * 100)}% 0px`,
    });
    const edge = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this.#options.onTop();
        }
      },
      { root: viewport, rootMargin: "150% 0px 0px 0px" },
    );
    const sizes = new ResizeObserver(this.#resized);
    this.#surface = surface;
    this.#range = range;
    this.#sizes = sizes;
    this.#placed = false;
    this.#first = null;
    edge.observe(sentinel);
    sizes.observe(viewport);
    sizes.observe(surface.dock);
    sizes.observe(content);
    for (const element of this.#elements.values()) {
      range.observe(element);
      sizes.observe(element);
    }
    const signal = abort.signal;
    const passive = { passive: true, signal } as const;
    viewport.addEventListener("scroll", this.#scrolled, passive);
    viewport.addEventListener("wheel", this.#wheeled, passive);
    viewport.addEventListener("touchstart", this.#touched, passive);
    viewport.addEventListener("touchmove", this.#touched, passive);
    viewport.addEventListener("keydown", this.#keyed, { signal });
    viewport.addEventListener("focusin", this.#touched, { signal });
    viewport.addEventListener("pointerdown", this.#pressed, { signal });
    window.addEventListener("pointerup", this.#lifted, { signal });
    window.addEventListener("pointercancel", this.#lifted, { signal });
    return () => {
      abort.abort();
      range.disconnect();
      edge.disconnect();
      sizes.disconnect();
      if (this.#chase !== null) {
        cancelAnimationFrame(this.#chase);
        this.#chase = null;
      }
      if (this.#surface === surface) {
        this.#surface = null;
        this.#range = null;
        this.#sizes = null;
      }
    };
  }

  watch(key: string, element: HTMLElement): () => void {
    this.#elements.set(key, element);
    this.#keys.set(element, key);
    this.#range?.observe(element);
    this.#sizes?.observe(element);
    return () => {
      this.#range?.unobserve(element);
      this.#sizes?.unobserve(element);
      if (this.#elements.get(key) === element) {
        this.#elements.delete(key);
      }
    };
  }

  nearTop(): boolean {
    const view = this.#surface?.viewport;
    return view !== undefined && view.scrollTop < view.clientHeight * 1.5;
  }

  get pinned(): boolean {
    return this.#follow.mode === "pinned";
  }

  anchor(): Anchor | null {
    return this.#follow.mode === "pinned" ? null : (this.#reading() ?? this.#follow.anchor);
  }

  hold(key: string): void {
    this.#held = key;
    this.#seek = null;
    this.#follow = follow(this.#follow, { kind: "sent" });
    this.#settle(false);
  }

  latest(): void {
    const view = this.#surface?.viewport;
    this.#seek = null;
    this.#follow = follow(this.#follow, { kind: "latest" });
    if (view !== undefined && this.#end() - view.scrollTop > view.clientHeight * 1.5) {
      this.#snapUntil = performance.now() + settleWindow;
    }
    this.#settle(false);
  }

  seek(key: string, offset: number): void {
    this.#seek = { key, offset };
    this.#follow = { mode: "free", anchor: this.#seek };
    this.#settle(true);
  }

  commit(order: readonly string[]): void {
    const view = this.#surface?.viewport;
    if (view === undefined) {
      return;
    }
    const before = this.#first;
    this.#order = order;
    if (!this.#placed) {
      if (order.length === 0) {
        return;
      }
      this.#placed = true;
      this.#snapUntil = performance.now() + settleWindow;
      const restore = this.#follow.anchor;
      const slot = restore === null ? undefined : this.#elements.get(restore.key);
      if (restore !== null && slot !== undefined) {
        this.#seek = restore;
      } else {
        this.#follow = pinned;
      }
      this.#settle(true);
    } else {
      if (before !== null && order[0] !== before.key && this.#follow.mode === "free") {
        const slot = this.#elements.get(before.key);
        const grown = slot === undefined ? 0 : slot.offsetTop - before.top;
        if (grown > 0 && Math.abs(view.scrollTop - this.#last) < 1) {
          this.#set(this.#last + grown);
        }
      }
      this.#settle(false);
    }
    const head = order[0];
    const slot = head === undefined ? undefined : this.#elements.get(head);
    this.#first =
      head === undefined || slot === undefined ? null : { key: head, top: slot.offsetTop };
  }

  #set(top: number): void {
    const view = this.#surface?.viewport;
    if (view !== undefined) {
      view.scrollTop = top;
      this.#last = view.scrollTop;
    }
  }

  #end(): number {
    const view = this.#surface?.viewport;
    return view === undefined ? 0 : Math.max(0, view.scrollHeight - view.clientHeight);
  }

  #reading(): Anchor | null {
    const order = this.#order;
    const view = this.#surface?.viewport;
    if (order.length === 0 || view === undefined) {
      return null;
    }
    const top = (index: number): number => this.#elements.get(order[index] ?? "")?.offsetTop ?? 0;
    const index = indexAt(order.length, top, view.scrollTop);
    const key = order[index];
    return key === undefined ? null : { key, offset: top(index) - view.scrollTop };
  }

  #spacer(): void {
    const surface = this.#surface;
    if (this.#held === null || surface === null) {
      return;
    }
    const { viewport, spacer, dock } = surface;
    const inset = this.#options.inset;
    const slot = this.#elements.get(this.#held);
    if (slot === undefined || !slot.isConnected) {
      this.#held = null;
      spacer.style.height = "0px";
      return;
    }
    const size = spacerOf(
      viewport.clientHeight - dock.offsetHeight,
      spacer.offsetTop - slot.offsetTop,
      inset,
    );
    const next = `${String(size)}px`;
    if (spacer.style.height !== next) {
      spacer.style.height = next;
    }
    if (size === 0) {
      this.#held = null;
    }
  }

  #settle(snap: boolean): void {
    const view = this.#surface?.viewport;
    if (!this.#placed || view === undefined) {
      return;
    }
    this.#spacer();
    if (this.#follow.mode === "pinned") {
      const distance = this.#end() - view.scrollTop;
      const settling = performance.now() < this.#snapUntil;
      if (snap || settling || still() || Math.abs(distance) > view.clientHeight * 1.5) {
        this.#set(this.#end());
      } else if (Math.abs(distance) > 0.5) {
        this.#run();
      }
    } else {
      const target = this.#seek ?? (this.#native ? null : this.#follow.anchor);
      const slot = target === null ? undefined : this.#elements.get(target.key);
      if (target !== null && slot !== undefined) {
        const drift = slot.offsetTop - view.scrollTop - target.offset;
        if (Math.abs(drift) > 0.5) {
          this.#set(view.scrollTop + drift);
        }
      }
    }
    this.#report();
  }

  #run(): void {
    if (this.#chase !== null) {
      return;
    }
    this.#chased = performance.now();
    const step = (now: number): void => {
      this.#chase = null;
      const view = this.#surface?.viewport;
      if (view === undefined || this.#follow.mode !== "pinned") {
        return;
      }
      const target = this.#end();
      const next = easeToward(view.scrollTop, target, now - this.#chased);
      this.#chased = now;
      this.#set(next);
      if (Math.abs(target - view.scrollTop) > 0.5) {
        this.#chase = requestAnimationFrame(step);
      }
    };
    this.#chase = requestAnimationFrame(step);
  }

  #report(): void {
    const view = this.#surface?.viewport;
    if (view === undefined) {
      return;
    }
    const away = this.#follow.mode === "free" && this.#end() - view.scrollTop > awayGap;
    if (away !== this.#away) {
      this.#away = away;
      this.#options.onAway(away);
    }
  }

  readonly #ranged = (entries: readonly IntersectionObserverEntry[]): void => {
    let changes = this.#pending;
    for (const entry of entries) {
      const key = this.#keys.get(entry.target);
      if (key !== undefined) {
        changes ??= new Map();
        changes.set(key, entry.isIntersecting);
      }
    }
    if (changes === null || this.#pending !== null) {
      return;
    }
    this.#pending = changes;
    queueMicrotask(() => {
      const ready = this.#pending;
      this.#pending = null;
      if (ready !== null && this.#surface !== null) {
        this.#options.onNear(ready);
      }
    });
  };

  readonly #resized = (entries: readonly ResizeObserverEntry[]): void => {
    const surface = this.#surface;
    if (surface === null) {
      return;
    }
    const { viewport, content } = surface;
    const heights = this.#options.heights;
    for (const entry of entries) {
      const target = entry.target;
      if (target === content) {
        const width = entry.contentRect.width;
        if (Math.abs(width - this.#width) >= 1) {
          this.#width = width;
          this.#options.onWidth(width);
        }
        continue;
      }
      if (target === viewport) {
        continue;
      }
      const key = this.#keys.get(target);
      if (key !== undefined && (target as HTMLElement).dataset["mounted"] !== undefined) {
        const size = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
        if (size > 0) {
          heights.set(key, Math.round(size * 100) / 100);
        }
      }
    }
    this.#settle(false);
  };

  readonly #scrolled = (): void => {
    const view = this.#surface?.viewport;
    if (view === undefined) {
      return;
    }
    const top = view.scrollTop;
    const up = top < this.#last - 0.5;
    const down = top > this.#last + 0.5;
    this.#last = top;
    const gap = this.#end() - top;
    const driven = this.#dragging || performance.now() - this.#user < userWindow;
    if (driven && (up || down)) {
      this.#seek = null;
      this.#follow = follow(this.#follow, { kind: "moved", up, gap, anchor: this.#reading() });
    } else if (this.#follow.mode === "free" && this.#seek === null) {
      this.#follow =
        down && gap <= 1
          ? pinned
          : { mode: "free", anchor: this.#reading() ?? this.#follow.anchor };
    }
    this.#report();
  };

  readonly #wheeled = (event: WheelEvent): void => {
    this.#user = performance.now();
    this.#snapUntil = 0;
    if (
      event.deltaY < 0 &&
      this.#follow.mode === "pinned" &&
      (this.#surface?.viewport.scrollTop ?? 0) > 0
    ) {
      this.#seek = null;
      this.#follow = { mode: "free", anchor: this.#reading() };
      this.#report();
    }
  };

  readonly #touched = (): void => {
    this.#user = performance.now();
  };

  readonly #keyed = (event: KeyboardEvent): void => {
    if (keys.includes(event.key)) {
      this.#user = performance.now();
    }
  };

  readonly #pressed = (event: PointerEvent): void => {
    this.#user = performance.now();
    this.#snapUntil = 0;
    if (event.target === this.#surface?.viewport) {
      this.#dragging = true;
    }
  };

  readonly #lifted = (): void => {
    if (this.#dragging) {
      this.#dragging = false;
      this.#user = performance.now();
    }
  };
}

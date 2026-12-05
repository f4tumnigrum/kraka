const settleMs = 220;

export function focusComposer(): void {
  setTimeout(() => {
    document.querySelector<HTMLTextAreaElement>('[data-slot="composer"] textarea')?.focus();
  }, settleMs);
}

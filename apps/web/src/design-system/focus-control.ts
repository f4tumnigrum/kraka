export function focusSettingControl(row: HTMLElement): void {
  const controls = row.querySelector<HTMLElement>("[data-slot=row-control]") ?? row;
  const enabled = ':not(:disabled):not([aria-disabled="true"])';
  const control =
    controls.querySelector<HTMLElement>(`input[type="radio"]:checked${enabled}`) ??
    controls.querySelector<HTMLElement>(`[role="combobox"]${enabled}`) ??
    controls.querySelector<HTMLElement>(
      `:is(button, input:not([type="hidden"]), [tabindex="0"])${enabled}`,
    );
  (control ?? row).focus({ preventScroll: true });
}

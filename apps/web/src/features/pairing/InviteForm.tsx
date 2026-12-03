import { type FormEvent, useId, useState } from "react";
import { Button } from "../../components/ui/button";
import { TextField } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";

export function InviteForm({ onOffer }: { readonly onOffer: (link: string) => boolean }) {
  const text = useText();
  const id = useId();
  const [value, setValue] = useState("");
  const [rejected, setRejected] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const accepted = onOffer(value.trim());
    setRejected(!accepted);
    if (accepted) setValue("");
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <p className="text-ui-caption text-muted-foreground">{text.pairing.noInvite}</p>
      <label htmlFor={id} className="text-ui-label">
        {text.pairing.link}
      </label>
      <div className="flex items-center gap-2">
        <TextField
          id={id}
          value={value}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={rejected}
          onChange={(event) => {
            setValue(event.target.value);
            setRejected(false);
          }}
        />
        <Button type="submit" size="sm" disabled={value.trim() === ""}>
          {text.pairing.useLink}
        </Button>
      </div>
      {rejected ? (
        <p role="alert" className="text-ui-caption text-destructive">
          {text.pairing.badLink}
        </p>
      ) : null}
    </form>
  );
}

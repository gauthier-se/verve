import { useId } from "react";

interface ChoiceProps {
  type: "radio" | "checkbox";
  name: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A radio button or a checkbox, with its label and description. */
export function Choice({
  type,
  name,
  label,
  description,
  checked,
  onChange,
}: ChoiceProps) {
  const descriptionId = useId();

  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <input
        type={type}
        name={name}
        checked={checked}
        aria-describedby={descriptionId}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
      />
      <span className="flex flex-col gap-1">
        <span className="font-medium">{label}</span>
        <span id={descriptionId} className="text-muted-foreground">
          {description}
        </span>
      </span>
    </label>
  );
}

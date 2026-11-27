import { type FormEvent, useState } from "react";
import type { OrderLine } from "../api/types";

export type SaveResult = { ok: true; line: OrderLine } | { ok: false; error: string };

interface Props {
  line: OrderLine;
  onSave: (quantity: number) => Promise<SaveResult>;
}

function errorMessage(error: string, packSize: number): string {
  switch (error) {
    case "INVALID_QUANTITY":
      return "Enter a whole number from 1 to 999.";
    case "NOT_PACK_MULTIPLE":
      return `Quantity must be a multiple of ${packSize}.`;
    case "ORDER_NOT_EDITABLE":
      return "This order can no longer be changed.";
    default:
      return "Something went wrong. Please try again.";
  }
}

export function QuantityEditor({ line, onSave }: Props) {
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      setResult(await onSave(Number(quantity)));
    } catch {
      setResult({ ok: false, error: "UNKNOWN" });
    } finally {
      setSaving(false);
    }
  }

  // noValidate: invalid quantities must reach onSave, so that our own messages are shown.
  return (
    <form onSubmit={handleSubmit} noValidate>
      <p>{line.description}</p>
      <label>
        Quantity
        <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      </label>
      <button type="submit" disabled={saving}>
        Save
      </button>
      {result?.ok === false && <p role="alert">{errorMessage(result.error, line.packSize)}</p>}
      {result?.ok === true && <p role="status">Saved</p>}
    </form>
  );
}

"use client";

import { useEffect, type ChangeEvent, type InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/field";

export type FormattedNumberOptions = {
  allowDecimal?: boolean;
  allowNegative?: boolean;
  maxDecimals?: number;
};

type FormattedNumberInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "inputMode" | "value" | "onChange"
> &
  FormattedNumberOptions & {
    value: string | number | null | undefined;
    onValueChange: (rawNumeric: string) => void;
  };

// Koma hanya pemisah tampilan; state parent selalu menyimpan teks angka mentah.
export function stripThousandCommas(value: string): string {
  return value.replace(/,/g, "");
}

export function formatThousandCommas(
  rawNumeric: string,
  options: FormattedNumberOptions = {},
): string {
  const {
    allowDecimal = false,
    allowNegative = false,
    maxDecimals = 2,
  } = options;
  const decimalLimit = Number.isFinite(maxDecimals)
    ? Math.max(0, Math.floor(maxDecimals))
    : 2;
  const cleanValue = stripThousandCommas(rawNumeric);
  const negative = allowNegative && cleanValue.startsWith("-") ? "-" : "";
  const unsignedValue = cleanValue.replace(/-/g, "");
  const parts = unsignedValue.split(".");
  const integerDigits = (parts[0] ?? "").replace(/\D/g, "");
  const hasDecimalPoint = allowDecimal && decimalLimit > 0 && parts.length > 1;
  const fractionDigits = hasDecimalPoint
    ? parts.slice(1).join("").replace(/\D/g, "").slice(0, decimalLimit)
    : "";
  const groupedInteger = integerDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return `${negative}${groupedInteger}${hasDecimalPoint ? `.${fractionDigits}` : ""}`;
}

function formattedCaretPosition(
  value: string,
  rawCharactersBeforeCaret: number,
) {
  if (rawCharactersBeforeCaret === 0) return 0;
  let rawCharactersSeen = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== ",") rawCharactersSeen += 1;
    if (rawCharactersSeen === rawCharactersBeforeCaret) return index + 1;
  }
  return value.length;
}

export function FormattedNumberInput({
  value,
  onValueChange,
  allowDecimal = false,
  allowNegative = false,
  maxDecimals = 2,
  ...inputProps
}: FormattedNumberInputProps) {
  const rawValue = value === null || value === undefined ? "" : String(value);
  const options = { allowDecimal, allowNegative, maxDecimals };
  const formattedValue = formatThousandCommas(rawValue, options);
  const normalizedValue = stripThousandCommas(formattedValue);

  useEffect(() => {
    if (normalizedValue !== rawValue) onValueChange(normalizedValue);
  }, [normalizedValue, onValueChange, rawValue]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const caret = input.selectionStart ?? input.value.length;
    const rawCharactersBeforeCaret = stripThousandCommas(
      input.value.slice(0, caret),
    ).length;
    const nextRawValue = stripThousandCommas(input.value);
    const nextFormattedValue = formatThousandCommas(nextRawValue, options);
    onValueChange(stripThousandCommas(nextFormattedValue));

    requestAnimationFrame(() => {
      const nextCaret = formattedCaretPosition(
        nextFormattedValue,
        rawCharactersBeforeCaret,
      );
      input.setSelectionRange(nextCaret, nextCaret);
    });
  }

  return (
    <Input
      {...inputProps}
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      value={formattedValue}
      onChange={handleChange}
    />
  );
}

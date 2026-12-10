"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { formatIndicatorNumber } from "@/lib/numeric-input";

// Indicator value box (baseline / target / achieved). Display only: while focused it shows the
// raw value, otherwise the 1,234,567.00 form. onChange / onBlur and the stored value are the
// caller's, exactly as with a plain <Input>. Anything that is not a plain number shows unchanged.
export function IndicatorValueInput({
  value,
  onFocus,
  onBlur,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value"> & { value: string | null | undefined }) {
  const [focused, setFocused] = React.useState(false);
  const raw = value ?? "";
  return (
    <Input
      {...props}
      value={focused ? raw : formatIndicatorNumber(raw)}
      onFocus={(e) => { setFocused(true); onFocus?.(e); }}
      onBlur={(e) => { setFocused(false); onBlur?.(e); }}
    />
  );
}

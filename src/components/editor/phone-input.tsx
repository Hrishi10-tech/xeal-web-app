"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Country {
  iso: string;
  name: string;
  dial: string;
  /** Allowed national-number length (digits after the country code). */
  min: number;
  max: number;
}

// Order matters for parsing: when several countries share a code (+1, +7), the first one wins.
export const COUNTRIES: Country[] = [
  { iso: "IN", name: "India", dial: "91", min: 10, max: 10 },
  { iso: "US", name: "United States", dial: "1", min: 10, max: 10 },
  { iso: "CA", name: "Canada", dial: "1", min: 10, max: 10 },
  { iso: "GB", name: "United Kingdom", dial: "44", min: 10, max: 10 },
  { iso: "AU", name: "Australia", dial: "61", min: 9, max: 9 },
  { iso: "AE", name: "United Arab Emirates", dial: "971", min: 9, max: 9 },
  { iso: "SA", name: "Saudi Arabia", dial: "966", min: 9, max: 9 },
  { iso: "QA", name: "Qatar", dial: "974", min: 8, max: 8 },
  { iso: "KW", name: "Kuwait", dial: "965", min: 8, max: 8 },
  { iso: "OM", name: "Oman", dial: "968", min: 8, max: 8 },
  { iso: "BH", name: "Bahrain", dial: "973", min: 8, max: 8 },
  { iso: "SG", name: "Singapore", dial: "65", min: 8, max: 8 },
  { iso: "MY", name: "Malaysia", dial: "60", min: 9, max: 10 },
  { iso: "ID", name: "Indonesia", dial: "62", min: 9, max: 12 },
  { iso: "PH", name: "Philippines", dial: "63", min: 10, max: 10 },
  { iso: "TH", name: "Thailand", dial: "66", min: 9, max: 9 },
  { iso: "VN", name: "Vietnam", dial: "84", min: 9, max: 10 },
  { iso: "CN", name: "China", dial: "86", min: 11, max: 11 },
  { iso: "HK", name: "Hong Kong", dial: "852", min: 8, max: 8 },
  { iso: "JP", name: "Japan", dial: "81", min: 10, max: 10 },
  { iso: "KR", name: "South Korea", dial: "82", min: 9, max: 10 },
  { iso: "PK", name: "Pakistan", dial: "92", min: 10, max: 10 },
  { iso: "BD", name: "Bangladesh", dial: "880", min: 10, max: 10 },
  { iso: "LK", name: "Sri Lanka", dial: "94", min: 9, max: 9 },
  { iso: "NP", name: "Nepal", dial: "977", min: 10, max: 10 },
  { iso: "DE", name: "Germany", dial: "49", min: 10, max: 11 },
  { iso: "FR", name: "France", dial: "33", min: 9, max: 9 },
  { iso: "IT", name: "Italy", dial: "39", min: 9, max: 10 },
  { iso: "ES", name: "Spain", dial: "34", min: 9, max: 9 },
  { iso: "NL", name: "Netherlands", dial: "31", min: 9, max: 9 },
  { iso: "BE", name: "Belgium", dial: "32", min: 9, max: 9 },
  { iso: "CH", name: "Switzerland", dial: "41", min: 9, max: 9 },
  { iso: "SE", name: "Sweden", dial: "46", min: 9, max: 9 },
  { iso: "IE", name: "Ireland", dial: "353", min: 9, max: 9 },
  { iso: "PT", name: "Portugal", dial: "351", min: 9, max: 9 },
  { iso: "PL", name: "Poland", dial: "48", min: 9, max: 9 },
  { iso: "RU", name: "Russia", dial: "7", min: 10, max: 10 },
  { iso: "TR", name: "Turkey", dial: "90", min: 10, max: 10 },
  { iso: "IL", name: "Israel", dial: "972", min: 9, max: 9 },
  { iso: "EG", name: "Egypt", dial: "20", min: 10, max: 10 },
  { iso: "NG", name: "Nigeria", dial: "234", min: 10, max: 10 },
  { iso: "KE", name: "Kenya", dial: "254", min: 9, max: 9 },
  { iso: "ZA", name: "South Africa", dial: "27", min: 9, max: 9 },
  { iso: "BR", name: "Brazil", dial: "55", min: 10, max: 11 },
  { iso: "MX", name: "Mexico", dial: "52", min: 10, max: 10 },
  { iso: "AR", name: "Argentina", dial: "54", min: 10, max: 11 },
  { iso: "NZ", name: "New Zealand", dial: "64", min: 8, max: 10 },
];

const DEFAULT_COUNTRY = COUNTRIES[0];

/** Split a stored E.164 number ("+919812345678") into its country and national digits. */
function parse(value: string): { country: Country; national: string } {
  const digits = value.replace(/\D/g, "");
  if (!digits) return { country: DEFAULT_COUNTRY, national: "" };
  const match = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial));
  return match ? { country: match, national: digits.slice(match.dial.length) } : { country: DEFAULT_COUNTRY, national: digits };
}

function lengthError(country: Country, national: string): string | null {
  if (!national || (national.length >= country.min && national.length <= country.max)) return null;
  const len = country.min === country.max ? `${country.min}` : `${country.min}–${country.max}`;
  return `Enter a ${len}-digit mobile number for ${country.name}.`;
}

/** Validation message for a stored number, or null when it's empty or valid. */
export function phoneError(value: string | null | undefined): string | null {
  const { country, national } = parse(value ?? "");
  return lengthError(country, national);
}

export function PhoneInput({
  value,
  onChange,
  className,
}: {
  value: string;
  /** Receives the full number in international format, e.g. "+919812345678", or "" when empty. */
  onChange: (value: string) => void;
  className?: string;
}) {
  const parsed = parse(value);
  // Shared codes (+1 = US/Canada) can't be told apart from the number, so remember the user's pick.
  const [iso, setIso] = useState(parsed.country.iso);
  const picked = COUNTRIES.find((c) => c.iso === iso) ?? DEFAULT_COUNTRY;
  const country = !parsed.national || picked.dial === parsed.country.dial ? picked : parsed.country;
  const national = parsed.national;
  const emit = (c: Country, n: string) => onChange(n ? `+${c.dial}${n}` : "");
  const error = lengthError(country, national);

  return (
    <div className={cn("space-y-1", className)}>
      <div className="flex gap-2">
        <div className="relative shrink-0">
          <div
            aria-hidden
            className="flex h-11 md:h-9 items-center gap-1 rounded-lg border border-input bg-input/30 px-2 text-sm"
          >
            <span className="font-medium">{country.iso}</span>
            <span className="text-muted-foreground">+{country.dial}</span>
            <span className="text-muted-foreground">▾</span>
          </div>
          <select
            value={country.iso}
            onChange={(e) => {
              const next = COUNTRIES.find((c) => c.iso === e.target.value) ?? DEFAULT_COUNTRY;
              setIso(next.iso);
              emit(next, national.slice(0, next.max));
            }}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label="Country code"
          >
            {COUNTRIES.map((c) => (
              <option key={c.iso} value={c.iso}>
                {c.name} (+{c.dial})
              </option>
            ))}
          </select>
        </div>
        <Input
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="Mobile for SMS code (optional)"
          value={national}
          maxLength={country.max}
          onChange={(e) => emit(country, e.target.value.replace(/\D/g, "").slice(0, country.max))}
          aria-label="Mobile number"
          aria-invalid={Boolean(error)}
          className="h-11 md:h-9 min-w-0"
        />
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

"use client";

import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { appendStop } from "@/lib/page-view";
import { PLACES } from "@/lib/places";
import { ROAD_NETWORK } from "@/lib/road-network";
import { routeForStops } from "@/lib/routing";
import { RUN_COLORS } from "@/lib/run-colors";
import { fieldsFromRun, formToInput, type RunFormFields } from "@/lib/run-form";
import { parseDuration } from "@/lib/run-metrics";
import { checkNotesAndColor } from "@/lib/run-validation";
import { skyrimMiles } from "@/lib/skyrim-miles";
import type { Run, RunInput } from "@/lib/types";
import { distanceIn, formatPace, formatSpeed, toMiles, type Unit, UNIT_TEXT } from "@/lib/units";
import { cn } from "@/lib/utils";

interface Props {
  initial?: Run;
  stops: string[];
  onStopsChange: (stops: string[]) => void;
  onSubmit: (input: RunInput) => Promise<{ errors?: Record<string, string> }>;
  onCancel: () => void;
  /** Tracked runs: only notes and color can be edited; there are no stops and no route preview. */
  trackedOnly?: boolean;
  /** The page's unit when the form opens; the form keeps it (stored in miles either way). */
  unit: Unit;
}

const PLACES_BY_NAME = [...PLACES].sort((a, b) => a.name.localeCompare(b.name));
const heading = "font-cinzel text-[11px] uppercase tracking-[0.2em] text-sky-gold";
const fieldLabel = "font-cinzel text-[10px] uppercase tracking-[0.16em] text-sky-muted";

/** Which error key (the server's field name) belongs to each form field. */
const ERROR_KEY: Partial<Record<keyof RunFormFields, string>> = { time: "durationSec", distance: "distanceMi", incline: "inclinePct" };
const errorKeyOf = (key: keyof RunFormFields) => ERROR_KEY[key] ?? key;

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="mt-1 font-fell text-xs text-red-300">{msg}</p> : null;
}

function PlaceSelect({
  value,
  onChange,
  placeholder,
  exclude,
}: {
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  exclude?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-full font-fell" size="sm">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {PLACES_BY_NAME.filter((p) => p.id !== exclude).map((p) => (
          <SelectItem key={p.id} value={p.id} className="font-fell">
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-sky-border bg-sky-bg/60 px-2 py-1.5">
      <div className={fieldLabel}>{label}</div>
      <div className="font-cinzel text-sm text-sky-parchment">{value}</div>
    </div>
  );
}

/** Logs or edits a run in the sidebar; stops are lifted so map clicks can add them. */
export function RunForm({ initial, stops, onStopsChange, onSubmit, onCancel, trackedOnly, unit }: Props) {
  const [fields, setFields] = useState<RunFormFields>(() => fieldsFromRun(initial, new Date(), unit));
  const formUnit = fields.unit; // fixed when the form opened, even if another tab switches units
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [errorStops, setErrorStops] = useState<string[] | null>(null); // the stops the errors were about
  const [busy, setBusy] = useState(false);

  // Editing a field clears its error; a stops error shows only while the stops are unchanged.
  const clearError = (key: string) =>
    setErrors((errs) => {
      if (!(key in errs)) return errs;
      const next = { ...errs };
      delete next[key];
      return next;
    });
  const showErrors = (errs: Record<string, string>) => {
    setErrors(errs);
    setErrorStops(stops);
  };
  const stopsError = stops === errorStops ? errors.stops : undefined;

  const set = (key: keyof RunFormFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFields((f) => ({ ...f, [key]: e.target.value }));
    clearError(errorKeyOf(key));
  };
  const setColor = (color: string | null) => {
    setFields((f) => ({ ...f, color }));
    clearError("color");
  };

  const route = useMemo(() => (stops.length >= 2 ? routeForStops(ROAD_NETWORK, stops) : null), [stops]);
  const durationSec = parseDuration(fields.time);
  const distanceMi = toMiles(Number(fields.distance), formUnit);
  const haveBoth = durationSec !== null && fields.distance.trim() !== "" && distanceMi > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (trackedOnly && initial) {
      const errs: Record<string, string> = {};
      const { notes } = checkNotesAndColor({ notes: fields.notes, color: fields.color }, errs);
      if (Object.keys(errs).length) {
        showErrors(errs);
        return;
      }
      const { date, stops: runStops, durationSec, distanceMi, inclinePct, calories } = initial;
      await send({
        date,
        stops: runStops,
        durationSec,
        distanceMi,
        ...(inclinePct !== undefined && { inclinePct }),
        ...(calories !== undefined && { calories }),
        ...(notes && { notes }),
        ...(fields.color && { color: fields.color }),
      });
      return;
    }
    const v = formToInput(fields, stops, initial);
    if (!v.ok) {
      showErrors(v.errors);
      return;
    }
    await send(v.value);
  };
  const send = async (input: RunInput) => {
    setBusy(true);
    setErrors({});
    const result = await onSubmit(input);
    setBusy(false);
    if (result.errors) showErrors(result.errors);
  };

  const textField = (key: keyof RunFormFields, label: string, props: React.ComponentProps<typeof Input> = {}) => {
    const errorKey = errorKeyOf(key);
    return (
      <div>
        <Label htmlFor={`run-${key}`} className={fieldLabel}>
          {label}
        </Label>
        <Input
          id={`run-${key}`}
          value={(fields[key] as string) ?? ""}
          onChange={set(key)}
          aria-invalid={Boolean(errors[errorKey])}
          className="mt-1 h-8 font-fell"
          {...props}
        />
        <FieldError msg={errors[errorKey]} />
      </div>
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 px-4 py-4" noValidate>
      <div className="flex items-baseline justify-between">
        <h2 className={heading}>{initial ? "Edit run" : "Log a run"}</h2>
        <button
          type="button"
          onClick={onCancel}
          className="font-cinzel text-[10px] uppercase tracking-[0.2em] text-sky-muted hover:text-sky-gold"
        >
          Cancel
        </button>
      </div>

      {!trackedOnly && (
        <>
          <div>
            <div className={fieldLabel}>Stops</div>
            <ol className="mt-1 flex flex-col gap-1.5">
              {stops.map((id, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <span className="w-4 text-right font-cinzel text-[11px] text-sky-muted">{i + 1}</span>
                  <PlaceSelect
                    value={id}
                    placeholder="Choose a place"
                    onChange={(next) => onStopsChange(stops.map((s, k) => (k === i ? next : s)))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove stop ${i + 1}`}
                    onClick={() => onStopsChange(stops.filter((_, k) => k !== i))}
                  >
                    <X />
                  </Button>
                </li>
              ))}
              <li className="flex items-center gap-1.5">
                <span className="w-4" />
                <PlaceSelect
                  value=""
                  placeholder={stops.length === 0 ? "+ starting point" : "+ stop"}
                  exclude={stops[stops.length - 1]}
                  onChange={(id) => onStopsChange(appendStop(stops, id))}
                />
                <span className="size-6" />
              </li>
            </ol>
            <p className="mt-1 font-fell text-xs italic text-sky-muted">or click icons on the map</p>
            <FieldError msg={stopsError} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            {textField("date", "Date", { type: "date", className: "mt-1 h-8 font-fell [color-scheme:dark]" })}
            {textField("time", "Time", { placeholder: "48:10" }) /* full keyboard: phone number pads have no colon */}
            {textField("distance", UNIT_TEXT[formUnit].formDistance, { placeholder: formUnit === "km" ? "8.4" : "5.2", inputMode: "decimal" })}
            {textField("incline", "Incline %", { placeholder: "optional", inputMode: "decimal" })}
            {textField("calories", "Calories", { placeholder: "optional", inputMode: "numeric" })}
          </div>
        </>
      )}

      <div>
        <Label htmlFor="run-notes" className={fieldLabel}>
          Notes
        </Label>
        <Textarea
          id="run-notes"
          value={fields.notes}
          onChange={set("notes")}
          rows={2}
          className="mt-1 font-fell"
          aria-invalid={Boolean(errors.notes)}
        />
        <FieldError msg={errors.notes} />
      </div>

      <div>
        <div className={fieldLabel}>Route color</div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {!trackedOnly && (
            <button
              type="button"
              aria-pressed={fields.color === null}
              onClick={() => setColor(null)}
              className={cn(
                "h-6 border border-sky-border px-1.5 font-cinzel text-[10px] uppercase tracking-wider text-sky-muted",
                fields.color === null && "border-sky-gold text-sky-gold",
              )}
            >
              Auto
            </button>
          )}
          {RUN_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              aria-pressed={fields.color === c}
              onClick={() => setColor(c)}
              className={cn(
                "size-6 border border-sky-parchment/30",
                fields.color === c && "ring-2 ring-sky-gold ring-offset-1 ring-offset-sky-surface",
              )}
              style={{ background: c }}
            />
          ))}
        </div>
        <FieldError msg={errors.color} />
      </div>

      {!trackedOnly && (
        <div className="grid grid-cols-3 gap-2">
          <Readout label="Speed" value={haveBoth ? formatSpeed(distanceMi, durationSec, formUnit) : "—"} />
          <Readout label="Pace" value={haveBoth ? formatPace(distanceMi, durationSec, formUnit) : "—"} />
          <Readout label={UNIT_TEXT[formUnit].storyShort} value={route ? distanceIn(skyrimMiles(route.lengthPx), formUnit).toFixed(1) : "—"} />
        </div>
      )}

      <FieldError msg={errors.form} />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} className="flex-1 font-cinzel uppercase tracking-[0.12em]">
          {busy ? "Saving…" : initial ? "Save changes" : "Log run"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

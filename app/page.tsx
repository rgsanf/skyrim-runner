"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RunForm } from "@/components/forms/RunForm";
import { MapLightSwitch } from "@/components/map/MapLightSwitch";
import { type RunHover, SkyrimMap } from "@/components/map/SkyrimMap";
import { Button } from "@/components/ui/button";
import { OwnerSignIn } from "@/components/sidebar/OwnerSignIn";
import { RedrawButton } from "@/components/sidebar/RedrawButton";
import { RunDetails } from "@/components/sidebar/RunDetails";
import { RunList } from "@/components/sidebar/RunList";
import { StatsPanel } from "@/components/sidebar/StatsPanel";
import { UnitSwitch } from "@/components/sidebar/UnitSwitch";
import { WeeklyChart } from "@/components/sidebar/WeeklyChart";
import { useOwner } from "@/hooks/useOwner";
import { useRuns } from "@/hooks/useRuns";
import { useMapLight } from "@/hooks/useMapLight";
import { useUnit } from "@/hooks/useUnit";
import { appendStop, focusFor, highlightFor, mapRunsFor, stopNames, trackedListLabel } from "@/lib/page-view";
import { ROAD_NETWORK, ROAD_NETWORK_GAME } from "@/lib/road-network";
import { routeForStops } from "@/lib/routing";
import { summarize, weeklyMiles } from "@/lib/stats";
import type { RunInput } from "@/lib/types";

type FormState = { mode: "closed" } | { mode: "create" } | { mode: "edit"; runId: string };

/**
 * Scrolls the sidebar to put a run's row at its top, where the sidebar scrolls on its own beside
 * the map; on a narrow screen the whole page scrolls instead, and the map stays in view.
 */
function revealInSidebar(aside: HTMLElement | null, id: string) {
  if (!aside || !["auto", "scroll"].includes(getComputedStyle(aside).overflowY)) return;
  const row = aside.querySelector(`[data-run-id="${CSS.escape(id)}"]`);
  if (!row) return;
  const top = aside.scrollTop + row.getBoundingClientRect().top - aside.getBoundingClientRect().top - 8;
  aside.scrollTo({ top, behavior: "smooth" });
}

export default function Home() {
  const { runs, loading, error, reload, createRun, updateRun, deleteRun } = useRuns();
  const { isOwner, login, logout } = useOwner();
  const [unit, setUnit] = useUnit();
  const [mapLight, setMapLight] = useMapLight();
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  // When the run under the pointer on the map passed there, for its open speed chart to mark.
  const [mapHover, setMapHover] = useState<RunHover | null>(null);
  const [form, setForm] = useState<FormState>({ mode: "closed" });
  const [formStops, setFormStops] = useState<string[]>([]);

  const formOpen = form.mode !== "closed";
  const editingRun = form.mode === "edit" ? runs.find((r) => r.id === form.runId) : undefined;
  const editingTracked = editingRun?.kind === "tracked";
  // A tracked run keeps its path on the map while its notes and color are edited.
  const editingRunId = editingRun && !editingTracked ? editingRun.id : null;

  const routeById = useMemo(() => new Map(runs.map((r) => [r.id, routeForStops(ROAD_NETWORK, r.stops)])), [runs]);
  const summary = useMemo(() => summarize(runs), [runs]);
  // Weeks are counted back from today in the viewer's timezone; only built once runs have
  // loaded (always in the browser), so the server-rendered page never disagrees about "today".
  const weeks = useMemo(() => (loading ? null : weeklyMiles(runs, new Date())), [runs, loading]);
  const mapRuns = useMemo(
    () => mapRunsFor(runs, { hiddenIds, selectedRunId, formOpen, editingRunId }),
    [runs, hiddenIds, selectedRunId, formOpen, editingRunId],
  );
  const previewLine = useMemo(
    () => (formOpen && formStops.length >= 2 ? (routeForStops(ROAD_NETWORK, formStops, ROAD_NETWORK_GAME)?.gamePoints ?? null) : null),
    [formOpen, formStops],
  );
  const highlightPlaceIds = useMemo(
    () => highlightFor(runs, hiddenIds, formOpen && !editingTracked ? formStops : null),
    [runs, hiddenIds, formOpen, editingTracked, formStops],
  );
  const focus = useMemo(() => focusFor(runs, selectedRunId), [runs, selectedRunId]);

  const openCreate = () => {
    setForm({ mode: "create" });
    setFormStops([]);
    setSelectedRunId(null);
  };
  const openEdit = (id: string) => {
    const run = runs.find((r) => r.id === id);
    if (!run) return;
    setForm({ mode: "edit", runId: id });
    setFormStops(run.kind === "tracked" ? [] : run.stops);
    setSelectedRunId(null);
  };
  const closeForm = () => {
    setForm({ mode: "closed" });
    setFormStops([]);
  };
  const submit = async (input: RunInput) => {
    const result = form.mode === "edit" ? await updateRun(form.runId, input) : await createRun(input);
    if (!result.errors) closeForm();
    return result;
  };

  const toggleHidden = (id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    if (selectedRunId === id) setSelectedRunId(null);
  };
  const select = (id: string) => {
    setSelectedRunId((cur) => (cur === id ? null : id));
    setHiddenIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };
  // A run selected by clicking its line on the map: as from the list, and the list shows its row.
  const asideRef = useRef<HTMLElement>(null);
  const revealId = useRef<string | null>(null);
  const selectFromMap = (id: string) => {
    revealId.current = selectedRunId === id ? null : id;
    select(id);
  };
  useEffect(() => {
    const id = revealId.current;
    if (!id || id !== selectedRunId) return;
    revealId.current = null;
    revealInSidebar(asideRef.current, id);
  }, [selectedRunId]);
  const remove = async (id: string) => {
    const run = runs.find((r) => r.id === id);
    if (!run || !window.confirm(`Delete the run ${run.kind === "tracked" ? trackedListLabel(run) : stopNames(run.stops)}?`)) return;
    try {
      await deleteRun(id);
      if (selectedRunId === id) setSelectedRunId(null);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Couldn't delete the run");
    }
  };
  const signOut = async () => {
    closeForm();
    await logout();
  };

  return (
    <div className="flex min-h-dvh flex-col bg-sky-bg text-sky-parchment md:h-dvh">
      <div className="flex flex-1 flex-col md:min-h-0 md:flex-row">
        <main className="relative aspect-[4/3] w-full shrink-0 md:aspect-auto md:w-auto md:flex-1">
          <div className="absolute inset-0">
            <SkyrimMap
              runs={mapRuns}
              previewLine={previewLine}
              highlightPlaceIds={highlightPlaceIds}
              onPlaceClick={formOpen && !editingTracked ? (id) => setFormStops((s) => appendStop(s, id)) : undefined}
              onRunClick={formOpen ? undefined : selectFromMap}
              focus={focus}
              light={mapLight}
              unit={unit}
              onRunHover={setMapHover}
            />
          </div>
          <div className="absolute right-2 top-2 z-[1000]">
            <MapLightSwitch light={mapLight} onChange={setMapLight} />
          </div>
        </main>
        <aside ref={asideRef} className="flex flex-col border-t border-sky-border bg-sky-surface md:w-80 md:shrink-0 md:overflow-y-auto md:border-l md:border-t-0">
          {formOpen && isOwner ? (
            <RunForm
              key={form.mode === "edit" ? form.runId : "new"}
              initial={editingRun}
              stops={formStops}
              onStopsChange={setFormStops}
              onSubmit={submit}
              onCancel={closeForm}
              trackedOnly={editingTracked}
              unit={unit}
            />
          ) : (
            <>
              <div className="flex justify-end px-4 pt-3">
                <UnitSwitch unit={unit} onChange={setUnit} />
              </div>
              {isOwner && (
                <div className="px-4 pt-3">
                  <Button onClick={openCreate} className="w-full font-cinzel uppercase tracking-[0.12em]">
                    + Log Run
                  </Button>
                </div>
              )}
              <StatsPanel summary={summary} unit={unit} />
              {weeks && <WeeklyChart weeks={weeks} unit={unit} />}
              <RunList
                runs={runs}
                unit={unit}
                routeById={routeById}
                hiddenIds={hiddenIds}
                selectedRunId={selectedRunId}
                isOwner={isOwner}
                loading={loading}
                error={error}
                onToggleHidden={toggleHidden}
                onSelect={select}
                onEdit={openEdit}
                onDelete={remove}
                renderDetails={(run) => (
                  <RunDetails run={run} unit={unit} marks={mapHover?.runId === run.id ? mapHover.clockSec : undefined} />
                )}
              />
            </>
          )}
          <OwnerSignIn isOwner={isOwner} login={login} logout={signOut} ownerTools={<RedrawButton onDone={reload} />} />
        </aside>
      </div>
    </div>
  );
}

"use client";

import { DEFAULT_UNIT, parseStoredUnit, UNIT_STORAGE_KEY } from "@/lib/units";
import { storedChoice } from "./useStoredChoice";

/** The display unit, remembered per browser (km until a choice is stored). */
export const useUnit = storedChoice(UNIT_STORAGE_KEY, parseStoredUnit, DEFAULT_UNIT);

"use client";

import { DEFAULT_MAP_LIGHT, MAP_LIGHT_STORAGE_KEY, parseStoredMapLight } from "@/lib/map-light";
import { storedChoice } from "./useStoredChoice";

/** The map's light, remembered per browser (day until a choice is stored). */
export const useMapLight = storedChoice(MAP_LIGHT_STORAGE_KEY, parseStoredMapLight, DEFAULT_MAP_LIGHT);

"use client";

import { DEFAULT_REALISTIC_LIGHT, parseStoredRealisticLight, REALISTIC_LIGHT_STORAGE_KEY } from "@/lib/map-style";
import { storedChoice } from "./useStoredChoice";

/** The realistic map's light, remembered per browser (day until a choice is stored). */
export const useRealisticLight = storedChoice(REALISTIC_LIGHT_STORAGE_KEY, parseStoredRealisticLight, DEFAULT_REALISTIC_LIGHT);

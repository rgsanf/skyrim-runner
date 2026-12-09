"use client";

import { DEFAULT_MAP_STYLE, MAP_STYLE_STORAGE_KEY, parseStoredMapStyle } from "@/lib/map-style";
import { storedChoice } from "./useStoredChoice";

/** The map's look, remembered per browser (realistic until a choice is stored). */
export const useMapStyle = storedChoice(MAP_STYLE_STORAGE_KEY, parseStoredMapStyle, DEFAULT_MAP_STYLE);

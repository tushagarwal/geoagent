export type PreferenceCategory =
  | "allergy"
  | "diet"
  | "cuisine"
  | "dessert"
  | "ambiance"
  | "seating"
  | "visit";

export const MAIN_PREFERENCE_CATEGORIES: PreferenceCategory[] = [
  "allergy",
  "diet",
  "cuisine",
  "dessert",
  "ambiance",
  "seating",
  "visit",
];

export interface TaggedPreference {
  id: string;
  text: string;
  category: PreferenceCategory;
  severity?: string;
  cuisine?: string;
  source?: string;
  authorId?: string;
}

export interface ExtractedPreference {
  statement: string;
  scope: "me" | "group";
  severity?: "allergy" | "diet" | "preference" | "dislike";
  category?: PreferenceCategory;
  cuisine?: string;
}

export interface SearchSpec {
  anchor: string;
  radius_m: number;
  cuisines: string[];
  diet: string[];
  want_dessert_nearby: boolean;
  dessert_types: string[];
  open_now?: boolean;
  target_time?: string;
  notes?: string;
  extracted_preferences?: ExtractedPreference[];
}

export interface HoursInfo {
  status: "open" | "closed" | "closing_soon" | "opening_soon" | "unknown";
  raw?: string;
  alert?: string;
  nextChangeIso?: string;
}

export interface Place {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: "food" | "dessert";
  cuisine?: string;
  tags: Record<string, string>;
  distance_m?: number;
}

export interface Ranked {
  place: Place;
  score: number;
  reasons: string[];
  nearestDessert?: Place & { distance_m: number };
  hours?: HoursInfo;
}

export interface Anchor {
  lat: number;
  lon: number;
  label: string;
}

export interface MemoryContext {
  label: string;
  facts: string[];
  safetyFacts?: string[];
  sourceType?: "user" | "group";
  sourceId?: string;
}

export type LlmProvider = "agy" | "gemini" | "ollama" | "heuristic";
export type AgentMode = "pipeline" | "mcp";

export interface StructuredExplanation {
  summary: string;
  highlights: string[];
  appliedPreferences: string[];
  warnings: string[];
}

export interface AgentResult {
  spec: SearchSpec;
  anchor: Anchor;
  results: Ranked[];
  desserts: Place[];
  explanation: string;
  structuredExplanation?: StructuredExplanation;
  partyLabels?: string[];
  memoryUsed: MemoryContext[];
  widenedRadius?: boolean;
  llmProvider?: LlmProvider;
  agentMode?: AgentMode;
  learnedPreferences?: ExtractedPreference[];
  safetyConstraints?: string[];
  targetTimeIso?: string;
}

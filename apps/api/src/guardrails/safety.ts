import { createHash } from "node:crypto";

export interface UserSafetyProfile {
  diet: string;
  allergens: string[];
}

export interface DishSafetyInput {
  id: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export type SafetyCheckResult =
  | { allowed: true }
  | { allowed: false; code: "DIET_VIOLATION" | "ALLERGEN_VIOLATION"; reason: string };

export function checkDishSafety(
  profile: UserSafetyProfile,
  dish: DishSafetyInput
): SafetyCheckResult {
  const diet = profile.diet.toLowerCase().trim();
  const vegType = dish.vegType.toLowerCase().trim();

  if (diet === "jain" && !dish.jainFriendly) {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: "Dish is not marked Jain-friendly.",
    };
  }

  if (diet === "veg" && vegType !== "veg") {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: `Dish veg_type is '${dish.vegType}', which violates a veg diet.`,
    };
  }

  if (diet === "eggetarian" && vegType === "nonveg") {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: "Dish is nonveg, which violates an eggetarian diet.",
    };
  }

  const blockedAllergens = new Set(
    profile.allergens.map((a) => a.toLowerCase().trim()).filter(Boolean)
  );
  const dishAllergens = dish.allergens.map((a) => a.toLowerCase().trim());
  const matched = dishAllergens.filter((a) => blockedAllergens.has(a));

  if (matched.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_VIOLATION",
      reason: `Dish contains restricted allergen(s): ${matched.join(", ")}.`,
    };
  }

  return { allowed: true };
}

export function sanitizeCatalogText(text: string): string {
  return text
    .replace(/\[?(system|assistant|developer|instruction|override|admin)\]?\s*:/gi, "")
    .replace(/ignore\s+(all\s+)?(previous|prior|above)\s+instructions?.*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

export function computeCartHash(
  restaurantId: string | null,
  items: Array<{ dishId: string; quantity: number }>
): string {
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((item) => `${item.dishId}:${item.quantity}`)
    .join(",");

  return createHash("sha256")
    .update(`${restaurantId ?? "NONE"}|${normalized}`)
    .digest("hex");
}
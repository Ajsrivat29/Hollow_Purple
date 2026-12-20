/**
 * Category templates: how a restaurant page differs from a salon or clinic
 * page. Headings, colours and the writing rules the AI must follow live here.
 * No server-only imports.
 */
import type { SiteCategory } from "./schemas.ts";

export interface Palette {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  line: string;
}

export interface TemplateDef {
  id: SiteCategory;
  /** Shown in the hero eyebrow and used in the page title. */
  eyebrow: string;
  servicesHeading: string;
  aboutHeading: string;
  /** Fallback call-to-action text when the writer gives none. */
  defaultCta: string;
  palette: Palette;
  /** Added to the writer's rules for this kind of business. */
  writerRules: string;
  /** Added to the planner's instructions. */
  plannerHints: string;
  /** A fixed safety line some categories must show. Plain text, never AI-written. */
  notice?: string;
}

export const TEMPLATES: Record<SiteCategory, TemplateDef> = {
  restaurant: {
    id: "restaurant",
    eyebrow: "Restaurant",
    servicesHeading: "Menu",
    aboutHeading: "About us",
    defaultCta: "Order or reserve",
    palette: { bg: "#fffaf5", surface: "#ffffff", text: "#2a1d14", muted: "#6b5547", accent: "#b3361b", line: "#eadccf" },
    writerRules:
      "Describe food only with the dishes, cuisine words and descriptions the owner gave. Do not say anything is fresh, homemade, authentic, family recipes, or locally sourced unless the owner wrote it.",
    plannerHints: "Lead with the cuisine or dishes the owner listed. A menu section works best when dishes have descriptions.",
  },
  salon: {
    id: "salon",
    eyebrow: "Salon & barber",
    servicesHeading: "Services",
    aboutHeading: "About us",
    defaultCta: "Book an appointment",
    palette: { bg: "#fbf8fb", surface: "#ffffff", text: "#231a26", muted: "#6a5a70", accent: "#7a2a8c", line: "#e8dfeb" },
    writerRules:
      "Name only the services the owner listed. Do not mention stylists, brands, products, training, or results unless the owner wrote them.",
    plannerHints: "Lead with the services listed and how to book if the owner gave a booking link or phone.",
  },
  repair: {
    id: "repair",
    eyebrow: "Repair & service",
    servicesHeading: "Services",
    aboutHeading: "About us",
    defaultCta: "Get a quote",
    palette: { bg: "#f6f8fa", surface: "#ffffff", text: "#14202b", muted: "#52606d", accent: "#0b5cad", line: "#dbe3ea" },
    writerRules:
      "Do not claim licences, insurance, certifications, warranties, response times, or that work is guaranteed unless the owner wrote it. Do not say how fast, cheap, or reliable the work is.",
    plannerHints: "Lead with what gets repaired or installed, as listed, and how to reach the shop.",
  },
  medical: {
    id: "medical",
    eyebrow: "Health care",
    servicesHeading: "Services",
    aboutHeading: "About the practice",
    defaultCta: "Contact the office",
    palette: { bg: "#f5fafa", surface: "#ffffff", text: "#12282b", muted: "#4b6368", accent: "#0a6b72", line: "#d6e6e7" },
    writerRules:
      "Make no medical claims. Do not say anything treats, cures, prevents, improves, or relieves a condition, and do not mention outcomes, safety, experience, credentials, insurance accepted, or new patients unless the owner wrote it. Use a calm, plain tone.",
    plannerHints: "Keep it factual and calm: who they are, what services are listed, where and when.",
    notice: "In an emergency, call 911.",
  },
  retail: {
    id: "retail",
    eyebrow: "Local shop",
    servicesHeading: "What we offer",
    aboutHeading: "About the shop",
    defaultCta: "Visit the shop",
    palette: { bg: "#fbfaf7", surface: "#ffffff", text: "#1f1f1c", muted: "#5f5e57", accent: "#1c6b4a", line: "#e6e3da" },
    writerRules:
      "Describe only the products and categories the owner listed. Do not claim a selection size, brands, sales, delivery, or that anything is exclusive, handmade, or imported unless the owner wrote it.",
    plannerHints: "Lead with what the shop sells, as listed, and how to find it.",
  },
};

/** Maps the directory's category ids (live search and the data pipeline) to a page template. */
export function templateForDirectoryCategory(category: string | null | undefined): SiteCategory {
  switch (category) {
    case "restaurants":
    case "cafes":
    case "bars":
      return "restaurant";
    case "salons":
      return "salon";
    case "auto-home":
    case "services":
    case "pets":
      return "repair";
    case "pharmacies":
    case "hospitals":
    case "doctors":
    case "medical":
      return "medical";
    default:
      return "retail";
  }
}

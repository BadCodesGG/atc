import { llmsIndex } from "@/lib/llms-content";
import { llmsRoute } from "@/lib/seo-kit";

// Built once at build time from the same copy the page shows.
export const dynamic = "force-static";

export const GET = llmsRoute(llmsIndex);

import { redirect, notFound } from "next/navigation";
import { requireOrg, type OrgContext } from "@/lib/rbac";
import { HttpError } from "@/lib/http";

/** For server components: resolves the org context or redirects to /login. */
export async function pageOrg(): Promise<OrgContext> {
  try {
    return await requireOrg();
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) redirect("/login");
    throw err;
  }
}

/** Runs a server-side check and maps HttpErrors to Next navigation outcomes. */
export async function pageGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status === 401) redirect("/login");
      if (err.status === 404 || err.status === 403) notFound();
    }
    throw err;
  }
}

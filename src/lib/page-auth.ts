import { redirect, notFound } from "next/navigation";
import { requireOrg, type OrgContext } from "@/lib/rbac";
import { HttpError } from "@/lib/http";

/** Sends people without an organization to the console (Super Admins) or the waiting page (everyone else). */
function redirectWithoutOrg(err: unknown) {
  if (err instanceof HttpError) {
    if (err.status === 401) redirect("/login");
    if (err.code === "no_org_super") redirect("/admin");
    if (err.code === "no_org") redirect("/welcome");
  }
}

/** For server components: resolves the org context or redirects to /login, /admin or /welcome. */
export async function pageOrg(): Promise<OrgContext> {
  try {
    return await requireOrg();
  } catch (err) {
    redirectWithoutOrg(err);
    throw err;
  }
}

/** Runs a server-side check and maps HttpErrors to Next navigation outcomes. */
export async function pageGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    redirectWithoutOrg(err);
    if (err instanceof HttpError && (err.status === 404 || err.status === 403)) notFound();
    throw err;
  }
}

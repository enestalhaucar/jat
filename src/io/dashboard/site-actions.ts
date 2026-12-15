import { insertSiteEvent, tx, type Db } from "@/io/db/repo";
import type { ActionOutcome } from "@/io/dashboard/application-actions";
import { closedSites } from "@/io/runs";

/**
 * RULES §9: the owner solved the CAPTCHA in Chrome and opens the site again for today. The only
 * place in the product that writes a `reopened` event; the CLI refuses the type, so the agent
 * cannot reopen a site itself. Only a CAPTCHA closure can be lifted: after a block page or repeated
 * errors the site stays closed until tomorrow.
 */
export function reopenSite(db: Db, profile: string, site: string, opts: { now?: Date } = {}): ActionOutcome {
  const now = opts.now ?? new Date();
  return tx(db, () => {
    const closed = closedSites(db, profile, now).find((c) => c.site === site);
    if (!closed) return { ok: false, error: "Bu site bugün kapalı değil." };
    if (!closed.reopenable) {
      return { ok: false, error: `${site} engel veya art arda hata yüzünden kapandı; bugün yeniden açılamaz.` };
    }
    insertSiteEvent(db, { profile, site, type: "reopened", detail: "Profil sahibi CAPTCHA'yı çözdü", now });
    return { ok: true, message: `${site} yeniden açıldı. Çalıştırma sürüyorsa Claude bu siteye geri dönebilir.` };
  });
}

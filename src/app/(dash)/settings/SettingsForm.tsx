"use client";

import { useActionState, type ReactNode } from "react";
import { saveSettingsAction } from "@/app/actions/settings";
import type { FormValues, SettingsState } from "@/io/profile/settings-form";

// Same name as INITIAL_INPUT in io/profile/settings-form.ts (that module is server-only).
const INITIAL_INPUT = "__initial";

/** RULES §4: the owner reads this before switching Easy Apply on. */
const LINKEDIN_RISK = "LinkedIn otomasyonu yasaklıyor. Hesabın kısıtlanabilir veya kapatılabilir. Riski kabul ediyorum.";

export interface FieldProblem {
  /** Form field name the problem belongs to or contains ("salary" matches every salary.* field). */
  name: string;
  message: string;
}

interface Props {
  initial: FormValues;
  /** Shown only: the mailbox card changes it. */
  email: string;
  problems: FieldProblem[];
  required: string[];
  siteKeys: string[];
}

const INPUT = "w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900";

function Section({ id, title, hint, children }: { id?: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section id={id} className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-neutral-700">{title}</h2>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">{children}</div>
    </section>
  );
}

/** Says what was saved and links to each field that was not. */
function SaveProblems({ state }: { state: SettingsState }) {
  const failed = state.failed ?? [];
  const partial = state.status === "partial";
  return (
    <div role="alert" className={`rounded-md px-3 py-2 text-sm ${partial ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800"}`}>
      <p className="font-medium">
        {partial
          ? `Kaydedildi, ama ${failed.length} alan kaydedilemedi. Onları düzeltip tekrar kaydet:`
          : (state.message ?? "Kaydedilmedi. Düzeltilmesi gereken alanlar:")}
      </p>
      {failed.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {failed.map((f) => (
            <li key={f.name}>
              <a href={`#${f.name}`} className="underline">{f.label}</a>: {f.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SettingsForm({ initial, email, problems, required, siteKeys }: Props) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettingsAction, { status: "idle", errors: {} });
  const values = state.values ?? initial;
  // A fresh key remounts the inputs so server values replace what was typed (the form resets after an action).
  const formKey = state.values ? JSON.stringify(state.values) : "initial";

  const one = (name: string) => values[name]?.[0] ?? "";
  const checked = (name: string) => (values[name]?.length ?? 0) > 0;
  const fieldProblems = (name: string) =>
    problems.filter((p) => p.name === name || name.startsWith(`${p.name}.`)).map((p) => p.message);

  const messages = (name: string) => {
    const err = state.errors[name];
    // "Boş" notes come from the last saved files; they are noise next to a value typed just now.
    const hints = state.status === "error" && (values[name]?.[0] ?? "").trim() !== "" ? [] : fieldProblems(name);
    return (
      <>
        {err && <p className="mt-1 text-xs font-medium text-red-700">{err}</p>}
        {!err && hints.map((m, i) => <p key={i} className="mt-1 text-xs text-amber-700">{m}</p>)}
      </>
    );
  };

  const labelled = (name: string, label: string, hint: string | undefined, children: ReactNode) => {
    return (
      <div>
        <label htmlFor={name} className="mb-1 block text-sm text-neutral-700">
          {label}
          {required.includes(name) && <span className="ml-1 text-red-600" title="Zorunlu">*</span>}
        </label>
        {children}
        {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
        {messages(name)}
      </div>
    );
  };

  const text = (name: string, label: string, hint?: string) =>
    labelled(name, label, hint, <input id={name} name={name} type="text" defaultValue={one(name)} className={INPUT} />);
  const num = (name: string, label: string, hint?: string) =>
    labelled(name, label, hint, <input id={name} name={name} type="text" inputMode="decimal" defaultValue={one(name)} className={INPUT} />);
  const list = (name: string, label: string, hint = "Virgülle veya satır satır") =>
    labelled(name, label, hint, <textarea id={name} name={name} rows={3} defaultValue={one(name)} className={INPUT} />);
  const check = (name: string, label: string) => (
    <div>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input type="checkbox" name={name} defaultChecked={checked(name)} />
        {label}
      </label>
      {messages(name)}
    </div>
  );

  return (
    <form action={action} key={formKey} className="space-y-4">
      {state.status === "saved" && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Kaydedildi.</p>
      )}
      {(state.status === "error" || state.status === "partial") && <SaveProblems state={state} />}
      <input type="hidden" name={INITIAL_INPUT} value={JSON.stringify(values)} readOnly />

      <Section title="Kimlik">
        {text("name", "Ad soyad")}
        {text("phone", "Telefon")}
        {text("city", "Şehir")}
        {text("linkedin", "LinkedIn")}
        {text("github", "GitHub")}
        {text("current_employer", "Şu anki işveren", "çalışmıyorsan none")}
        <div>
          <span className="mb-1 block text-sm text-neutral-700">Başvuru e-postası</span>
          <p className="text-sm text-neutral-900">{email || "—"}</p>
          <p className="mt-1 text-xs text-neutral-500">Yukarıdaki Başvuru e-postası kartından değiştirilir.</p>
          {messages("email")}
        </div>
        {list(
          "email_aliases",
          "Diğer e-posta adreslerin",
          "İş sitelerindeki hesapların (ör. Indeed) başvuruya bu adresleri yazabilir. O adrese gelen cevapları görebilmek için oradan başvuru e-postana otomatik yönlendirme aç.",
        )}
      </Section>

      <Section title="Hedef roller">
        {list("roles.primary", "Birincil", "Virgülle veya satır satır. Boş bırakabilirsin: /jat-setup CV'nden önerir")}
        {list("roles.secondary", "İkincil")}
        {list("roles.excluded", "Hariç tutulan")}
      </Section>

      <Section title="Teknolojiler">
        {list("tech.core", "Ana (core)", "Virgülle veya satır satır. Boş bırakabilirsin: /jat-setup CV'nden çıkarır, sen onaylarsın")}
        {list("tech.familiar", "Tanıdık (familiar)")}
      </Section>

      <Section title="Deneyim">
        {num("experience.years", "Deneyim yılı")}
        {num("experience.stretch_up", "Yukarı esneme (yıl)", "3 yıl + 2 → 5 yıla kadar isteyen ilanlar")}
        {num("experience.stretch_down", "Aşağı esneme (yıl)")}
      </Section>

      <Section title="Lokasyon">
        {labelled(
          "location.remote",
          "Uzaktan çalışma",
          undefined,
          <select id="location.remote" name="location.remote" defaultValue={one("location.remote")} className={INPUT}>
            <option value="anywhere">anywhere (her yer, çalışma izni kuralı geçerli)</option>
            <option value="none">none (uzaktan ilan yok)</option>
          </select>,
        )}
        {list("location.onsite_countries", "Ofis ülkeleri", "2 harfli kodlar: TR, DE")}
        {list("location.onsite_cities", "Ofis şehirleri", "Boşsa ülkenin her yeri")}
        {num("location.timezone_max_offset", "Saat dilimi farkı (saat)", "Uzaktan ilanda zorunlu mesai için")}
        {check("location.relocation", "Taşınmaya açığım (ilan şehri)")}
      </Section>

      <Section title="Çalışma izni">
        {list("work_authorization", "Çalışma izni olan ülkeler", "2 harfli kodlar: TR, DE")}
      </Section>

      <Section title="Diller" hint="CV ve ön yazı ilanın dilinden bağımsız olarak her zaman İngilizcedir.">
        <div>
          <span className="mb-1 block text-sm text-neutral-700">CV dili</span>
          <span className="rounded bg-neutral-100 px-2 py-1 text-sm text-neutral-700">en (sabit)</span>
        </div>
        <div>
          <span className="mb-1 block text-sm text-neutral-700">Başvurulacak ilan dilleri</span>
          <div className="flex gap-4">
            {["tr", "en"].map((lang) => (
              <label key={lang} className="flex items-center gap-2 text-sm text-neutral-700">
                <input
                  type="checkbox"
                  name="languages.apply_in"
                  value={lang}
                  defaultChecked={values["languages.apply_in"]?.includes(lang)}
                />
                {lang}
              </label>
            ))}
          </div>
          {messages("languages.apply_in")}
        </div>
      </Section>

      <Section title="Maaş beklentisi" hint="TRY aylık, USD ve EUR yıllık. Net ve brüt ayrı ayrı. 150000 veya 150.000 yazabilirsin.">
        {num("salary.TRY.net", "TRY net (aylık)")}
        {num("salary.TRY.gross", "TRY brüt (aylık)")}
        {num("salary.USD.net", "USD net (yıllık)")}
        {num("salary.USD.gross", "USD brüt (yıllık)")}
        {num("salary.EUR.net", "EUR net (yıllık)")}
        {num("salary.EUR.gross", "EUR brüt (yıllık)")}
      </Section>

      <Section id="sites" title="Siteler" hint="En az biri açık olmalı.">
        {siteKeys.map((key) => (
          <div key={key}>{check(`sites.${key}`, key)}</div>
        ))}
        {messages("sites")}
        <fieldset className="rounded-md border border-amber-200 bg-amber-50 p-3 md:col-span-2">
          <legend className="px-1 text-sm font-medium text-amber-900">LinkedIn &quot;Easy Apply&quot;</legend>
          <label className="flex items-start gap-2 text-sm text-amber-950">
            <input
              type="checkbox"
              id="linkedin_easy_apply.enabled"
              name="linkedin_easy_apply.enabled"
              defaultChecked={checked("linkedin_easy_apply.enabled")}
              aria-describedby="linkedin-easy-apply-hint"
              className="mt-1"
            />
            <span>
              <span className="block font-medium">&quot;Easy Apply&quot; ilanlarına da başvurulsun</span>
              {LINKEDIN_RISK}
            </span>
          </label>
          <p id="linkedin-easy-apply-hint" className="mt-2 text-xs text-amber-900">
            Yalnızca yukarıdaki linkedin sitesi açıkken ve CV&apos;n olduğu gibi gönderilirken çalışır. Açınca CV kartındaki LinkedIn adımını da yap. Kapalıyken bu
            ilanlar sana elle başvurman için listelenir.
          </p>
          {messages("linkedin_easy_apply.enabled")}
        </fieldset>
      </Section>

      <Section title="Eşikler" hint="Puan >= otomatik başvuru eşiği: başvurulur; kuyruk eşiği ile arası: kuyruğa alınır.">
        {num("thresholds.auto_apply", "Otomatik başvuru (auto_apply)")}
        {num("thresholds.review", "Kuyruk (review)")}
      </Section>

      <Section title="Limitler">
        {num("limits.daily_total", "Günlük toplam başvuru")}
        {num("limits.per_site_per_day.linkedin", "LinkedIn günlük")}
        {num("limits.per_site_per_day.default", "Diğer siteler günlük (site başına)")}
        {num("limits.per_company_per_day", "Şirket başına günlük")}
        {num("limits.same_site_delay_minutes.0", "Aynı sitede bekleme: en az (dk)")}
        {num("limits.same_site_delay_minutes.1", "Aynı sitede bekleme: en fazla (dk)")}
        {messages("limits.same_site_delay_minutes")}
        {num("linkedin_easy_apply.delay_minutes.0", "LinkedIn'de bekleme: en az (dk)", "Easy Apply başvuruları arasında")}
        {num("linkedin_easy_apply.delay_minutes.1", "LinkedIn'de bekleme: en fazla (dk)")}
        {messages("linkedin_easy_apply.delay_minutes")}
      </Section>

      <Section title="Form cevapları (answers.yaml)">
        {text("answers.notice_period", "İhbar süresi")}
        {text("answers.military_service", "Askerlik durumu", "Tamamlandı / Muaf / Tecilli / —")}
        {text("answers.earliest_start_date", "En erken başlama tarihi")}
        {text("answers.driving_license", "Ehliyet")}
        {check("answers.requires_visa_sponsorship", "Vize sponsorluğu gerekiyor")}
        {check("answers.willing_to_relocate", "Taşınmaya açığım (form sorusu)")}
      </Section>

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
      >
        {pending ? "Kaydediliyor…" : "Kaydet"}
      </button>
      {(state.status === "error" || state.status === "partial") && <SaveProblems state={state} />}
      {state.status === "saved" && <p className="text-sm text-green-800">Kaydedildi.</p>}
    </form>
  );
}

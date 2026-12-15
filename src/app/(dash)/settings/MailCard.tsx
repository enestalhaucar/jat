"use client";

import { useActionState, useState } from "react";
import { mailCardAction } from "@/app/actions/mail";
import { imapServerFor } from "@/core/mail/provider";
import type { MailCardView, MailField, MailFormState } from "@/io/dashboard/mail-settings";

const INPUT = "w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900";
const IDLE: MailFormState = { status: "idle", errors: {} };

const STATUS: Record<MailCardView["status"], { label: string; className: string }> = {
  connected: { label: "bağlı", className: "bg-green-100 text-green-800" },
  error: { label: "hata", className: "bg-red-100 text-red-800" },
  untested: { label: "şifre kayıtlı, henüz denenmedi", className: "bg-amber-100 text-amber-800" },
  none: { label: "henüz yok", className: "bg-neutral-100 text-neutral-700" },
};

function time(iso: string): string {
  return new Date(iso).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Steps({ address }: { address: string }) {
  const link = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-indigo-700 hover:underline">
      {label}
    </a>
  );
  const icloud = imapServerFor(address)?.host === "imap.mail.me.com";
  return (
    <div className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-700">
      <p className="font-medium">Uygulama şifresi nasıl oluşturulur? ({icloud ? "iCloud" : "Gmail"})</p>
      {icloud ? (
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>{link("https://account.apple.com", "account.apple.com")} adresine gir. İki faktörlü kimlik doğrulama açık olmalı.</li>
          <li>Giriş ve Güvenlik &gt; Uygulamaya Özel Parolalar&apos;dan &quot;JAT&quot; adıyla yeni bir parola oluştur.</li>
          <li>Çıkan parolayı buraya yapıştır.</li>
        </ol>
      ) : (
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>{link("https://myaccount.google.com/security", "Google Hesabı > Güvenlik")} sayfasında 2 Adımlı Doğrulama&apos;yı aç. Açık değilse uygulama şifresi oluşturulamaz.</li>
          <li>{link("https://myaccount.google.com/apppasswords", "Uygulama şifreleri")} sayfasında &quot;JAT&quot; adıyla bir şifre oluştur.</li>
          <li>Çıkan 16 harfli şifreyi buraya yapıştır. Normal Google şifreni yazma.</li>
        </ol>
      )}
    </div>
  );
}

export function MailCard({ view }: { view: MailCardView }) {
  const [state, action, pending] = useActionState<MailFormState, FormData>(mailCardAction, IDLE);
  // Controlled: React empties the form after an action. That is wanted for the password only.
  const [address, setAddress] = useState(view.address);
  const [host, setHost] = useState(view.host);
  const [port, setPort] = useState(view.port);
  const askServer = address.includes("@") && imapServerFor(address) === null;
  const status = STATUS[view.status];

  const error = (field: MailField) =>
    state.errors[field] && <p className="mt-1 text-xs font-medium text-red-700">{state.errors[field]}</p>;
  return (
    <section id="mail" className="space-y-3 rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-neutral-700">Başvuru e-postası</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${status.className}`}>{status.label}</span>
        {view.testedAt && <span className="text-xs text-neutral-500">Son deneme: {time(view.testedAt)}</span>}
      </div>
      <p className="text-xs text-neutral-500">
        Başvurularda bu adres kullanılır, cevaplar buraya gelir. Her zamanki kişisel adresin olabilir: yalnızca başvurduğun şirketler ve başvuru
        sistemleriyle ilgili mailler alınır, diğerlerinin içeriği indirilmez ve kaydedilmez. Kutuda hiçbir şey değiştirilmez.
      </p>
      {view.error && state.status === "idle" && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{view.error}</p>}
      {view.otherMailbox && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Başvurularda {view.address} kullanılıyor ama okunan kutu {view.otherMailbox}. Cevapları görebilmek için adresi uygulama şifresiyle yeniden kaydet.
        </p>
      )}
      {state.message && (
        <p
          role={state.status === "error" ? "alert" : "status"}
          className={`rounded-md px-3 py-2 text-sm ${
            state.status === "error" ? "bg-red-50 text-red-800" : state.status === "connected" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-900"
          }`}
        >
          {state.message}
        </p>
      )}

      <form action={action} className="space-y-3" autoComplete="off">
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor="mail-address" className="mb-1 block text-sm text-neutral-700">
              E-posta adresi
            </label>
            <input
              id="mail-address"
              name="address"
              type="email"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className={INPUT}
            />
            {error("address")}
          </div>
          <div>
            <label htmlFor="mail-password" className="mb-1 block text-sm text-neutral-700">
              Uygulama şifresi
            </label>
            <input id="mail-password" name="password" type="password" autoComplete="new-password" spellCheck={false} className={INPUT} />
            <p className="mt-1 text-xs text-neutral-500">
              {view.hasPassword ? "Kayıtlı bir şifre var, burada gösterilmez. Değiştirmeyeceksen boş bırak." : "Bu bilgisayarda, proje klasörünün dışında saklanır. Claude görmez."}
            </p>
            {error("password")}
          </div>
          {askServer && (
            <>
              <div>
                <label htmlFor="mail-host" className="mb-1 block text-sm text-neutral-700">
                  IMAP sunucusu
                </label>
                <input id="mail-host" name="host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.ornek.com" className={INPUT} />
                {error("host")}
              </div>
              <div>
                <label htmlFor="mail-port" className="mb-1 block text-sm text-neutral-700">
                  Port
                </label>
                <input id="mail-port" name="port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} className={INPUT} />
                {error("port")}
              </div>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={pending}
            aria-busy={pending}
            className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {pending ? "Bekle…" : "Kaydet ve bağlantıyı dene"}
          </button>
          {view.hasPassword && (
            <button
              type="submit"
              name="intent"
              value="delete-password"
              formNoValidate
              disabled={pending}
              className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-100 disabled:opacity-50"
            >
              Şifreyi sil
            </button>
          )}
        </div>
      </form>
      <Steps address={address} />
    </section>
  );
}

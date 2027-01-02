"use client";

import { useRouter } from "fumapress/client";
import { useEffect, useRef, useState } from "react";
import { observeChoice, observeInstallCopies, provider, saveChoice, trackPage } from "../lib/analytics";

const labels = {
  en: {
    settings: "Cookie settings",
    title: "Help improve these docs",
    prompt: (services: string) => `May we use analytics cookies from ${services} to see which pages people read? You can change your choice here at any time.`,
    global: "Google Analytics, Baidu Analytics and PostHog",
    posthog: "PostHog counts copies of installation commands without sending their text. It links visits across RustFS sites where you opt in.",
    policy: "Cookie policy",
    baidu: "Baidu Analytics",
    yes: "Allow analytics",
    no: "Reject analytics",
    error: "Your browser could not save your choice. Analytics will stay off.",
  },
  zh: {
    settings: "Cookie 设置",
    title: "帮助改进文档",
    prompt: (services: string) => `是否允许使用${services}的 Cookie，了解哪些文档有人阅读？您可以随时在此更改选择。`,
    global: " Google Analytics、百度统计和 PostHog ",
    posthog: "PostHog 统计安装命令的复制次数，不发送命令内容，且仅在您同意统计的 RustFS 站点间关联访问记录。",
    policy: "Cookie 政策",
    baidu: "百度统计",
    yes: "允许统计",
    no: "拒绝统计",
    error: "浏览器未能保存您的选择，统计将保持关闭。",
  },
  de: {
    settings: "Cookie-Einstellungen",
    title: "Helfen Sie uns, die Dokumentation zu verbessern",
    prompt: (services: string) => `Dürfen wir mit Analyse-Cookies von ${services} erfassen, welche Seiten gelesen werden? Sie können Ihre Wahl hier jederzeit ändern.`,
    global: "Google Analytics, Baidu Analytics und PostHog",
    posthog: "PostHog zählt, wie oft Installationsbefehle kopiert werden, ohne deren Inhalt zu übertragen. Es verknüpft Ihre Besuche auf RustFS-Websites, auf denen Sie zugestimmt haben.",
    policy: "Cookie-Richtlinie",
    baidu: "Baidu Analytics",
    yes: "Analyse erlauben",
    no: "Analyse ablehnen",
    error: "Ihr Browser konnte Ihre Wahl nicht speichern. Die Analyse bleibt deaktiviert.",
  },
  fr: {
    settings: "Paramètres des cookies",
    title: "Aidez-nous à améliorer la documentation",
    prompt: (services: string) => `Acceptez-vous les cookies de ${services} pour mesurer la fréquentation des pages ? Vous pouvez modifier votre choix ici à tout moment.`,
    global: "Google Analytics, Baidu Analytics et PostHog",
    posthog: "PostHog compte les copies de commandes d’installation sans en transmettre le texte. Il relie vos visites sur les sites RustFS où vous y consentez.",
    policy: "Politique relative aux cookies",
    baidu: "Baidu Analytics",
    yes: "Accepter la mesure",
    no: "Refuser la mesure",
    error: "Votre navigateur n’a pas pu enregistrer votre choix. La mesure reste désactivée.",
  },
  ja: {
    settings: "Cookie 設定",
    title: "ドキュメントの改善にご協力ください",
    prompt: (services: string) => `どのページが読まれているかを把握するため、${services} の Cookie を使用してもよろしいですか？設定はいつでもここで変更できます。`,
    global: "Google Analytics、Baidu Analytics、PostHog",
    posthog: "PostHog はインストールコマンドのコピー回数を集計します。コマンドの内容は送信しません。同意いただいた RustFS サイト間でのみ訪問履歴を関連付けます。",
    policy: "Cookie ポリシー",
    baidu: "Baidu Analytics",
    yes: "アクセス解析を許可",
    no: "アクセス解析を拒否",
    error: "ブラウザーに設定を保存できなかったため、アクセス解析は無効のままです。",
  },
};

export function AnalyticsConsent() {
  const { path } = useRouter();
  const [choice, setChoice] = useState<boolean | null>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const settings = useRef<HTMLButtonElement>(null);
  const reject = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => observeChoice(setChoice), []);

  useEffect(() => {
    if (open) reject.current?.focus();
    else if (restoreFocus.current) {
      settings.current?.focus();
      restoreFocus.current = false;
    }
  }, [choice, open]);

  useEffect(() => {
    if (!choice) return;
    // Waku may update metadata a frame after committing the new route.
    const id = requestAnimationFrame(() => trackPage(path));
    const disconnect = observeInstallCopies(path);
    return () => {
      cancelAnimationFrame(id);
      disconnect?.();
    };
  }, [choice, path]);

  if (choice === undefined) return null;
  const vendors = provider(location.hostname);
  if (!vendors) return null;
  const locale = path.split("/")[1];
  const copy = labels[locale as keyof typeof labels] ?? labels.en;
  if (!open && choice !== null) {
    return (
      <button type="button" ref={settings} onClick={() => setOpen(true)}
        className="fixed bottom-3 end-3 z-40 rounded-full border bg-fd-background px-3 py-2 text-xs text-fd-muted-foreground shadow-sm hover:text-fd-foreground">
        {copy.settings}
      </button>
    );
  }

  const choose = (allowed: boolean) => {
    if (saveChoice(allowed)) {
      restoreFocus.current = true;
      setError(false);
      setOpen(false);
    } else {
      setError(true);
      if (!allowed) {
        setChoice(false);
        setOpen(true);
      }
    }
  };
  return (
    <section aria-labelledby="analytics-question" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-lg rounded-xl border bg-fd-background p-4 text-sm text-fd-foreground shadow-lg">
      <p className="font-semibold" id="analytics-question">{copy.title}</p>
      <p className="mt-1 leading-relaxed text-fd-muted-foreground">{copy.prompt(copy[vendors])}</p>
      {vendors === "global" && (
        <p className="mt-1 leading-relaxed text-fd-muted-foreground">
          {copy.posthog}{" "}
          <a className="underline" href="https://rustfs.com/cookie-policy/">{copy.policy}</a>
        </p>
      )}
      {error && <p role="alert" className="mt-2">{copy.error}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {[false, true].map((allow) => (
          <button key={String(allow)} ref={allow ? undefined : reject} type="button" aria-pressed={choice === allow} onClick={() => choose(allow)}
            className="rounded-md border px-2 py-2 font-medium hover:bg-fd-accent aria-pressed:bg-fd-secondary">
            {allow ? copy.yes : copy.no}
          </button>
        ))}
      </div>
    </section>
  );
}

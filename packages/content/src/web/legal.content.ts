/**
 * /privacy and /terms on apps/web, written from what the code does (ADR-0016, ADR-0018,
 * ADR-0019, docs/architecture/api.md §6), for Google's OAuth consent screen and for the
 * developers who take keys. A lawyer has not read them yet (TASKS.md TP.13).
 *
 * Rules: every statement here must be true of the code. When the code changes what it keeps,
 * this page changes in the same PR.
 */

/**
 * Who answers for the data under Turkish law (KVKK art. 10): a real name, a postal address and
 * an e-mail for requests. Only the owner can give these; a test keeps the page off the site
 * while one is missing.
 */
export const CONTROLLER: { name: string; address: string; email: string } = {
  name: "",
  address: "",
  email: "",
};

const CONTACT = "https://github.com/Aeztrest/baret/issues";

export interface LegalSection {
  title: string;
  body: readonly string[];
}

export const legal = {
  contact: { label: "Open an issue on GitHub", href: CONTACT },

  privacy: {
    meta: {
      description:
        "What Baret collects when you use its API, sign in or visit usebaret.com, why, where it is kept and how to ask for it to be deleted.",
    },
    title: "Privacy policy",
    updated: "Last updated 30 December 2026",
    intro:
      "Baret checks blockchain transactions before they are signed. This page says what data that takes, what Baret keeps and what it does with it.",
    sections: [
      {
        title: "Who runs Baret",
        body: [
          "Baret is run by its founder (GitHub: Aeztrest). A company is being formed, and this page will name it when it exists.",
          "For any question about your data, open an issue on GitHub. Do not post private details there; ask for a private channel instead.",
        ],
      },
      {
        title: "When you call the API",
        body: [
          "Every call to /v1/analyze is kept: the request as sent and the answer, with the time and how long it took.",
          "With it Baret keeps the API key used, your IP address, your user agent and the page the call came from.",
          "A request holds what you send: a transaction, the addresses in it, a policy and optional payment details.",
          "For your own API keys, Baret also keeps a list of the x402 payments it allowed: site, payee, amount, network and time. It counts your limits with it and shows it on your dashboard.",
          "Baret counts how many checks each key makes a day and how they ended.",
          "Baret uses this to answer you, to count your usage against your plan, to find and fix wrong answers, and to learn which addresses and contracts are dangerous.",
          "When you ask for a verdict in plain words, a language model writes it. The model gets the decision and Baret's own sentences about it, never your request or an address.",
          "At Baret, only its owner can read these records.",
          "Addresses and contracts that checks flag may be shared or sold as threat data, with the codes that flagged them, how often and on which dates. That data never holds your request, your key, your IP address or your user agent.",
        ],
      },
      {
        title: "When you sign in",
        body: [
          "You can sign in with GitHub or with Google. From GitHub, Baret keeps your numeric user id, your username and your primary e-mail address if GitHub has verified it. From Google, it keeps your user id and your e-mail address.",
          "From GitHub, Baret asks to read your e-mail addresses and keeps only the primary verified one. Baret asks neither for anything else: no repositories, no contacts, no files.",
          "Your API keys are stored only as a fingerprint (SHA-256). A key is shown to you once and cannot be shown again.",
        ],
      },
      {
        title: "E-mail",
        body: [
          "Baret e-mails you once, when your account is created, at the e-mail address your sign-in provider verified.",
          "If you set an approval address on your account page, Baret first sends a link to confirm it. After that it gets two things only: requests to approve your agents' payments and, if you turn them on, alerts near a daily limit. You can remove it at any time.",
          "Baret sends no newsletters and no marketing, and never shares your e-mail address.",
        ],
      },
      {
        title: "Cookies and browser storage",
        body: [
          "Baret sets two cookies, both only after you choose to sign in.",
          "One keeps you signed in for up to 30 days. The other protects the sign-in itself for ten minutes.",
          "The site keeps your scroll position and the sign-in you used last in your browser. These never leave your browser.",
          "There are no analytics, advertising or tracking scripts on usebaret.com.",
        ],
      },
      {
        title: "Where it is kept",
        body: [
          "The API and its database run on Render, in Frankfurt. The website runs on Vercel. GitHub and Google handle the sign-in on their side. The language model runs on Cloudflare. E-mail is sent through Zoho ZeptoMail, from its EU data centre.",
          "When the API fails, a short report goes to Sentry: the kind of error, where in the code it happened, the chain and the request's id. It never holds your request, your addresses, your IP address or your key.",
          "These providers process data for Baret and keep their own server logs, under their own policies.",
        ],
      },
      {
        title: "How long it is kept",
        body: [
          "Accounts and keys are kept until you ask for them to be deleted.",
          "The record of an API call is deleted after 12 months. The IP address in it is erased after 90 days. A daily job does both.",
        ],
      },
      {
        title: "Public blockchain data",
        body: [
          "Transactions and addresses on public blockchains are public. Baret reads them to answer you, and keeping them does not make them private.",
        ],
      },
      {
        title: "Your rights",
        body: [
          "You can ask what Baret keeps about you, ask for it to be corrected, and ask for your account, keys and API call records to be deleted.",
          "Signing out ends your session at once. Revoking a key on your account page stops it at once.",
        ],
      },
      {
        title: "Changes",
        body: [
          "When this policy changes, the date at the top changes with it. A change in what Baret keeps is said here before it applies.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },

  /** The notice Turkish law asks for, in Turkish. Same facts as `privacy`: change them together. */
  kvkk: {
    meta: {
      description:
        "Baret'in KVKK aydınlatma metni: hangi kişisel veriler, hangi amaçla, ne kadar süre işlenir ve haklarınız.",
    },
    title: "KVKK Aydınlatma Metni",
    updated: "Son güncelleme: 30 Aralık 2026",
    english: "This notice is in Turkish. The privacy policy says the same in English.",
    intro:
      "Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun 10. maddesi uyarınca sizi bilgilendirmek için hazırlandı. Bir onay metni değildir.",
    controller: { title: "Veri sorumlusu", name: "Ad", address: "Adres", email: "E-posta" },
    sections: [
      {
        title: "Hangi verileri işliyoruz",
        body: [
          "Hesap: GitHub ile girişte kullanıcı numaranız, kullanıcı adınız ve GitHub'ın doğruladığı ana e-posta adresiniz. Google ile girişte kullanıcı numaranız ve e-posta adresiniz.",
          "API çağrıları: gönderdiğiniz istek ve verilen cevap, zamanı, kullanılan API anahtarı, IP adresiniz, tarayıcı veya program bilginiz ve çağrının geldiği sayfa. İstekte işlem ve cüzdan adresleri bulunur.",
          "Kendi anahtarlarınız için Baret'in izin verdiği ödemeler: site, alıcı, tutar, ağ ve zaman.",
          "İsterseniz eklediğiniz onay e-posta adresi ile şartları hangi sürümüyle ve ne zaman kabul ettiğiniz.",
        ],
      },
      {
        title: "Hangi amaçla ve hangi hukuki sebeple",
        body: [
          "Hesabınızı açmak, isteklerinize cevap vermek, kullanımınızı ve limitlerinizi saymak, onay istemek için: sözleşmenin kurulması ve ifası (md. 5/2-c).",
          "Hizmeti kötüye kullanıma karşı korumak, hatalı cevapları bulup düzeltmek ve tehlikeli adresleri tespit etmek için: temel hak ve özgürlüklerinize zarar vermemek kaydıyla meşru menfaat (md. 5/2-f).",
          "Yetkili kurumların hukuka uygun taleplerini karşılamak için: hukuki yükümlülük (md. 5/2-ç).",
        ],
      },
      {
        title: "Nasıl topluyoruz",
        body: [
          "Veriler, siteyi ve API'yi kullandığınızda ve GitHub veya Google ile giriş yaptığınızda elektronik ortamda, otomatik yollarla toplanır.",
        ],
      },
      {
        title: "Kimlere aktarılıyor",
        body: [
          "Hizmeti çalıştıran sağlayıcılara, yalnızca bu işi yapmaları için: Render (API ve veritabanı, Frankfurt), Vercel (web sitesi), Cloudflare (dil modeli), Zoho ZeptoMail (e-posta, AB) ve Sentry (hata raporları). Bu sağlayıcılar yurt dışındadır.",
          "Dil modeline isteğiniz veya adresler gitmez; yalnızca karar ve Baret'in kendi cümleleri gider. Hata raporlarında isteğiniz, adresleriniz, IP adresiniz ve anahtarınız yer almaz.",
          "Kontrollerin işaretlediği blok zinciri adresleri ve sözleşmeler; kodları, sayıları ve tarihleriyle tehdit verisi olarak paylaşılabilir veya satılabilir. Bu veride isteğiniz, anahtarınız, IP adresiniz veya program bilginiz bulunmaz.",
        ],
      },
      {
        title: "Ne kadar saklıyoruz",
        body: [
          "API çağrısı kayıtları 12 ay sonra silinir. İçindeki IP adresi 90 gün sonra silinir.",
          "Hesap ve anahtar bilgileri, silinmesini isteyene kadar saklanır.",
        ],
      },
      {
        title: "Haklarınız",
        body: [
          "Kanunun 11. maddesine göre; verilerinizin işlenip işlenmediğini öğrenebilir, bilgi isteyebilir, işlenme amacını ve amaca uygun kullanılıp kullanılmadığını öğrenebilir, yurt içinde veya yurt dışında aktarıldığı kişileri bilebilirsiniz.",
          "Eksik veya yanlış verilerin düzeltilmesini, silinmesini veya yok edilmesini ve bunların aktarılan kişilere bildirilmesini isteyebilirsiniz.",
          "Yalnızca otomatik sistemlerle yapılan bir analizle aleyhinize çıkan bir sonuca itiraz edebilir, kanuna aykırı işleme yüzünden zarara uğrarsanız giderilmesini talep edebilirsiniz.",
          "Talebinizi yukarıdaki adrese veya e-posta adresine gönderebilirsiniz. En geç 30 gün içinde cevap verilir. Cevap yetersizse Kişisel Verileri Koruma Kurulu'na şikâyet edebilirsiniz.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },

  terms: {
    meta: {
      description:
        "The terms for using Baret's API, keys and website: accounts, limits and what a verdict does not promise.",
    },
    title: "Terms of service",
    updated: "Last updated 2 December 2026",
    intro:
      "These terms apply when you use Baret's API, take an API key or use usebaret.com. Using them means you accept these terms.",
    sections: [
      {
        title: "What Baret is today",
        body: [
          "Baret is an early service. It checks transactions on mainnets and testnets, and it has not been audited.",
          "It can change, slow down or stop at any time, and its data can be reset.",
        ],
      },
      {
        title: "A verdict is advice",
        body: [
          "Baret answers safe, caution or blocked with its reasons. A verdict is what Baret's checks found, not a promise about what a transaction will do.",
          "You decide what to sign. Baret is not responsible for a transaction you or your software signs.",
          "Treat any answer that is not a verdict, such as an error or a timeout, as blocked.",
        ],
      },
      {
        title: "Your keys",
        body: [
          "Keep your API keys secret. Anything done with your key counts as done by you.",
          "Revoke a key on your account page if you think someone else has it.",
        ],
      },
      {
        title: "Fair use",
        body: [
          "Each plan has a monthly limit, and every client has a limit per minute. Do not try to get around them, for example with many keys or accounts.",
          "Do not use Baret to attack others, to probe it for weaknesses without asking first, or to break any law.",
          "Baret may suspend a key or an account that breaks these terms.",
        ],
      },
      {
        title: "Data",
        body: ["What Baret keeps about your use, and how it uses it, is in the privacy policy."],
      },
      {
        title: "No warranty",
        body: [
          "Baret is provided as it is, without any warranty. As far as the law allows, Baret is not liable for any loss that comes from using it or from being unable to use it.",
        ],
      },
      {
        title: "Changes",
        body: [
          "These terms may change. The date at the top changes with them, and using Baret after a change means you accept it.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },
} as const;

export type LegalContent = typeof legal;

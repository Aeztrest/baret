import type { LegalSection } from "./legal.content.js";

/**
 * /kvkk: the notice Turkish law asks for (KVKK art. 10), for people in Türkiye, so it is in
 * Turkish: the one exception to "copy is English" (scripts/lint-copy.mjs). The same facts are
 * in `legal.privacy`: change them together. A lawyer has not read it yet (TASKS.md TP.13).
 */

/**
 * Who answers for the data under Turkish law (KVKK art. 10). There is no company or business
 * address yet (owner, 2026-12-30): add one here and on /kvkk when there is.
 */
export const CONTROLLER = {
  name: "Ezgin Akyürek",
  role: "Baret'in kurucusu ve CTO'su",
  email: "privacy@usebaret.com",
} as const;

export const kvkk = {
  meta: {
    description:
      "Baret'in KVKK aydınlatma metni: hangi kişisel veriler, hangi amaçla, ne kadar süre işlenir ve haklarınız.",
  },
  title: "KVKK Aydınlatma Metni",
  updated: "Son güncelleme: 30 Aralık 2026",
  english: "This notice is in Turkish. The privacy policy says the same in English.",
  intro:
    "Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun 10. maddesi uyarınca sizi bilgilendirmek için hazırlandı. Bir onay metni değildir.",
  controller: { title: "Veri sorumlusu", name: "Ad", email: "E-posta" },
  sections: [
    {
      title: "Hangi verileri işliyoruz",
      body: [
        "Hesap: GitHub ile girişte kullanıcı numaranız, kullanıcı adınız ve GitHub'ın doğruladığı ana e-posta adresiniz. Google ile girişte kullanıcı numaranız ve e-posta adresiniz.",
        "API çağrıları: gönderdiğiniz istek ve verilen cevap, zamanı, kullanılan API anahtarı, IP adresiniz, tarayıcı veya program bilginiz ve çağrının geldiği sayfa. İstekte işlem ve cüzdan adresleri bulunur.",
        "Kendi anahtarlarınız için Baret'in izin verdiği ödemeler: site, alıcı, tutar, ağ ve zaman.",
        "İsterseniz eklediğiniz onay e-posta adresi ile şartları hangi sürümüyle ve ne zaman kabul ettiğiniz.",
        "Yalnızca isteğe bağlı çerezleri kabul ederseniz, ziyaret verileri: açtığınız sayfalar, tıklama ve kaydırma, geldiğiniz site ve ziyaretinizin ekran kaydı. Ayrıca tarayıcınız, cihazınız, ekran boyutunuz, diliniz, saat diliminiz, IP adresiniz ve ondan bulunan ülke ve şehir. Kayıtta yazdıklarınız gizlenir; panelde bütün kelimeler gizlenir ve yeni API anahtarı hiç yer almaz. Giriş yaptıysanız bu veriler GitHub kullanıcı adınıza veya Google e-posta adresinize bağlanır.",
      ],
    },
    {
      title: "Hangi amaçla ve hangi hukuki sebeple",
      body: [
        "Hesabınızı açmak, isteklerinize cevap vermek, kullanımınızı ve limitlerinizi saymak, onay istemek için: sözleşmenin kurulması ve ifası (md. 5/2-c).",
        "Hizmeti kötüye kullanıma karşı korumak, hatalı cevapları bulup düzeltmek ve tehlikeli adresleri tespit etmek için: temel hak ve özgürlüklerinize zarar vermemek kaydıyla meşru menfaat (md. 5/2-f).",
        "Yetkili kurumların hukuka uygun taleplerini karşılamak için: hukuki yükümlülük (md. 5/2-ç).",
        "Sitenin nasıl kullanıldığını ve nerede zorlanıldığını görmek için: açık rızanız (md. 5/1). Rızanızı çerez sorusunda verirsiniz ve sayfanın altındaki Cookie settings düğmesinden istediğiniz zaman geri alabilirsiniz. Rıza vermemeniz hizmeti kullanmanızı etkilemez.",
      ],
    },
    {
      title: "Nasıl topluyoruz",
      body: [
        "Veriler, siteyi ve API'yi kullandığınızda ve GitHub veya Google ile giriş yaptığınızda elektronik ortamda, otomatik yollarla toplanır.",
        "Ziyaret verileri çerezler ve tarayıcınızda çalışan bir analiz aracıyla toplanır. Kabul etmezseniz bu araç hiç yüklenmez.",
      ],
    },
    {
      title: "Kimlere aktarılıyor",
      body: [
        "Hizmeti çalıştıran sağlayıcılara, yalnızca bu işi yapmaları için: Render (API ve veritabanı, Frankfurt), Vercel (web sitesi), Cloudflare (dil modeli), Zoho ZeptoMail (e-posta, AB) ve Sentry (hata raporları). İsteğe bağlı çerezleri kabul ederseniz ziyaret verileri PostHog'a da gider (Frankfurt). Bu sağlayıcılar yurt dışındadır.",
        "Dil modeline isteğiniz veya adresler gitmez; yalnızca karar ve Baret'in kendi cümleleri gider. Hata raporlarında isteğiniz, adresleriniz, IP adresiniz ve anahtarınız yer almaz.",
        "Kontrollerin işaretlediği blok zinciri adresleri ve sözleşmeler; kodları, sayıları ve tarihleriyle tehdit verisi olarak paylaşılabilir veya satılabilir. Bu veride isteğiniz, anahtarınız, IP adresiniz veya program bilginiz bulunmaz.",
      ],
    },
    {
      title: "Ne kadar saklıyoruz",
      body: [
        "API çağrısı kayıtları 12 ay sonra silinir. İçindeki IP adresi 90 gün sonra silinir.",
        "Hesap ve anahtar bilgileri, silinmesini isteyene kadar saklanır.",
        "Rızanızı geri aldığınızda ziyaret verisi toplanması hemen durur ve çerezleri tarayıcınızdan silinir. Daha önce toplananlar isteğiniz üzerine silinir.",
      ],
    },
    {
      title: "Haklarınız",
      body: [
        "Kanunun 11. maddesine göre; verilerinizin işlenip işlenmediğini öğrenebilir, bilgi isteyebilir, işlenme amacını ve amaca uygun kullanılıp kullanılmadığını öğrenebilir, yurt içinde veya yurt dışında aktarıldığı kişileri bilebilirsiniz.",
        "Eksik veya yanlış verilerin düzeltilmesini, silinmesini veya yok edilmesini ve bunların aktarılan kişilere bildirilmesini isteyebilirsiniz.",
        "Yalnızca otomatik sistemlerle yapılan bir analizle aleyhinize çıkan bir sonuca itiraz edebilir, kanuna aykırı işleme yüzünden zarara uğrarsanız giderilmesini talep edebilirsiniz.",
        "Talebinizi yukarıdaki e-posta adresine gönderebilirsiniz. En geç 30 gün içinde cevap verilir. Cevap yetersizse Kişisel Verileri Koruma Kurulu'na şikâyet edebilirsiniz.",
      ],
    },
  ] satisfies readonly LegalSection[],
} as const;

# Europa Daily — tarayıcı sürümü

Yayın adresi: https://europa-daily-paket.blithe-owlet-9319.chatgpt.site

Uygulama, önceki indirme sayfasının yerine aynı özel Sites adresinde yayınlanır. Ziyaretçinin bilgisayarına Node.js, Chrome eklentisi veya API anahtarı kurması gerekmez. Sites erişimi uygulama sahibinin ChatGPT hesabıyla sınırlıdır.

## Özellikler

- Türkiye saatine göre dünün Avrupa Ligi ve Şampiyonlar Ligi maçları; turnuva ve geçmiş tarih seçimi.
- Her turnuvanın seçilen son tarihi bağımsız tutulur ve aynı tarayıcıda sayfa yeniden açıldığında hatırlanır. Tarih seçilmemiş turnuvalar dünü gösterir.
- Ön elemeleri dahil etme/çıkarma ve takım adıyla arama.
- Skorlar, golcü/asistçi isimleri ve doğrudan veya ikinci sarıdan kırmızı kartlar; tüm olaylarda dakika bilgisi.
- Gol, asist ve kırmızı kartlar oyuncunun takımına göre ev sahibi ve deplasman sütunlarında gösterilir. Kendi kalesine golde kadro bilgisi esas alınır; takımı doğrulanamayan olaylar ayrı listelenir.
- İki takımın olayları maç genelinde dakika sırasıyla ayrı satırlarda gösterilir; ev sahibi solda, deplasman sağda kalır. Uzatma dakikaları devre geçişlerine göre sıralanır.
- Asistçi, ilgili golcünün hemen altındaki “Asist: Oyuncu · dakika” satırında gösterilir. Avrupa Ligi turuncu; Şampiyonlar Ligi lacivert ve mavi renklerle sunulur.
- Eksik skor ve maç olayları açıkça işaretlenir. Asist dakikası ilgili golün dakikasıdır.
- Günlük özeti kopyalama ve kullanıcının başlattığı Telegram paylaşımı. Uzun özetler bölünür. Bot yapılandırılmışsa özet tek tıkla sabit Telegram sohbetine gönderilir (4096 karakterlik mesaj sınırına göre bölünür).
- Maç olmayan günün bilgilendirme özeti. Kaynak hatası “maç yok” şeklinde gösterilmez.
- Önceki yerel uygulama paketi `/paket` adresinde korunur.

**Otomatik (zamanlanmış) mesaj gönderimi yoktur.** Mesajlar yalnızca kullanıcı düğmeye bastığında gider:

- **Telegram’da aç:** `t.me/share/url` bağlantısıyla Telegram açılır; alıcıyı kullanıcı seçer. Kurulum gerekmez.
- **Telegram botuyla gönder:** `POST /api/telegram` özeti sunucu tarafında Bot API ile gönderir. Bot anahtarı ve alıcı yalnızca sunucu ortam değişkenlerinden (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) okunur; istemci alıcı seçemez. Başka kökenden gelen (Origin uyuşmayan) ve JSON olmayan istekler reddedilir. Değişkenler tanımlı değilse düğme gizlenir.

### Telegram botu kurulumu

1. Telegram’da @BotFather ile `/newbot` komutunu çalıştırıp bot anahtarını al.
2. Botu hedef sohbete/gruba ekle (kanal için yönetici yap) ve bir mesaj yaz. Sohbet kimliğini `https://api.telegram.org/bot<ANAHTAR>/getUpdates` yanıtındaki `chat.id` alanından öğren.
3. Yerelde `.env.example` dosyasını `.env` olarak kopyalayıp doldur; `npm run dev` bunu otomatik okur. `.env` git’e eklenmez.
4. Yayında aynı iki değeri Worker ortam değişkeni/sırrı olarak tanımla.

## Veri ve çalışma

ESPN'nin halka açık JSON kaynakları sunucu tarafından çağrılır. Kaynak erişiminin ve kapsamının devamlılığı garanti edilmez. Uç nokta, kullanıcı tarafından değiştirilemez; yalnızca Avrupa Ligi, Şampiyonlar Ligi ve bu turnuvaların ön elemeleri izinlidir. Gelen takım ve oyuncu metinleri istemcide HTML olarak çalıştırılmaz. Kaynak verilerinin bazıları eksik veya gecikmeli olabilir.

Tek maç detayları ayrı isteklerle yüklenir; tüm maç gününü tek bir Worker isteğine sığdırmak gerekmez. 0–0 maçlar dahil her maçın olayları sorgulanır; böylece golsüz maçlardaki kartlar atlanmaz. İzin verilen ortamlarda başarılı veriler beş dakika önbelleklenir ve turnuvalar birbirinden ayrılır. Önbelleğe erişim, okuma veya yazma reddedilirse ilk istek doğrudan kaynaktan tamamlanır; önbellek veri yüklemenin ön koşulu değildir. Yenile düğmesi kaynağı tekrar sorgular. Herhangi bir maç ayrıntısı alınamazsa eksik özeti paylaşmak engellenir ve yeniden deneme sunulur. Kaynağın kendisindeki eksik olaylar özet içindeki veri notlarıyla belirtilir.

## Geliştirme

```sh
npm ci
npm run build
npm test
```

`worker/core.js` veri doğrulama ve normalizasyonu içerir. `worker/index.js` API ve sayfa isteklerini yanıtlar. `app/` arayüz kaynaklarıdır. `scripts/build.mjs` HTML/CSS/JS ve korunan proje paketini tek bir Cloudflare Worker modülüne ekler; `dist/server/index.js` üretilir. `.openai/hosting.json` aynı Site kimliğini korur.

56 otomatik test; Telegram mesaj bölme, bot gönderimi ve /api/telegram doğrulamaları dahil; saat dilimi, turnuva ayrımı, bağımsız tarihlerin saklanması, kadroya göre takım eşleştirme, kendi kalesine gol, ikinci sarıdan kırmızı, golsüz maç kartları ve hata durumlarını kapsar. Testlerde sentetik maç verileri kullanılır; uygulamada sahte veriyle geri dönüş veya demo maçları yoktur. İstemci davranış testleri JSDOM üzerinde takım sütunlarını, turnuva/tarih seçimini, aramayı, ayrıntıları, hata kurtarmayı ve özet içeriğini sınar. Bunlar görsel tarayıcı testleri değildir.

Yerel veri kontrolünde kaynak başarıyla yanıt vermiştir. Yayımlanan sürümün Cloud tarayıcısındaki görsel doğrulaması özel ChatGPT girişinde, bu ortamdan yapılan yayındaki API kontrolü ise erişim engelinde durmuştur. Yayın, Sites tarafından başarılı olarak doğrulanmıştır; canlı API'nin kullanıcının oturumundaki davranışı bu ortamdan doğrulanamamıştır.

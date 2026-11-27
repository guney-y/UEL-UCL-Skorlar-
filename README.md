# Europa Daily — tarayıcı sürümü

Yayın adresi: https://europa-daily-paket.blithe-owlet-9319.chatgpt.site

Uygulama, önceki indirme sayfasının yerine aynı özel Sites adresinde yayınlanır. Ziyaretçinin bilgisayarına Node.js, Chrome eklentisi veya API anahtarı kurması gerekmez. Sites erişimi uygulama sahibinin ChatGPT hesabıyla sınırlıdır.

## Özellikler

- Türkiye saatine göre dünün Avrupa Ligi maçları ve geçmiş tarih seçimi.
- Ön elemeleri dahil etme/çıkarma ve takım adıyla arama.
- Skorlar, golcü/asistçi isimleri ve olay dakikaları. Asist dakikası ilgili golün dakikasıdır.
- Eksik skor ve gol olaylarının açıkça işaretlenmesi; eksik reytingler için “veri yok”.
- Günlük özeti kopyalama ve kullanıcının başlattığı WhatsApp paylaşımı. Uzun özetler bölünür.
- Maç olmayan günün bilgilendirme özeti. Kaynak hatası “maç yok” şeklinde gösterilmez.
- Önceki yerel uygulama paketi `/paket` adresinde korunur.

**Otomatik WhatsApp gönderimi etkin değildir.** Kullanıcı paylaşım düğmesine basıp alıcıyı WhatsApp içinde seçer ve gönderir. Bu sürüm WhatsApp hesabına bağlanmaz, oturum veya telefon numarası saklamaz. Gelecekte otomatik gönderim eklenmesi için ayrı bir sürekli gönderim altyapısı gerekir.

## Veri ve çalışma

ESPN'nin halka açık JSON kaynakları sunucu tarafından çağrılır. Kaynak erişiminin ve kapsamının devamlılığı garanti edilmez. Uç nokta, kullanıcı tarafından değiştirilemez; yalnızca Avrupa Ligi ve ön eleme turnuvaları izinlidir. Gelen takım ve oyuncu metinleri istemcide HTML olarak çalıştırılmaz. Kaynak verilerinin bazıları eksik veya gecikmeli olabilir.

Tek maç detayları ayrı isteklerle yüklenir; tüm maç gününü tek bir Worker isteğine sığdırmak gerekmez. Başarılı veriler beş dakika önbelleklenir. Yenile düğmesi kaynağı tekrar sorgular. Herhangi bir maç ayrıntısı alınamazsa eksik özeti paylaşmak engellenir ve yeniden deneme sunulur. Kaynağın kendisindeki eksik olaylar özet içindeki veri notlarıyla belirtilir.

## Geliştirme

```sh
npm ci
npm run build
npm test
```

`worker/core.js` veri doğrulama ve normalizasyonu içerir. `worker/index.js` API ve sayfa isteklerini yanıtlar. `app/` arayüz kaynaklarıdır. `scripts/build.mjs` HTML/CSS/JS ve korunan proje paketini tek bir Cloudflare Worker modülüne ekler; `dist/server/index.js` üretilir. `.openai/hosting.json` aynı Site kimliğini korur.

Testlerde sentetik maç verileri kullanılır; uygulamada sahte veriyle geri dönüş veya demo maçları yoktur. Tarayıcı davranış testleri JSDOM üzerinde tarih seçimini, aramayı, ayrıntıları, hata kurtarmayı, kopyalamayı ve paylaşım bağlantısını sınar. Bunlar görsel tarayıcı testleri değildir.

Yerel veri kontrolünde kaynak başarıyla yanıt vermiştir. Yayımlanan sürümün Cloud tarayıcısındaki görsel doğrulaması özel ChatGPT girişinde, bu ortamdan yapılan yayındaki API kontrolü ise erişim engelinde durmuştur. Yayın, Sites tarafından başarılı olarak doğrulanmıştır; canlı API'nin kullanıcının oturumundaki davranışı bu ortamdan doğrulanamamıştır.
